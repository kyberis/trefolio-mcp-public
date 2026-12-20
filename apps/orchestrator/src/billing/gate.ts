import { randomUUID } from "node:crypto";
import type { Outcome } from "@trefolio/platform";
import type { AppDeps } from "../deps.ts";
import { toolIndex } from "../deps.ts";
import { clientIp, ipClientId, tokenClientId } from "../ids.ts";
import { activate, systemTools, withTimeout, type SystemToolName } from "../system-tools.ts";
import { notePayment } from "./payment-log.ts";
import { CLIENT_ERRORS, preflight } from "./preflight.ts";
import { canonicalArgsHash, mintMacaroon, preimageMatches, verifyMacaroon } from "./macaroon.ts";
import { checkPayment, decodeHeader, DEFAULT_FACILITATOR_URL, encodeHeader, HttpFacilitator, paymentRequiredV2, requirementsV1, usdcDecimal, type CheckedPayment, type Facilitator, type Offer, type X402Payment } from "./x402.ts";

export interface CallInput {
  tool: string;
  args: Record<string, unknown>;
  /** From the MCP `l402` argument or `Authorization: L402 <macaroon>:<preimage>`. */
  l402?: string;
  /** From the MCP `credits_token` argument or `Authorization: Bearer <token>`. */
  creditsToken?: string;
  headers: Headers;
  transport?: "rest" | "mcp";
  /** MCP `_meta["x402/payment"]`; REST payments come from the PAYMENT-SIGNATURE / X-PAYMENT headers. */
  x402?: X402Payment;
}

export interface CallOutput {
  status: number;
  body: Record<string, unknown>;
  headers?: Record<string, string>;
  /** MCP only: structuredContent (x402 PaymentRequired) and result _meta (x402 settlement). */
  structured?: Record<string, unknown>;
  meta?: Record<string, unknown>;
}

type Charge = { kind: "free" } | { kind: "trial"; remaining: number } | { kind: "l402"; paymentHash: string } | { kind: "credits"; token: string } | { kind: "x402"; payment: CheckedPayment };

const HOW_TO_PAY =
  "Pay the Lightning invoice, then call this tool again with the same arguments plus l402 = macaroon (or macaroon:preimage; the preimage is optional). " +
  "No wallet? Show this invoice to your user: any Lightning wallet can pay it (scan lightning_uri as a QR code). The invoice expires in expires_in seconds.";
const TOKEN_RE = /^tfc_[0-9a-f]{64}$/;
/** A paid but expired macaroon is refunded as credits for 7 days; preimages are remembered longer than that. */
const LATE_REFUND_WINDOW_SEC = 7 * 86400;
const PREIMAGE_TTL_SEC = 30 * 86400;
const DEFAULT_TOOL_TIMEOUT_MS = 25000;
const TIMED_OUT = Symbol("timed_out");
const CAPTURE_TTL_SEC = 86400;
/** x402 budget inside Lambda's and CloudFront's 30 s: verify + tool + settle. */
const X402_VERIFY_MS = 5000;
const X402_TOOL_MS = 12000;
const X402_SETTLE_MS = 12000;
const defaultFacilitator = new HttpFacilitator(process.env.X402_FACILITATOR_URL || DEFAULT_FACILITATOR_URL);

function x402From(input: CallInput): X402Payment | undefined {
  if (input.x402) return input.x402;
  const sig = input.headers.get("payment-signature");
  if (sig) return { raw: decodeHeader(sig), via: "payment-signature" };
  const xp = input.headers.get("x-payment");
  if (xp) return { raw: decodeHeader(xp), via: "x-payment" };
  return undefined;
}

/** USDC offer for a 402: v2 in the PAYMENT-REQUIRED header (REST) or structuredContent (MCP); v1 in the REST body. */
function x402Challenge(offer: Offer, transport: "rest" | "mcp", error?: string): Pick<CallOutput, "headers" | "structured"> & { fields: Record<string, unknown> } {
  const v2 = paymentRequiredV2(offer, error);
  const price_usdc = usdcDecimal(Number(v2.accepts[0].amount) / 100);
  if (transport === "mcp") return { structured: v2, fields: { x402Version: 2, resource: v2.resource, accepts: v2.accepts, price_usdc } };
  return { headers: { "PAYMENT-REQUIRED": encodeHeader(v2) }, fields: { x402Version: 1, accepts: [requirementsV1(offer)], price_usdc } };
}

/** Local debugging snapshot (CAPTURE_BODIES). Payment secrets are masked. */
function captured(input: CallInput, userAgent: string, out: CallOutput) {
  const pre = input.l402?.split(":")[1];
  return {
    request: {
      transport: input.transport ?? "rest",
      tool: input.tool,
      args: input.args,
      ...(input.l402 ? { l402: `…:${(pre ?? "").slice(0, 6)}…` } : {}),
      ...(input.creditsToken ? { credits_token: `${input.creditsToken.slice(0, 8)}…` } : {}),
      ...(input.x402 || input.headers.get("payment-signature") || input.headers.get("x-payment") ? { x402: "[payment payload]" } : {}),
      user_agent: userAgent,
    },
    response: { status: out.status, body: out.body },
  };
}

async function safe<T, F>(fn: () => Promise<T>, fallback: F): Promise<T | F> {
  try {
    return await fn();
  } catch (e) {
    console.error(JSON.stringify({ level: "error", where: "store", message: (e as Error).message }));
    return fallback;
  }
}

function logLost(paymentHash: string, sats: number) {
  console.error(JSON.stringify({ level: "error", alert: "refund_not_recorded", paymentHash, sats }));
}

function runWithDeadline<T>(fn: () => Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => resolve(TIMED_OUT), ms);
    fn().then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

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
  // Only a real, existing credits token gets its own identity; anything else is the IP client.
  const knownToken = !!input.creditsToken && TOKEN_RE.test(input.creditsToken) && (await safe(() => deps.stores.balance(input.creditsToken!), null)) !== null;
  const client = knownToken ? tokenClientId(input.creditsToken!) : ipClient;
  const userAgent = (input.headers.get("user-agent") ?? "").slice(0, 200);
  let outcome: Outcome = "error";
  let sats = 0;

  // Telemetry is best-effort: a DynamoDB hiccup must never cost an agent a paid result.
  const finish = async (out: CallOutput): Promise<CallOutput> => {
    const id = deps.config.captureBodies ? randomUUID() : undefined;
    await safe(() => deps.stores.recordCall({ ...(id ? { id } : {}), at: now.toISOString(), tool: input.tool, client, outcome, sats, latencyMs: Date.now() - started, userAgent }), undefined);
    if (id) await safe(() => deps.stores.recordCallBody(id, captured(input, userAgent, out), CAPTURE_TTL_SEC), undefined);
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
  // Rate limit and blocking always key on the IP client too, so fresh tokens cannot dodge them.
  if ((await deps.stores.incrCounter(`rl:${ipClient}:${minute}`, 120)) > settings.rateLimitPerMin) {
    outcome = "rate_limited";
    return finish(err(429, "rate_limited", `Rate limit is ${settings.rateLimitPerMin} calls per minute.`, { retry_after_s: 60 - now.getUTCSeconds() }));
  }
  const blocked = await Promise.all([...new Set([ipClient, client])].map((id) => deps.stores.getClient(id)));
  if (blocked.some((c) => c?.blocked)) {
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
    outcome = r.status >= 400 ? "error" : input.tool === "get_example" ? "example" : "free";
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
  const transport = input.transport ?? "rest";
  const offer: Offer | null = settings.x402PayTo && price > 0 ? {
    tool: input.tool, priceSats: price, payTo: settings.x402PayTo, description: `trefolio ${input.tool}`,
    resourceUrl: transport === "mcp" ? `mcp://tool/${input.tool}` : `${deps.config.publicBaseUrl}/v1/${input.tool}`,
  } : null;
  const x402In = x402From(input);
  const facilitator: Facilitator = deps.facilitator ?? defaultFacilitator;
  const x402Refused = (reason: string, error = "payment_invalid", extra: Record<string, unknown> = {}): CallOutput => {
    const c = offer ? x402Challenge(offer, transport, reason) : null;
    return { status: 402, headers: { ...(c?.headers ?? {}), ...(extra.headers as Record<string, string> ?? {}) }, ...(c?.structured ? { structured: c.structured } : {}),
      body: { error, message: reason, hint: "Sign a new authorization for the terms in accepts, or call again without payment to get them.", ...(c?.fields ?? {}) } };
  };

  if (settings.paymentsEnabled && price > 0) {
    if (input.l402) {
      const [mac, preimage] = input.l402.split(":");
      const cav = mac ? verifyMacaroon(deps.config.l402RootKey, mac) : null;
      const argsHash = canonicalArgsHash(parsed.data);
      // Many phone wallets never show the preimage: without one, ask the node whether the invoice was paid.
      const paidProof = !cav ? false
        : preimage ? preimageMatches(preimage, cav.paymentHash)
        : await withTimeout(deps.lightning.isPaid(cav.paymentHash), 3000).catch(() => false);
      const reason =
        !cav ? "macaroon signature is invalid"
        : cav.tool !== input.tool ? "macaroon was issued for another tool"
        : cav.argsHash !== argsHash ? "macaroon was issued for different arguments"
        : !paidProof ? (preimage ? "preimage does not match the invoice" : "invoice is not paid yet")
        : cav.expiresAt + LATE_REFUND_WINDOW_SEC <= Math.floor(now.getTime() / 1000) ? "macaroon expired more than 7 days ago"
        : null;
      if (reason || !(await deps.stores.claimPreimage(cav!.paymentHash, PREIMAGE_TTL_SEC))) {
        outcome = "payment_invalid";
        return finish(err(402, "payment_invalid", reason ?? "preimage already used", { hint: "Call again without l402 to get a fresh invoice." }));
      }
      await safe(() => deps.stores.recordPayment({ at: now.toISOString(), paymentHash: cav!.paymentHash, tool: input.tool, sats: price, method: "l402", client }), undefined);
      await notePayment(deps, input.tool, price, "l402");
      if (cav!.expiresAt <= Math.floor(now.getTime() / 1000)) {
        // The invoice was paid but redeemed too late: keep the sats as credits instead of losing them.
        outcome = "payment_invalid";
        const token = await safe(() => deps.stores.newRefundToken(price), null);
        if (!token) logLost(cav!.paymentHash, price);
        return finish(err(402, "payment_expired", "The 10-minute macaroon expired before redemption.", token ? { refund_credits_token: token, refund_note: "Your payment was kept as prepaid credits; pass it as credits_token." } : {}));
      }
      charge = { kind: "l402", paymentHash: cav!.paymentHash };
    } else if (x402In) {
      if (!offer) {
        outcome = "payment_invalid";
        return finish(err(402, "payment_invalid", "USDC (x402) payments are not enabled on this server yet. Pay the Lightning invoice instead.", { hint: "Call again without payment to get an invoice." }));
      }
      const checked = checkPayment(x402In, offer);
      if ("reason" in checked) {
        outcome = "payment_invalid";
        return finish(x402Refused(checked.reason));
      }
      let v;
      try {
        v = await withTimeout(facilitator.verify(checked.request), X402_VERIFY_MS);
      } catch {
        outcome = "payments_unavailable";
        return finish(err(503, "payments_unavailable", "The USDC facilitator did not answer. You were not charged.", { hint: "Retry later or pay the Lightning invoice." }));
      }
      if (!v.isValid) {
        outcome = "payment_invalid";
        return finish(x402Refused(`payment rejected by the facilitator: ${v.invalidReason ?? "invalid"}`));
      }
      if (!(await deps.stores.claimPreimage(`x402:${checked.authorization.from.toLowerCase()}:${checked.authorization.nonce}`, PREIMAGE_TTL_SEC))) {
        outcome = "payment_invalid";
        return finish(x402Refused("this payment authorization was already used"));
      }
      charge = { kind: "x402", payment: checked };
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
        // Never ask for money for a call the engine would reject: same check, free, before the invoice.
        const pre = await preflight(def, parsed.data, deps);
        if (pre.kind === "rejected") {
          outcome = pre.error === "not_covered" ? "not_covered" : "invalid";
          return finish(err(pre.error === "not_covered" ? 404 : 400, pre.error, pre.message, { hint: `${pre.hint ? `${pre.hint} ` : ""}Checked before payment: you were not charged.` }));
        }
        let inv;
        try {
          inv = await withTimeout(deps.lightning.createInvoice(price, `trefolio ${input.tool}`, settings.invoiceExpirySec), 3000);
        } catch {
          if (offer) {
            outcome = "challenge";
            const c = x402Challenge(offer, transport);
            return finish({ status: 402, headers: c.headers, ...(c.structured ? { structured: c.structured } : {}),
              body: { error: "payment_required", lightning_unavailable: true, message: "Lightning is temporarily unavailable; pay in USDC on Base (x402) with the terms in accepts.", ...c.fields } });
          }
          outcome = "payments_unavailable";
          return finish(err(503, "payments_unavailable", "The Lightning node is unreachable, so paid tools cannot be charged right now. You were not charged.", { hint: "Retry later; free tools keep working." }));
        }
        const macaroon = mintMacaroon(deps.config.l402RootKey, {
          paymentHash: inv.paymentHash, tool: input.tool, argsHash: canonicalArgsHash(parsed.data),
          expiresAt: Math.floor(now.getTime() / 1000) + settings.invoiceExpirySec,
        });
        outcome = "challenge";
        const c = offer ? x402Challenge(offer, transport) : null;
        return finish({
          status: 402,
          headers: { "WWW-Authenticate": `L402 macaroon="${macaroon}", invoice="${inv.bolt11}"`, ...(c?.headers ?? {}) },
          ...(c?.structured ? { structured: c.structured } : {}),
          body: { error: "payment_required", price_sats: price, invoice: inv.bolt11, lightning_uri: `lightning:${inv.bolt11}`, macaroon, expires_in: settings.invoiceExpirySec, how_to_pay: HOW_TO_PAY, alternative: "For several calls, buy prepaid credits once with buy_credits and pass credits_token.", preview: `Free: get_example with tool=${input.tool} shows the full output for a sample input.`,
            ...(c ? { ...c.fields, how_to_pay_usdc: "Or pay in USDC on Base with x402: sign the terms in accepts and retry with the PAYMENT-SIGNATURE header (MCP: _meta[\"x402/payment\"])." } : {}) },
        });
      }
    }
  }

  const refund = async (): Promise<Record<string, unknown>> => {
    try {
      if (charge.kind === "l402") return { refund_credits_token: await deps.stores.newRefundToken(price), refund_note: "Your payment was kept as prepaid credits; pass refund_credits_token as credits_token." };
      if (charge.kind === "credits") { await deps.stores.credit(charge.token, price); return { refund_note: "Credits were not debited." }; }
      if (charge.kind === "x402") return { refund_note: "You were not charged: the USDC authorization was not settled. Sign a new one to retry." };
    } catch {
      if (charge.kind === "l402") logLost(charge.paymentHash, price);
      return { refund_note: "Refund could not be recorded automatically; contact the operator with your payment hash." };
    }
    return {};
  };

  try {
    const deadline = deps.toolTimeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS;
    const r = await runWithDeadline(() => def.handler(parsed.data, { now: deps.now, services: deps.services }), charge.kind === "x402" ? Math.min(deadline, X402_TOOL_MS) : deadline);
    if (r === TIMED_OUT) {
      outcome = "error";
      return finish(err(503, "upstream_unavailable", "The tool did not finish in time; you were not charged.", { hint: "Retry later or send fewer trades.", ...(await refund()) }));
    }
    if (!r.ok) {
      outcome = r.error === "not_covered" ? "not_covered" : CLIENT_ERRORS.has(r.error) ? "invalid" : "error";
      const status = r.error === "not_covered" ? 404 : CLIENT_ERRORS.has(r.error) ? 400 : 503;
      return finish(err(status, r.error, r.message, { ...(r.hint ? { hint: r.hint } : {}), ...(await refund()) }));
    }
    let x402Done: { headers: Record<string, string>; meta: Record<string, unknown> } | undefined;
    if (charge.kind === "x402") {
      // Settle only after the tool succeeded; if settlement fails the result is withheld (x402 MCP transport spec).
      const st = await withTimeout(facilitator.settle(charge.payment.request), X402_SETTLE_MS).catch(() => null);
      if (!st) {
        console.error(JSON.stringify({ level: "error", alert: "x402_settle_unknown", tool: input.tool, nonce: charge.payment.authorization.nonce }));
        outcome = "payment_invalid";
        return finish(x402Refused("settlement did not confirm in time; if your wallet was debited, contact the operator with your authorization nonce", "payment_failed"));
      }
      if (!st.success && st.errorReason !== "settlement_pending") {
        console.error(JSON.stringify({ level: "error", alert: "x402_settle_failed", tool: input.tool, reason: st.errorReason ?? "unknown" }));
        outcome = "payment_invalid";
        return finish(x402Refused(`settlement failed: ${st.errorReason ?? "unknown"}`, "payment_failed", { headers: { [charge.payment.responseHeader]: encodeHeader(st) } }));
      }
      const usdc = price / 10000;
      await safe(() => deps.stores.recordPayment({ at: now.toISOString(), paymentHash: st.transaction || `x402:${charge.payment.authorization.nonce}`, tool: input.tool, sats: 0, usdc, method: "x402", client }), undefined);
      await notePayment(deps, input.tool, usdc, "x402", "usdc");
      x402Done = { headers: { [charge.payment.responseHeader]: encodeHeader(st) }, meta: { "x402/payment-response": st } };
    }
    outcome = charge.kind === "l402" || charge.kind === "x402" ? "paid" : charge.kind === "credits" ? "credits" : charge.kind === "trial" ? "trial" : "free";
    sats = charge.kind === "l402" || charge.kind === "credits" ? price : 0;
    const extra: Record<string, unknown> = {};
    if (charge.kind === "trial") extra.trial_remaining_today = charge.remaining;
    if (charge.kind === "credits") extra.credits_remaining = await safe(() => deps.stores.balance(charge.token), undefined);
    return finish({ status: 200, body: { ...(r.data as Record<string, unknown>), ...extra }, ...(x402Done ? { headers: x402Done.headers, meta: x402Done.meta } : {}) });
  } catch (e) {
    console.error(JSON.stringify({ level: "error", tool: input.tool, message: (e as Error).message }));
    outcome = "error";
    return finish(err(500, "internal_error", "The tool failed on our side.", await refund()));
  }
}
