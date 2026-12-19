import type { Outcome } from "@trefolio/platform";
import type { AppDeps } from "../deps.ts";
import { toolIndex } from "../deps.ts";
import { clientIp, ipClientId, tokenClientId } from "../ids.ts";
import { activate, systemTools, withTimeout, type SystemToolName } from "../system-tools.ts";
import { canonicalArgsHash, mintMacaroon, preimageMatches, verifyMacaroon } from "./macaroon.ts";

export interface CallInput {
  tool: string;
  args: Record<string, unknown>;
  /** From the MCP `l402` argument or `Authorization: L402 <macaroon>:<preimage>`. */
  l402?: string;
  /** From the MCP `credits_token` argument or `Authorization: Bearer <token>`. */
  creditsToken?: string;
  headers: Headers;
}

export interface CallOutput {
  status: number;
  body: Record<string, unknown>;
  headers?: Record<string, string>;
}

type Charge = { kind: "free" } | { kind: "trial"; remaining: number } | { kind: "l402"; paymentHash: string } | { kind: "credits"; token: string };

const HOW_TO_PAY = "Pay the invoice, then call again with l402 = macaroon:preimage";
const CLIENT_ERRORS = new Set(["invalid_input", "insufficient_lots", "not_covered"]);

export function parseAuthorization(h: string | null): { l402?: string; creditsToken?: string } {
  if (!h) return {};
  const m = /^(L402|LSAT)\s+(.+)$/i.exec(h.trim());
  if (m) return { l402: m[2].trim() };
  const b = /^Bearer\s+(.+)$/i.exec(h.trim());
  return b ? { creditsToken: b[1].trim() } : {};
}

function err(status: number, error: string, message: string, extra: Record<string, unknown> = {}): CallOutput {
  return { status, body: { error, message, ...extra } };
}

/**
 * Single entry for every tool call (REST and MCP):
 * rate limit → blocked → validate → pay (L402 / credits / trial) or challenge → run → refund on failure → record.
 */
export async function executeCall(input: CallInput, deps: AppDeps): Promise<CallOutput> {
  const started = Date.now();
  const now = deps.now();
  const settings = await deps.settings.get();
  const ip = clientIp(input.headers);
  const ipClient = ipClientId(deps.config.ipHashSalt, ip);
  const client = input.creditsToken ? tokenClientId(input.creditsToken) : ipClient;
  const userAgent = (input.headers.get("user-agent") ?? "").slice(0, 200);
  let outcome: Outcome = "error";
  let sats = 0;

  const finish = async (out: CallOutput): Promise<CallOutput> => {
    await deps.stores.recordCall({ at: now.toISOString(), tool: input.tool, client, outcome, sats, latencyMs: Date.now() - started, userAgent });
    return out;
  };

  const paid = toolIndex(deps.domains).get(input.tool);
  const system = (systemTools as Record<string, (typeof systemTools)[SystemToolName]>)[input.tool];
  if (!paid && !system) return err(404, "unknown_tool", `No tool named ${input.tool}. Call get_pricing for the list.`);
  if (paid && !settings.tools[input.tool]?.enabled) {
    outcome = "disabled";
    return finish(err(404, "tool_disabled", `${input.tool} is currently disabled. Call get_pricing for available tools.`));
  }

  const minute = now.toISOString().slice(0, 16);
  if ((await deps.stores.incrCounter(`rl:${client}:${minute}`, 120)) > settings.rateLimitPerMin) {
    outcome = "rate_limited";
    return finish(err(429, "rate_limited", `Rate limit is ${settings.rateLimitPerMin} calls per minute.`, { retry_after_s: 60 - now.getUTCSeconds() }));
  }
  if ((await deps.stores.getClient(client))?.blocked) {
    outcome = "blocked";
    return finish(err(403, "client_blocked", "This client has been blocked by the operator."));
  }

  if (system) {
    const parsed = system.input.safeParse(input.args);
    if (!parsed.success) {
      outcome = "invalid";
      return finish(err(400, "invalid_input", parsed.error.message));
    }
    const r = await system.run(parsed.data as never, deps);
    outcome = r.status < 400 ? "free" : "error";
    return finish(r);
  }

  const { def } = paid!;
  const parsed = def.input.safeParse(input.args);
  if (!parsed.success) {
    outcome = "invalid";
    return finish(err(400, "invalid_input", parsed.error.message, { hint: "Check the tool's inputSchema; you were not charged." }));
  }
  const price = settings.tools[input.tool].priceSats;
  let charge: Charge = { kind: "free" };

  if (settings.paymentsEnabled && price > 0) {
    if (input.l402) {
      const [mac, preimage] = input.l402.split(":");
      const cav = mac ? verifyMacaroon(deps.config.l402RootKey, mac) : null;
      const argsHash = canonicalArgsHash(parsed.data);
      const reason =
        !cav ? "macaroon signature is invalid"
        : cav.tool !== input.tool ? "macaroon was issued for another tool"
        : cav.argsHash !== argsHash ? "macaroon was issued for different arguments"
        : cav.expiresAt <= Math.floor(now.getTime() / 1000) ? "macaroon has expired"
        : !preimageMatches(preimage ?? "", cav.paymentHash) ? "preimage does not match the invoice"
        : null;
      if (reason || !(await deps.stores.claimPreimage(cav!.paymentHash, settings.invoiceExpirySec + 3600))) {
        outcome = "payment_invalid";
        return finish(err(402, "payment_invalid", reason ?? "preimage already used", { hint: "Call again without l402 to get a fresh invoice." }));
      }
      charge = { kind: "l402", paymentHash: cav!.paymentHash };
      await deps.stores.recordPayment({ at: now.toISOString(), paymentHash: cav!.paymentHash, tool: input.tool, sats: price, method: "l402", client });
    } else if (input.creditsToken) {
      let ok = await deps.stores.debit(input.creditsToken, price);
      if (!ok) {
        const st = await activate(input.creditsToken, deps);
        if (st?.activatedNow) ok = await deps.stores.debit(input.creditsToken, price);
        if (!ok) {
          outcome = "payment_invalid";
          return finish(err(402, "insufficient_credits", st ? "Not enough prepaid credits for this call." : "Unknown credits token.", { balance_sats: st?.balance ?? 0, price_sats: price, hint: "Top up with buy_credits or pay per call with L402." }));
        }
      }
      charge = { kind: "credits", token: input.creditsToken };
    } else {
      const trial = settings.tools[input.tool].trialPerIpPerDay;
      const used = trial > 0 ? await deps.stores.incrCounter(`trial:${input.tool}:${ipClient}:${now.toISOString().slice(0, 10)}`, 2 * 86400) : Infinity;
      if (used <= trial) {
        charge = { kind: "trial", remaining: trial - used };
      } else {
        let inv;
        try {
          inv = await withTimeout(deps.lightning.createInvoice(price, `trefolio ${input.tool}`, settings.invoiceExpirySec), 3000);
        } catch {
          outcome = "payments_unavailable";
          return finish(err(503, "payments_unavailable", "The Lightning node is unreachable, so paid tools cannot be charged right now. You were not charged.", { hint: "Retry later; free tools keep working." }));
        }
        const macaroon = mintMacaroon(deps.config.l402RootKey, {
          paymentHash: inv.paymentHash, tool: input.tool, argsHash: canonicalArgsHash(parsed.data),
          expiresAt: Math.floor(now.getTime() / 1000) + settings.invoiceExpirySec,
        });
        outcome = "challenge";
        return finish({
          status: 402,
          headers: { "WWW-Authenticate": `L402 macaroon="${macaroon}", invoice="${inv.bolt11}"` },
          body: { error: "payment_required", price_sats: price, invoice: inv.bolt11, macaroon, expires_in: settings.invoiceExpirySec, how_to_pay: HOW_TO_PAY, alternative: "Or pass a prepaid credits_token (see buy_credits)." },
        });
      }
    }
  }

  const refund = async (): Promise<Record<string, unknown>> => {
    if (charge.kind === "l402") return { refund_credits_token: await deps.stores.newRefundToken(price), refund_note: "Your payment was kept as prepaid credits; pass refund_credits_token as credits_token." };
    if (charge.kind === "credits") { await deps.stores.credit(charge.token, price); return { refund_note: "Credits were not debited." }; }
    return {};
  };

  try {
    const r = await def.handler(parsed.data, { now: deps.now, services: deps.services });
    if (!r.ok) {
      outcome = r.error === "not_covered" ? "not_covered" : CLIENT_ERRORS.has(r.error) ? "invalid" : "error";
      const status = r.error === "not_covered" ? 404 : CLIENT_ERRORS.has(r.error) ? 400 : 503;
      return finish(err(status, r.error, r.message, { ...(r.hint ? { hint: r.hint } : {}), ...(await refund()) }));
    }
    outcome = charge.kind === "l402" ? "paid" : charge.kind === "credits" ? "credits" : charge.kind === "trial" ? "trial" : "free";
    sats = charge.kind === "l402" || charge.kind === "credits" ? price : 0;
    const extra: Record<string, unknown> = {};
    if (charge.kind === "trial") extra.trial_remaining_today = charge.remaining;
    if (charge.kind === "credits") extra.credits_remaining = await deps.stores.balance(charge.token);
    return finish({ status: 200, body: { ...(r.data as Record<string, unknown>), ...extra } });
  } catch (e) {
    console.error(JSON.stringify({ level: "error", tool: input.tool, message: (e as Error).message }));
    outcome = "error";
    return finish(err(500, "internal_error", "The tool failed on our side.", await refund()));
  }
}
