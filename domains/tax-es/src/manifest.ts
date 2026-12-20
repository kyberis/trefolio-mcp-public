import { z } from "zod";
import { defineDomain, defineTool, withMeta, type ToolResult } from "@trefolio/domain-sdk";
import { ECB_SOURCE, type EcbClient } from "@trefolio/data";
import { Trade, addMonths, ecbFailure, round2 } from "@trefolio/tax-core";
import { runEngine, type EsDisposal, type EurTrade } from "./engine.ts";
import { savingsBase, scaleTax } from "./savings.ts";
import { CARRY_YEARS, CRYPTO_REPURCHASE_WARN_MONTHS, REPURCHASE_MONTHS, RULES_VERSION, SOURCES, SUPPORTED_YEARS } from "./rules.ts";

const EsTrade = Trade.extend({
  kind: z.enum(["security", "crypto"]).describe("security = shares, listed ETFs, bonds; crypto = virtual currencies"),
  swap_id: z.string().min(1).max(64).optional().describe("Crypto-to-crypto swap: give the sell leg and the buy leg the same swap_id, each priced at its market value"),
});
export const EsInput = z.object({
  tax_year: z.number().int().describe(`Fiscal year: ${SUPPORTED_YEARS.join(", ")}`),
  trades: z.array(EsTrade).min(1).max(5000).describe("Full trade history across all brokers and exchanges (FIFO is global per asset)"),
  rcm_net_eur: z.number().optional().describe("Optional net savings-base capital income of the year (dividends, interest), in EUR"),
  carryforward: z.array(z.object({
    year: z.number().int(), type: z.enum(["gl", "rcm"]), amount: z.number().max(0).describe("Pending negative balance (negative number)"),
  })).max(20).optional().describe("Pending negative balances from up to 4 previous years (casilla 0460 area of the prior returns)"),
});

const ecbOf = (ctx: { services: Record<string, unknown> }) => ctx.services.ecb as EcbClient;
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

async function toEur(trades: z.infer<typeof EsTrade>[], ecb: EcbClient): Promise<EurTrade[]> {
  const byCur = new Map<string, string[]>();
  for (const t of trades) byCur.set(t.currency, [...(byCur.get(t.currency) ?? []), t.date]);
  await Promise.all([...byCur].map(([c, ds]) => ecb.prefetch(c, ds)));
  return Promise.all(trades.map(async (t, i) => {
    const { rate } = await ecb.rate(t.currency, t.date);
    return { i, date: t.date, side: t.side, asset: t.asset, kind: t.kind, quantity: t.quantity, grossEur: (t.quantity * t.price) / rate, feesEur: (t.fees ?? 0) / rate };
  }));
}

/** Art. 37.1 h): both legs of a swap take the higher of the two market values. */
function applySwaps(trades: EurTrade[], raw: z.infer<typeof EsTrade>[]): string | undefined {
  const groups = new Map<string, number[]>();
  raw.forEach((t, i) => { if (t.swap_id) groups.set(t.swap_id, [...(groups.get(t.swap_id) ?? []), i]); });
  for (const [id, idx] of groups) {
    const legs = idx.map((i) => trades[i]);
    const sell = legs.filter((l) => l.side === "sell"), buy = legs.filter((l) => l.side === "buy");
    if (legs.length !== 2 || sell.length !== 1 || buy.length !== 1 || sell[0].date !== buy[0].date) {
      return `swap_id "${id}" must have exactly one sell and one buy on the same date`;
    }
    const value = Math.max(sell[0].grossEur, buy[0].grossEur);
    sell[0].grossEur = value; buy[0].grossEur = value;
  }
  return undefined;
}

export const esSavingsGains = defineTool({
  name: "es_savings_gains",
  example: { tax_year: 2025, trades: [{ date: "2024-02-12", side: "buy", asset: "IWDA", quantity: 50, price: 85, currency: "EUR", kind: "security" }, { date: "2025-05-06", side: "sell", asset: "IWDA", quantity: 50, price: 99, currency: "EUR", kind: "security" }] },
  title: "Spain IRPF savings gains (stocks, ETFs, crypto)",
  priceSats: 500,
  description:
    "Computes Spanish IRPF savings-base gains on stocks, ETFs and crypto (FIFO, ECB rates, 2-month repurchase rule, progressive 19-30% scale). 500 sats via L402. Coverage: residents of common territory (not Basque Country or Navarre), tax years 2024-2026.\n" +
    "Send the full trade history across all brokers; only sales inside tax_year are reported. Crypto swaps: pair the legs with swap_id. Optional dividends/interest and prior-year losses apply the art. 49 offsets. Returns per-sale detail, deferred losses, savings base, tax estimate and Modelo 100 2025 sums. Orientative calculation, not tax advice; trades are processed in memory and never stored.",
  input: EsInput,
  async handler(input, ctx): Promise<ToolResult> {
    if (!(SUPPORTED_YEARS as readonly number[]).includes(input.tax_year)) {
      return { ok: false, error: "not_covered", message: `tax_year ${input.tax_year} is not covered; supported: ${SUPPORTED_YEARS.join(", ")}` };
    }
    if (input.tax_year > ctx.now().getUTCFullYear()) return { ok: false, error: "invalid_input", message: `tax_year ${input.tax_year} is in the future` };
    let eur: EurTrade[];
    try { eur = await toEur(input.trades, ecbOf(ctx)); } catch (e) { const f = ecbFailure(e); if (f) return f; throw e; }
    const swapError = applySwaps(eur, input.trades);
    if (swapError) return { ok: false, error: "invalid_input", message: swapError };
    const all = runEngine(eur);
    if (!Array.isArray(all)) {
      return { ok: false, error: "insufficient_lots", message: `Sale of ${all.asset} on ${all.sell_date} exceeds the quantity bought before it.`, hint: "Include the full trade history (buys from earlier years, all brokers) so FIFO can match every sale." };
    }
    const year = String(input.tax_year);
    const ds = all.filter((d) => d.sell_date.startsWith(year));
    const warnings: string[] = [];
    for (const d of ds) {
      if (d.integrated_eur >= 0) continue;
      if (d.kind === "security") {
        const end = addMonths(d.sell_date, REPURCHASE_MONTHS);
        if (end.slice(0, 4) !== year) warnings.push(`${d.asset} sold at a loss on ${d.sell_date}: buying it again up to ${end} would defer the loss (art. 33.5 f LIRPF); include those trades if they exist.`);
      } else {
        warnings.push(`${d.asset} sold at a loss on ${d.sell_date}: if you buy the same token again up to ${addMonths(d.sell_date, CRYPTO_REPURCHASE_WARN_MONTHS)}, art. 33.5 e) LIRPF may defer the loss; official guidance is not settled, so it was integrated.`);
      }
    }
    for (const c of input.carryforward ?? []) {
      if (c.year < input.tax_year - CARRY_YEARS) warnings.push(`Carryforward from ${c.year} expired after ${c.year + CARRY_YEARS} and was ignored.`);
    }
    const glNet = sum(ds.map((d) => d.integrated_eur));
    const sb = savingsBase({ year: input.tax_year, glNet, rcmNet: input.rcm_net_eur ?? 0, carryforward: input.carryforward ?? [] });
    const pos = (k: EsDisposal["kind"]) => round2(sum(ds.filter((d) => d.kind === k).map((d) => Math.max(d.integrated_eur, 0))));
    const neg = (k: EsDisposal["kind"]) => round2(sum(ds.filter((d) => d.kind === k).map((d) => Math.max(-d.integrated_eur, 0))));
    const data: Record<string, unknown> = {
      tax_year: input.tax_year,
      rules_version: RULES_VERSION,
      disposals: ds.map((d) => ({
        ...d, cost_eur: round2(d.cost_eur), proceeds_eur: round2(d.proceeds_eur), gain_eur: round2(d.gain_eur),
        released_deferred_eur: round2(d.released_deferred_eur), loss_deferred_eur: round2(d.loss_deferred_eur), integrated_eur: round2(d.integrated_eur),
        lots: d.lots.map((l) => ({ ...l, cost_eur: round2(l.cost_eur) })),
      })),
      totals: {
        proceeds_eur: round2(sum(ds.map((d) => d.proceeds_eur))),
        cost_eur: round2(sum(ds.map((d) => d.cost_eur))),
        deferred_eur: round2(sum(ds.map((d) => d.loss_deferred_eur))),
        released_eur: round2(sum(ds.map((d) => d.released_deferred_eur))),
        net_gl_eur: round2(glNet),
      },
      savings_base_eur: sb.base,
      tax_estimate_eur: scaleTax(sb.base, input.tax_year),
      carryforward_out: sb.carryforwardOut,
      warnings,
      notes: [
        "Territorio común only; País Vasco and Navarra have their own IRPF.",
        "Assumes the mínimo personal y familiar is used up by the general base; with low other income the real tax can be lower.",
        "Withholding already paid on dividends/interest is not deducted from the estimate.",
        `Repurchase rule (art. 33.5 f) applied to securities with a ±${REPURCHASE_MONTHS}-month window; repurchased units are counted as in the AEAT Manual, and splitting a partly deferred loss pro rata is our interpretation. Unlisted securities have a 1-year window (art. 33.5 g) that is not applied.`,
        `Negative balances carry forward ${CARRY_YEARS} years (art. 49.2).`,
        "ECB reference rates are used for currency conversion; AEAT does not prescribe a source.",
      ],
    };
    if (input.tax_year === 2025) {
      data.modelo100_2025 = {
        securities: { "0339_gains": pos("security"), "0340_losses": neg("security"), note: "Listed shares block; whether listed ETFs go here or in the IIC block (0324/0325) is not confirmed." },
        crypto: { "1814_gains": pos("crypto"), "1813_losses": neg("crypto"), note: "One row per sale and currency in boxes 1800-1812." },
      };
    }
    return { ok: true, data: withMeta(data, [ECB_SOURCE, ...SOURCES], ctx.now()) };
  },
});

export const taxEsManifest = defineDomain({
  name: "tax-es",
  version: "1.0.0",
  endpoint: "/mcp/tax-es",
  deployment: "inline",
  usesLlm: false,
  coverage: "Spain IRPF savings base (territorio común), tax years 2024-2026: stocks, ETFs and crypto.",
  tools: [esSavingsGains],
});
