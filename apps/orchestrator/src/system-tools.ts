import { z } from "zod";
import { newCreditsToken } from "@trefolio/platform";
import type { AppDeps } from "./deps.ts";
import { pricingDoc } from "./discovery.ts";
import { toolIndex } from "./deps.ts";
import { notePayment } from "./billing/payment-log.ts";
import { preflight } from "./billing/preflight.ts";
import { usdcDecimal } from "./billing/x402.ts";
import { openLots, parseBrokerCsv } from "@trefolio/tax-core";

/** Prepaid volume bonus: credited once, when the purchase invoice is first seen paid. */
export const CREDITS_BONUS = [{ from_sats: 5000, bonus_pct: 10 }, { from_sats: 20000, bonus_pct: 20 }] as const;
export const bonusFor = (sats: number) => Math.floor((sats * ([...CREDITS_BONUS].reverse().find((t) => sats >= t.from_sats)?.bonus_pct ?? 0)) / 100);

export type SystemResult = { status: number; body: Record<string, unknown> };

/** Free tools owned by the orchestrator (payments and pricing are not a domain concern). */
export const systemTools = {
  get_pricing: {
    description: "Lists every tool with its price in sats and how to pay (L402 or prepaid credits). Free.",
    input: z.object({}),
    async run(_args: Record<string, never>, deps: AppDeps): Promise<SystemResult> {
      return { status: 200, body: pricingDoc(deps.domains, await deps.settings.get(), deps.config.publicBaseUrl) as Record<string, unknown> };
    },
  },
  buy_credits: {
    description:
      "Creates a Lightning invoice and a prepaid credits token; once paid, pass the token as credits_token (or Authorization: Bearer) and each call debits its price. Free.\n" +
      "Volume bonus: +10% credits from 5,000 sats, +20% from 20,000 sats. Balances never expire and are not refundable in sats.",
    input: z.object({ amount_sats: z.number().int().positive().describe("Sats to load, within the published min/max") }),
    async run(args: { amount_sats: number }, deps: AppDeps): Promise<SystemResult> {
      const s = await deps.settings.get();
      if (args.amount_sats < s.credits.minSats || args.amount_sats > s.credits.maxSats) {
        return { status: 400, body: { error: "invalid_input", message: `amount_sats must be between ${s.credits.minSats} and ${s.credits.maxSats}` } };
      }
      let inv;
      try {
        inv = await withTimeout(deps.lightning.createInvoice(args.amount_sats, `trefolio credits ${args.amount_sats} sats`, s.invoiceExpirySec), 3000);
      } catch {
        return { status: 503, body: { error: "payments_unavailable", message: "The Lightning node is unreachable; try again later. Free tools keep working." } };
      }
      const token = newCreditsToken();
      await deps.stores.createCredits(token, inv.paymentHash, args.amount_sats);
      const bonus = bonusFor(args.amount_sats);
      return { status: 200, body: { invoice: inv.bolt11, credits_token: token, amount_sats: args.amount_sats, bonus_sats: bonus, credits_after_payment: args.amount_sats + bonus, expires_in: s.invoiceExpirySec, next_step: "Pay the invoice, then call get_balance or any paid tool with credits_token." } };
    },
  },
  get_example: {
    description:
      "Runs a paid tool on its fixed sample input and returns the real output, so you can see exactly what you get before paying. Free. " +
      "Only the sample is computed: to calculate your own trades call the tool itself.",
    input: z.object({ tool: z.string().describe("Paid tool name, e.g. pt_capital_gains") }),
    async run(args: { tool: string }, deps: AppDeps): Promise<SystemResult> {
      const t = toolIndex(deps.domains).get(args.tool);
      const settings = await deps.settings.get();
      if (!t || !t.def.example || !settings.tools[args.tool]?.enabled) return { status: 404, body: { error: "unknown_tool", message: `No paid tool named ${args.tool} with an example. Call get_pricing for the list.` } };
      const r = await withTimeout(Promise.resolve().then(() => t.def.handler(t.def.input.parse(t.def.example), { now: deps.now, services: deps.services })), 25000)
        .catch(() => ({ ok: false as const }));
      if (!r.ok) return { status: 503, body: { error: "upstream_unavailable", message: "The example could not be computed right now; try again later." } };
      const price = settings.tools[args.tool]?.priceSats ?? t.def.priceSats;
      return {
        status: 200,
        body: { example: true, tool: args.tool, input: t.def.example as Record<string, unknown>, output: r.data as Record<string, unknown>, note: `Sample input only. Call ${args.tool} with your own data (${price} sats via L402 or prepaid credits).` },
      };
    },
  },
  validate_trades: {
    description:
      "Checks an input for a paid tool before paying, with the same engine: returns valid true/false with the exact error a paid call would give, " +
      "the price, and the FIFO open positions (unsold lots) left by the trades. Free. Does not return the tax result.",
    input: z.object({
      tool: z.string().describe("Paid tool name, e.g. es_savings_gains"),
      input: z.record(z.string(), z.unknown()).describe("The arguments you would pass to that tool"),
    }),
    async run(args: { tool: string; input: Record<string, unknown> }, deps: AppDeps): Promise<SystemResult> {
      const t = toolIndex(deps.domains).get(args.tool);
      const settings = await deps.settings.get();
      if (!t || !settings.tools[args.tool]?.enabled) return { status: 404, body: { error: "unknown_tool", message: `No paid tool named ${args.tool}. Call get_pricing for the list.` } };
      const price = settings.paymentsEnabled ? settings.tools[args.tool].priceSats : 0;
      const base = { tool: args.tool, price_sats: price, ...(settings.x402PayTo && price > 0 ? { price_usdc: usdcDecimal(price) } : {}) };
      const parsed = t.def.input.safeParse(args.input);
      if (!parsed.success) return { status: 200, body: { valid: false, ...base, error: "invalid_input", message: parsed.error.message } };
      const pre = await preflight(t.def, parsed.data, deps);
      if (pre.kind === "rejected") return { status: 200, body: { valid: false, ...base, error: pre.error, message: pre.message, ...(pre.hint ? { hint: pre.hint } : {}) } };
      if (pre.kind === "unknown") return { status: 503, body: { error: "upstream_unavailable", message: "The check could not finish right now; try again later." } };
      const trades = (parsed.data as { trades?: unknown[] }).trades;
      const lots = Array.isArray(trades) ? openLots(trades as never) : undefined;
      return { status: 200, body: { valid: true, ...base, ...(trades ? { trades: trades.length } : {}), ...(lots && !("error" in lots) ? { open_positions: lots } : {}),
        note: `Call ${args.tool} with the same input to get the result.` } };
    },
  },
  parse_broker_csv: {
    description:
      "Converts a broker export into the trades array the tax tools take. Free. Supported: Degiro Transactions CSV, Interactive Brokers Activity Statement CSV (Trades section, stocks/ETFs), Trading 212 history CSV. " +
      "Rows it cannot read come back in unparsed_rows with a reason; nothing is guessed. Show the trades to your user before using them, and add `kind` for es_savings_gains / de_capital_gains. The file is processed in memory and never stored.",
    input: z.object({ csv: z.string().min(1).max(2_000_000).describe("The CSV file content as text") }),
    async run(args: { csv: string }): Promise<SystemResult> {
      const r = parseBrokerCsv(args.csv);
      return { status: 200, body: { ...r, next_step: r.trades.length ? "Pass trades (plus tax_year, and kind per asset for ES/DE) to validate_trades, then to the paid tool." : "No trades found; check unparsed_rows." } as Record<string, unknown> };
    },
  },
  get_balance: {
    description: "Returns the remaining balance of a prepaid credits token and activates it once its invoice is paid. Free.",
    input: z.object({ credits_token: z.string().regex(/^tfc_[0-9a-f]{64}$/) }),
    async run(args: { credits_token: string }, deps: AppDeps): Promise<SystemResult> {
      const st = await activate(args.credits_token, deps);
      if (!st) return { status: 404, body: { error: "unknown_token", message: "No credits token with that value." } };
      return { status: 200, body: { status: st.status, balance_sats: st.balance } };
    },
  },
} as const;

export type SystemToolName = keyof typeof systemTools;

export async function activate(token: string, deps: AppDeps) {
  const st = await deps.stores.activateCredits(token, (h) => deps.lightning.isPaid(h));
  if (st?.activatedNow) {
    const paid = st.balance; // nothing can be debited before activation, so this is exactly what was paid
    await deps.stores.recordPayment({ at: deps.now().toISOString(), paymentHash: st.paymentHash, tool: "buy_credits", sats: paid, method: "credits_purchase", client: "" });
    await notePayment(deps, "buy_credits", paid, "credits_purchase");
    const bonus = bonusFor(paid);
    if (bonus > 0) {
      try {
        await deps.stores.credit(token, bonus);
        st.balance += bonus;
      } catch (e) {
        console.error(JSON.stringify({ level: "error", alert: "bonus_not_credited", bonus, message: (e as Error).message }));
      }
    }
  }
  return st;
}

export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}
