import { z } from "zod";
import { defineDomain, defineTool, withMeta, type ToolResult } from "@trefolio/domain-sdk";
import { ECB_SOURCE, type EcbClient } from "@trefolio/data";
import { Trade, addMonths, computeDisposals, round2 } from "@trefolio/tax-core";
import { CRYPTO_FREIGRENZE, CRYPTO_HOLD_MONTHS, FLAT_RATE, RULES_VERSION, SOLI, SOURCES, SUPPORTED_YEARS, TEILFREISTELLUNG, sparer } from "./rules.ts";

const KINDS = ["share", "equity_fund", "mixed_fund", "other_fund", "other", "crypto"] as const;
type Kind = (typeof KINDS)[number];
const DeTrade = Trade.extend({
  kind: z.enum(KINDS).default("share").describe("share; equity_fund (>50% equities), mixed_fund (>=25%), other_fund; other (bonds, certificates); crypto"),
  vorabpauschale_eur: z.number().min(0).optional().describe("On a fund sale: total Vorabpauschalen taxed during the holding period of the units sold"),
});
export const DeInput = z.object({
  tax_year: z.number().int().describe(`Fiscal year: ${SUPPORTED_YEARS.join(", ")}`),
  trades: z.array(DeTrade).min(1).max(5000).describe("Full trade history needed for FIFO, including buys from earlier years"),
  joint: z.boolean().default(false).describe("Jointly assessed spouses (Sparer-Pauschbetrag 2,000 EUR)"),
  personal_marginal_rate: z.number().min(0).max(0.45).optional().describe("Personal marginal income-tax rate for crypto (§23), e.g. 0.42"),
});

const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

export const deCapitalGains = defineTool({
  name: "de_capital_gains",
  priceSats: 500,
  description:
    "Computes German tax on stock, ETF and bond gains (25% Abgeltungsteuer + 5.5% Soli, share-loss pot, fund Teilfreistellung) and on private crypto sales (1-year rule, 1,000 EUR Freigrenze). 500 sats via L402. Coverage: tax years 2024-2026.\n" +
    "Send the full trade history (FIFO per asset) with each asset's kind; only sales inside tax_year are reported. Each leg is converted to EUR at the ECB rate of its date. Returns per-sale detail, loss pots, Sparer-Pauschbetrag, tax estimate and crypto result. Orientative calculation, not tax advice; trades are processed in memory and never stored.",
  input: DeInput,
  async handler(input, ctx): Promise<ToolResult> {
    if (!(SUPPORTED_YEARS as readonly number[]).includes(input.tax_year)) {
      return { ok: false, error: "not_covered", message: `tax_year ${input.tax_year} is not covered; supported: ${SUPPORTED_YEARS.join(", ")}` };
    }
    const kindOf = new Map<string, Kind>();
    for (const t of input.trades) {
      const k = kindOf.get(t.asset);
      if (k && k !== t.kind) return { ok: false, error: "invalid_input", message: `asset ${t.asset} has trades with different kinds (${k}, ${t.kind})` };
      kindOf.set(t.asset, t.kind);
    }
    const vorab = new Map<string, { eur: number; qty: number }>();
    for (const t of input.trades) if (t.side === "sell" && t.vorabpauschale_eur) {
      const key = `${t.asset}|${t.date}`; const v = vorab.get(key) ?? { eur: 0, qty: 0 };
      vorab.set(key, { eur: v.eur + t.vorabpauschale_eur, qty: v.qty + t.quantity });
    }
    const r = await computeDisposals({ tax_year: input.tax_year, trades: input.trades }, ctx.services.ecb as EcbClient, ctx.now());
    if (!r.ok) return r;

    const ds = r.data.map((d) => {
      const kind = kindOf.get(d.asset)!;
      const v = vorab.get(`${d.asset}|${d.sell_date}`);
      const vp = v ? (v.eur * d.quantity) / v.qty : 0;
      const tf = TEILFREISTELLUNG[kind] ?? 0;
      const cryptoExempt = kind === "crypto" && d.sell_date > addMonths(d.buy_date, CRYPTO_HOLD_MONTHS);
      const taxable = kind === "crypto" ? (cryptoExempt ? 0 : d.gain_eur) : (d.gain_eur - vp) * (1 - tf);
      return { ...d, kind, vorabpauschale_eur: vp, teilfreistellung: tf, crypto_exempt: cryptoExempt, taxable_gain_eur: taxable };
    });

    const shares = ds.filter((d) => d.kind === "share"), crypto = ds.filter((d) => d.kind === "crypto");
    const general = ds.filter((d) => d.kind !== "share" && d.kind !== "crypto");
    let sharePot = sum(shares.map((d) => d.taxable_gain_eur));
    let generalPot = sum(general.map((d) => d.taxable_gain_eur));
    const sharePot0 = sharePot, generalPot0 = generalPot;
    // §20(6) S.4: share losses only against share gains; general losses offset everything.
    if (generalPot < 0 && sharePot > 0) { const x = Math.min(-generalPot, sharePot); generalPot += x; sharePot -= x; }
    const positive = Math.max(sharePot, 0) + Math.max(generalPot, 0);
    const allowance = sparer(input.joint);
    const taxable = Math.max(positive - allowance, 0);
    const incomeTax = round2(taxable * FLAT_RATE);
    const soli = round2(incomeTax * SOLI);

    const cryptoNet = sum(crypto.map((d) => d.taxable_gain_eur));
    const freigrenze = cryptoNet > 0 && cryptoNet < CRYPTO_FREIGRENZE;
    const cryptoTaxable = freigrenze ? 0 : Math.max(cryptoNet, 0);
    const rd = (d: (typeof ds)[number]) => ({ ...d, cost_eur: round2(d.cost_eur), proceeds_eur: round2(d.proceeds_eur), gain_eur: round2(d.gain_eur), vorabpauschale_eur: round2(d.vorabpauschale_eur), taxable_gain_eur: round2(d.taxable_gain_eur) });

    return {
      ok: true,
      data: withMeta({
        tax_year: input.tax_year,
        rules_version: RULES_VERSION,
        disposals: ds.map(rd),
        capital: {
          share_pot_eur: round2(sharePot0),
          general_pot_eur: round2(generalPot0),
          sparer_pauschbetrag_eur: allowance,
          taxable_eur: round2(taxable),
          income_tax_eur: incomeTax,
          soli_eur: soli,
          tax_estimate_eur: round2(incomeTax + soli),
          carryforward: { share_losses_eur: round2(Math.min(sharePot, 0)), general_losses_eur: round2(Math.min(generalPot, 0)) },
        },
        crypto: {
          exempt_gain_eur: round2(sum(crypto.filter((d) => d.crypto_exempt).map((d) => d.gain_eur))),
          net_eur: round2(cryptoNet),
          freigrenze_applied: freigrenze,
          taxable_eur: round2(cryptoTaxable),
          tax_estimate_eur: input.personal_marginal_rate === undefined ? null : round2(cryptoTaxable * input.personal_marginal_rate),
          loss_eur: round2(Math.min(cryptoNet, 0)),
        },
        notes: [
          "Abgeltungsteuer 25% plus 5.5% Soli; church tax is not modelled.",
          "Share losses offset only share gains (§20(6) S.4 EStG); the Federal Constitutional Court found this incompatible with the constitution, but it applies until a new rule, at the latest 31.12.2027.",
          "Fund gains: Vorabpauschalen taxed during the holding period are deducted in full, then the Teilfreistellung applies (InvStG §19, §20). Vorabpauschalen of the current year are not computed.",
          "Brokers in Germany usually withhold the tax already; this estimate is for foreign brokers or for checking the Steuerbescheinigung.",
          "Crypto (§23 EStG): taxable if sold within one year, at the personal rate; total private-sale gains below 1,000 EUR are tax-free, above it everything is taxed. Crypto losses only offset §23 gains (one-year carry-back or carry-forward). Soli on the personal income tax is not included.",
          "FIFO is applied per asset across all trades; the BMF letter of 6 March 2025 allows FIFO per wallet.",
          "Losses carried from previous years are not taken as input.",
        ],
      }, [ECB_SOURCE, ...SOURCES], ctx.now()),
    };
  },
});

export const taxDeManifest = defineDomain({
  name: "tax-de",
  version: "1.0.0",
  endpoint: "/mcp/tax-de",
  deployment: "inline",
  usesLlm: false,
  coverage: "Germany: capital income tax on securities and funds, and private crypto sales, tax years 2024-2026.",
  tools: [deCapitalGains],
});
