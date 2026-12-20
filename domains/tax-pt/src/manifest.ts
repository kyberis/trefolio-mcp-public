import { defineDomain, defineTool, withMeta } from "@trefolio/domain-sdk";
import { ECB_SOURCE, type EcbClient } from "@trefolio/data";
import { GainsInput, computeDisposals, round2, roundDisposal, type ConvertedDisposal } from "@trefolio/tax-core";
import { annexFor, isCryptoExempt, RATE, RULES_VERSION } from "./rules.ts";

const RULES_SOURCE = { name: "CIRS (Codigo do IRS), arts. 10, 43 and 72", url: "https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/codigos_tributarios/cirs_rep/Pages/codigo-do-irs-indice.aspx" };

function totals(ds: ConvertedDisposal[]) {
  const proceeds = ds.reduce((s, d) => s + d.proceeds_eur, 0);
  const cost = ds.reduce((s, d) => s + d.cost_eur, 0);
  const gains = ds.reduce((s, d) => s + Math.max(0, d.gain_eur), 0);
  const losses = ds.reduce((s, d) => s + Math.max(0, -d.gain_eur), 0);
  return { proceeds_eur: round2(proceeds), cost_eur: round2(cost), gains_eur: round2(gains), losses_eur: round2(losses), net_eur: round2(proceeds - cost) };
}

const ecbOf = (ctx: { services: Record<string, unknown> }) => ctx.services.ecb as EcbClient;

export const ptCapitalGains = defineTool({
  name: "pt_capital_gains",
  example: { tax_year: 2025, trades: [{ date: "2024-03-04", side: "buy", asset: "VWCE", quantity: 20, price: 110, currency: "EUR" }, { date: "2025-06-02", side: "sell", asset: "VWCE", quantity: 20, price: 128.5, currency: "EUR" }] },
  title: "Portugal capital gains tax (stocks/ETFs)",
  priceSats: 500,
  description:
    "Computes Portuguese capital gains on stocks and ETFs (FIFO, ECB rates) with totals for IRS annexes G and J. 500 sats via L402. Coverage: any listed security, any ECB currency.\n" +
    "Send the full trade history (FIFO needs earlier buys); only sales inside tax_year are reported. Each leg is converted to EUR at the ECB reference rate of its own date (last business day). Returns per-sale detail, totals by annex and a 28% autonomous-taxation estimate. Orientative calculation, not tax advice; trades are processed in memory and never stored.",
  input: GainsInput,
  async handler(input, ctx) {
    const r = await computeDisposals(input, ecbOf(ctx), ctx.now());
    if (!r.ok) return r;
    const ds = r.data;
    const g = ds.filter((d) => annexFor(d.asset) === "G");
    const j = ds.filter((d) => annexFor(d.asset) === "J");
    const t = totals(ds);
    return {
      ok: true,
      data: withMeta({
        tax_year: input.tax_year,
        rules_version: RULES_VERSION,
        disposals: ds.map((d) => ({ ...roundDisposal(d), annex: annexFor(d.asset) })),
        totals: t,
        by_annex: { G: totals(g), J: totals(j) },
        tax_estimate_eur: round2(Math.max(0, t.net_eur) * RATE),
        notes: ["Autonomous taxation at 28%; opting for englobamento may change the result.", "Gains on assets held over 365 days are not excluded for securities."],
      }, [ECB_SOURCE, RULES_SOURCE], ctx.now()),
    };
  },
});

export const ptCryptoGains = defineTool({
  name: "pt_crypto_gains",
  example: { tax_year: 2025, trades: [{ date: "2025-01-15", side: "buy", asset: "BTC", quantity: 0.05, price: 90000, currency: "EUR" }, { date: "2025-08-20", side: "sell", asset: "BTC", quantity: 0.05, price: 100000, currency: "EUR" }] },
  title: "Portugal crypto gains tax",
  priceSats: 300,
  description:
    "Computes Portuguese crypto gains: sales held 365+ days are excluded, shorter holdings taxed at 28%. 300 sats via L402. Coverage: any crypto asset priced in an ECB currency.\n" +
    "Send the full trade history (FIFO per asset); only sales inside tax_year are reported. Each leg is converted to EUR at the ECB reference rate of its own date. Returns per-sale detail with holding days and exemption flag, plus totals. Orientative calculation, not tax advice; trades are processed in memory and never stored.",
  input: GainsInput,
  async handler(input, ctx) {
    const r = await computeDisposals(input, ecbOf(ctx), ctx.now());
    if (!r.ok) return r;
    const ds = r.data.map((d) => ({ ...d, exempt: isCryptoExempt(d.holding_days) }));
    const taxable = ds.filter((d) => !d.exempt);
    const gain = taxable.reduce((s, d) => s + Math.max(0, d.gain_eur), 0);
    const loss = taxable.reduce((s, d) => s + Math.max(0, -d.gain_eur), 0);
    const net = gain - loss;
    return {
      ok: true,
      data: withMeta({
        tax_year: input.tax_year,
        rules_version: RULES_VERSION,
        disposals: ds.map((d) => ({ ...roundDisposal(d), exempt: d.exempt })),
        totals: {
          exempt_gain_eur: round2(ds.filter((d) => d.exempt).reduce((s, d) => s + d.gain_eur, 0)),
          taxable_gain_eur: round2(gain),
          taxable_loss_eur: round2(loss),
          taxable_net_eur: round2(net),
          tax_estimate_eur: round2(Math.max(0, net) * RATE),
        },
        notes: ["Crypto held for 365 days or more is excluded (CIRS art. 10 n.19).", "Crypto-to-crypto swaps are not modelled; report them as sell + buy only if your accountant agrees."],
      }, [ECB_SOURCE, RULES_SOURCE], ctx.now()),
    };
  },
});

export const taxPtManifest = defineDomain({
  name: "tax-pt",
  version: "1.0.0",
  endpoint: "/mcp/tax-pt",
  deployment: "inline",
  usesLlm: false,
  coverage: "Portuguese IRS capital gains (securities and crypto), any ECB currency",
  tools: [ptCapitalGains, ptCryptoGains],
});
