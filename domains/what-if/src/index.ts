import { z } from "zod";
import { defineDomain, defineTool, withMeta, type ToolDef } from "@trefolio/domain-sdk";
import { addMonths, daysBetween, isoDate, openLots, round2, type OpenLot } from "@trefolio/tax-core";
import { taxPtManifest } from "@trefolio/domain-tax-pt";
import { taxEsManifest } from "@trefolio/domain-tax-es";
import { taxDeManifest } from "@trefolio/domain-tax-de";

const TOOLS = ["pt_capital_gains", "pt_crypto_gains", "es_savings_gains", "de_capital_gains"] as const;
type Target = (typeof TOOLS)[number];
const defs = new Map<string, ToolDef<any>>([taxPtManifest, taxEsManifest, taxDeManifest].flatMap((m) => m.tools.map((t) => [t.name, t] as const)));

type Out = Record<string, any>;
/** Each engine reports its estimate in its own place. */
const taxOf: Record<Target, (o: Out) => number> = {
  pt_capital_gains: (o) => o.tax_estimate_eur ?? 0,
  pt_crypto_gains: (o) => o.totals?.tax_estimate_eur ?? 0,
  es_savings_gains: (o) => o.tax_estimate_eur ?? 0,
  de_capital_gains: (o) => (o.capital?.tax_estimate_eur ?? 0) + (o.crypto?.tax_estimate_eur ?? 0),
};
const summaryOf: Record<Target, (o: Out) => Out> = {
  pt_capital_gains: (o) => ({ totals: o.totals, by_annex: o.by_annex }),
  pt_crypto_gains: (o) => ({ totals: o.totals }),
  es_savings_gains: (o) => ({ totals: o.totals, savings_base_eur: o.savings_base_eur }),
  de_capital_gains: (o) => ({ capital: o.capital, crypto: o.crypto }),
};
/** First day a crypto lot can be sold tax-free: PT 365+ days held (CIRS art. 10 n.19); DE more than one year (EStG §23). */
const exemptFrom = (tool: Target, buy: string): string | null => {
  if (tool === "pt_crypto_gains") return new Date(Date.parse(`${buy}T00:00:00Z`) + 365 * 86400000).toISOString().slice(0, 10);
  if (tool === "de_capital_gains") return new Date(Date.parse(`${addMonths(buy, 12)}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  return null;
};

const Sell = z.object({
  asset: z.string().min(1).max(32),
  quantity: z.number().positive(),
  price: z.number().positive().describe("Assumed sale price per unit, supplied by you (no market data is fetched)"),
  currency: z.string().regex(/^[A-Z]{3}$/),
  fees: z.number().min(0).optional(),
  date: isoDate.optional().describe("Sale date, default today; not in the future"),
});

const input = z.object({
  tool: z.enum(TOOLS).describe("Which engine to simulate with"),
  input: z.record(z.string(), z.unknown()).describe("That tool's usual input (trade history and extras); tax_year is set to the sale year"),
  sells: z.array(Sell).min(1).max(50).describe("Hypothetical sales to add"),
});

export const whatIfManifest = defineDomain({
  name: "what-if",
  version: "0.1.0",
  endpoint: "/mcp/what-if",
  deployment: "inline",
  usesLlm: false,
  coverage: "PT, ES, DE capital gains engines",
  tools: [
    defineTool({
      name: "what_if_sell",
      title: "What if I sell? (PT/ES/DE)",
      priceSats: 500,
      description:
        "Simulates selling now: runs the Portuguese, Spanish or German engine on your trade history with and without hypothetical sales at prices you supply, " +
        "and returns the tax difference, the open FIFO lots left afterwards and, for crypto, the date each lot becomes tax-exempt (PT 365 days, DE one year). 500 sats via L402. Coverage: pt_capital_gains, pt_crypto_gains, es_savings_gains, de_capital_gains.\n" +
        "Figures only, not a recommendation: FIFO decides which lots are sold. Trades are processed in memory and never stored.",
      example: { tool: "pt_crypto_gains", input: { trades: [{ date: "2025-01-10", side: "buy", asset: "BTC", quantity: 1, price: 50000, currency: "EUR" }] }, sells: [{ asset: "BTC", quantity: 0.5, price: 80000, currency: "EUR", date: "2025-11-03" }] },
      input,
      async handler(args, ctx) {
        const tool = args.tool as Target;
        const def = defs.get(tool)!;
        const today = ctx.now().toISOString().slice(0, 10);
        const dates = args.sells.map((s) => s.date ?? today);
        if (dates.some((d) => d > today)) return { ok: false, error: "invalid_input", message: "Sale dates cannot be in the future.", hint: "Omit date to simulate selling today." };
        const year = dates[0].slice(0, 4);
        if (dates.some((d) => d.slice(0, 4) !== year)) return { ok: false, error: "invalid_input", message: "All hypothetical sales must fall in the same tax year." };
        const base = def.input.safeParse({ ...args.input, tax_year: Number(year) });
        if (!base.success) return { ok: false, error: "invalid_input", message: `input for ${tool}: ${base.error.message}` };
        const trades = (base.data.trades ?? []) as Out[];
        const kindOf = new Map(trades.map((t) => [t.asset, t.kind]));
        const added = args.sells.map((s, i) => ({
          date: dates[i], side: "sell", asset: s.asset, quantity: s.quantity, price: s.price, currency: s.currency,
          ...(s.fees !== undefined ? { fees: s.fees } : {}), ...(kindOf.get(s.asset) !== undefined ? { kind: kindOf.get(s.asset) } : {}),
        }));
        const withSales = def.input.safeParse({ ...base.data, trades: [...trades, ...added] });
        if (!withSales.success) return { ok: false, error: "invalid_input", message: withSales.error.message };
        const [r0, r1] = [await def.handler(base.data, ctx), await def.handler(withSales.data, ctx)];
        if (!r1.ok) return r1;
        if (!r0.ok) return r0;
        const before = r0.data as Out, after = r1.data as Out;
        const lots = openLots(withSales.data.trades);
        const open: OpenLot[] = "error" in lots ? [] : lots;
        const saleDate = dates.reduce((a, b) => (a > b ? a : b));
        const crypto = open
          .filter((l) => tool === "pt_crypto_gains" || kindOf.get(l.asset) === "crypto")
          .flatMap((l) => {
            const from = exemptFrom(tool, l.date);
            return from ? [{ asset: l.asset, lot_date: l.date, quantity: l.quantity, exempt_from: from, days_after_sale_date: Math.max(0, daysBetween(saleDate, from)) }] : [];
          });
        const sold = new Set(args.sells.map((s, i) => `${s.asset}|${dates[i]}`));
        const t0 = round2(taxOf[tool](before)), t1 = round2(taxOf[tool](after));
        return {
          ok: true,
          data: withMeta({
            tool, tax_year: Number(year), sale_dates: [...new Set(dates)],
            tax_without_sales_eur: t0, tax_with_sales_eur: t1, delta_tax_eur: round2(t1 - t0),
            before: summaryOf[tool](before), after: summaryOf[tool](after),
            simulated_disposals: (after.disposals ?? []).filter((d: Out) => sold.has(`${d.asset}|${d.sell_date}`)),
            open_positions_after: open,
            ...(crypto.length ? { crypto_exemption: crypto } : {}),
            ...(after.warnings?.length ? { warnings: after.warnings } : {}),
            notes: [
              "Figures only, not a recommendation. FIFO decides which lots a sale consumes; you cannot pick lots.",
              "Sale prices are the ones you supplied; no market data is fetched. Same-day real sales of the same asset appear in simulated_disposals too.",
              ...(after.notes ?? []),
            ],
          }, after.sources ?? [], ctx.now()),
        };
      },
    }),
  ],
});
