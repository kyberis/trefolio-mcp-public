import { z } from "zod";
import { newCreditsToken } from "@trefolio/platform";
import type { AppDeps } from "./deps.ts";
import { pricingDoc } from "./discovery.ts";
import { logPayment } from "./billing/payment-log.ts";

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
      "Balances never expire and are not refundable in sats.",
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
      return { status: 200, body: { invoice: inv.bolt11, credits_token: token, amount_sats: args.amount_sats, expires_in: s.invoiceExpirySec, next_step: "Pay the invoice, then call get_balance or any paid tool with credits_token." } };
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
    await deps.stores.recordPayment({ at: deps.now().toISOString(), paymentHash: st.paymentHash, tool: "buy_credits", sats: st.balance, method: "credits_purchase", client: "" });
    logPayment("buy_credits", st.balance, "credits_purchase");
  }
  return st;
}

export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}
