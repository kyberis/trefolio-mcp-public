import { z } from "zod";
import { defineDomain, defineTool, withMeta, type ToolResult } from "@trefolio/domain-sdk";
import { ECB_SOURCE, type EcbClient } from "@trefolio/data";
import { Trade, addMonths, computeDisposals, round2 } from "@trefolio/tax-core";
import { CRYPTO_FREIGRENZE, CRYPTO_HOLD_MONTHS, FLAT_RATE, RULES_VERSION, SOLI, SOURCES, SUPPORTED_YEARS, TEILFREISTELLUNG, sparer } from "./rules.ts";

const KINDS = ["share", "equity_fund", "mixed_fund", "other_fund", "other", "crypto"] as const;
type Kind = (typeof KINDS)[number];
const DeTrade = Trade.extend({
  kind: z.enum(KINDS).describe("share; equity_fund (>50% equities), mixed_fund (>=25%), other_fund; other (bonds, certificates); crypto"),
  vorabpauschale_eur: z.number().min(0).optional().describe("On a fund sale: total Vorabpauschalen taxed during the holding period of the units sold"),
  wallet: z.string().min(1).max(64).optional().describe("Crypto wallet or exchange account; FIFO runs per wallet when given (BMF letter of 6 March 2025)"),
});
export const DeInput = z.object({
  tax_year: z.number().int().describe(`Fiscal year: ${SUPPORTED_YEARS.join(", ")}`),
  trades: z.array(DeTrade).min(1).max(5000).describe("Full trade history needed for FIFO, including buys from earlier years"),
  joint: z.boolean().default(false).describe("Jointly assessed spouses (Sparer-Pauschbetrag 2,000 EUR)"),
  personal_marginal_rate: z.number().min(0).max(0.45).optional().describe("Personal marginal income-tax rate for crypto (§23), e.g. 0.42"),
  vorabpauschalen: z.array(z.object({
    fund: z.string().min(1).max(32), kind: z.enum(["equity_fund", "mixed_fund", "other_fund"]), amount_eur: z.number().min(0),
  })).max(200).optional().describe("Vorabpauschalen for the previous calendar year, deemed received on the first working day of tax_year (InvStG §18(3))"),
  other_capital_income_eur: z.number().optional().describe("Dividends and interest of the year not yet taxed (e.g. at a foreign broker); they use the Sparer-Pauschbetrag first"),
  sparer_used_eur: z.number().min(0).optional().describe("Sparer-Pauschbetrag already used elsewhere (Freistellungsauftrag at a German bank)"),
  prior_losses: z.object({
    share_eur: z.number().min(0).optional().describe("Share-sale losses carried forward (Aktienverlusttopf, last Verlustfeststellung or bank Verlustbescheinigung)"),
    general_eur: z.number().min(0).optional().describe("Other capital losses carried forward (allgemeiner Verlusttopf)"),
  }).optional().describe("Capital losses carried forward from previous years (§20(6) EStG), as positive amounts. Crypto (§23) losses are not taken"),
});

const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

export const deCapitalGains = defineTool({
  name: "de_capital_gains",
  example: { tax_year: 2025, trades: [{ date: "2024-04-02", side: "buy", asset: "SAP", quantity: 10, price: 170, currency: "EUR", kind: "share" }, { date: "2025-07-01", side: "sell", asset: "SAP", quantity: 10, price: 250, currency: "EUR", kind: "share" }] },
  title: "Germany capital gains tax (stocks, funds, crypto)",
  priceSats: 500,
  description:
    "Computes German tax on stock, ETF and bond gains (25% Abgeltungsteuer + 5.5% Soli, share-loss pot, fund Teilfreistellung) and on private crypto sales (1-year rule, 1,000 EUR Freigrenze). 500 sats via L402. Coverage: tax years 2024-2026.\n" +
    "Send the full trade history (FIFO per asset) with each asset's kind; only sales inside tax_year are reported. Crypto-to-crypto swaps are disposals: send a sell and a buy at market value. Optional wallet per crypto trade, Vorabpauschalen, dividends/interest and allowance already used. Each leg is converted to EUR at the ECB rate of its date. Returns per-sale detail, loss pots, Sparer-Pauschbetrag, tax estimate and crypto result. Orientative calculation, not tax advice; trades are processed in memory and never stored.",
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
    // FIFO key: per wallet for crypto when given.
    const key = (t: { asset: string; kind: Kind; wallet?: string }) => (t.kind === "crypto" && t.wallet ? `${t.asset}\u0000${t.wallet}` : t.asset);
    const keyed = input.trades.map((t) => ({ ...t, asset: key(t) }));
    for (const t of keyed) kindOf.set(t.asset, t.kind);
    const r = await computeDisposals({ tax_year: input.tax_year, trades: keyed }, ctx.services.ecb as EcbClient, ctx.now());
    if (!r.ok) {
      return r.error === "insufficient_lots" ? { ...r, message: r.message.replace("\u0000", " in wallet ") } : r;
    }

    const ds = r.data.map((d) => {
      const kind = kindOf.get(d.asset)!;
      const v = vorab.get(`${d.asset.split("\u0000")[0]}|${d.sell_date}`);
      const vp = v ? (v.eur * d.quantity) / v.qty : 0;
      const tf = TEILFREISTELLUNG[kind] ?? 0;
      const cryptoExempt = kind === "crypto" && d.sell_date > addMonths(d.buy_date, CRYPTO_HOLD_MONTHS);
      const taxable = kind === "crypto" ? (cryptoExempt ? 0 : d.gain_eur) : (d.gain_eur - vp) * (1 - tf);
      const [asset, wallet] = d.asset.split("\u0000");
      return { ...d, asset, ...(wallet ? { wallet } : {}), kind, vorabpauschale_eur: vp, teilfreistellung: tf, crypto_exempt: cryptoExempt, taxable_gain_eur: taxable };
    });

    const shares = ds.filter((d) => d.kind === "share"), crypto = ds.filter((d) => d.kind === "crypto");
    const general = ds.filter((d) => d.kind !== "share" && d.kind !== "crypto");
    let sharePot = sum(shares.map((d) => d.taxable_gain_eur));
    const vorabYear = sum((input.vorabpauschalen ?? []).map((v) => v.amount_eur * (1 - (TEILFREISTELLUNG[v.kind] ?? 0))));
    let generalPot = sum(general.map((d) => d.taxable_gain_eur)) + vorabYear + (input.other_capital_income_eur ?? 0);
    const sharePot0 = sharePot, generalPot0 = generalPot;
    // §20(6) S.4: share losses only against share gains; general losses offset everything.
    if (generalPot < 0 && sharePot > 0) { const x = Math.min(-generalPot, sharePot); generalPot += x; sharePot -= x; }
    // §20(6) S.2-4: prior share losses only against share gains; prior general losses against any capital income (general first).
    const shareCf = input.prior_losses?.share_eur ?? 0, generalCf = input.prior_losses?.general_eur ?? 0;
    const useShare = Math.min(shareCf, Math.max(sharePot, 0));
    sharePot -= useShare;
    const useGenGeneral = Math.min(generalCf, Math.max(generalPot, 0));
    generalPot -= useGenGeneral;
    const useGenShare = Math.min(generalCf - useGenGeneral, Math.max(sharePot, 0));
    sharePot -= useGenShare;
    const shareLeft = shareCf - useShare, generalLeft = generalCf - useGenGeneral - useGenShare;
    const positive = Math.max(sharePot, 0) + Math.max(generalPot, 0);
    // §20(9) S.4: the allowance cannot exceed the income left after the netting of paragraph 6.
    const allowance = Math.min(Math.max(sparer(input.joint) - (input.sparer_used_eur ?? 0), 0), positive);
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
          prior_losses_used: { share_eur: round2(useShare), general_eur: round2(useGenGeneral + useGenShare) },
          carryforward: { share_losses_eur: round2(Math.min(sharePot, 0) - shareLeft), general_losses_eur: round2(Math.min(generalPot, 0) - generalLeft) },
        },
        crypto: {
          exempt_gain_eur: round2(sum(crypto.filter((d) => d.crypto_exempt).map((d) => Math.max(d.gain_eur, 0)))),
          net_eur: round2(cryptoNet),
          freigrenze_applied: freigrenze,
          taxable_eur: round2(cryptoTaxable),
          tax_estimate_eur: input.personal_marginal_rate === undefined ? null : round2(cryptoTaxable * input.personal_marginal_rate),
          loss_eur: round2(Math.min(cryptoNet, 0)),
        },
        notes: [
          "Abgeltungsteuer 25% plus 5.5% Soli; church tax is not modelled.",
          "Share losses offset only share gains (§20(6) S.4 EStG); the Federal Constitutional Court found this incompatible with the constitution, but it applies until a new rule, at the latest 31.12.2027.",
          "Fund gains: Vorabpauschalen taxed during the holding period are deducted in full, then the Teilfreistellung applies (InvStG §19, §20). The Vorabpauschale itself is only included when sent in `vorabpauschalen`; it is not computed from fund prices.",
          "Brokers in Germany usually withhold the tax already; this estimate is for foreign brokers or for checking the Steuerbescheinigung.",
          "Crypto (§23 EStG): taxable if sold within one year, at the personal rate; total private-sale gains below 1,000 EUR are tax-free, above it everything is taxed. Crypto losses only offset §23 gains (one-year carry-back or carry-forward). Soli on the personal income tax is not included.",
          "Crypto FIFO runs per wallet when `wallet` is given (BMF letter of 6 March 2025); without it, across all trades of the asset.",
          "The crypto Freigrenze covers all §23 private sales (e.g. gold); only the crypto trades sent are included.",
          "Capital losses from previous years are taken in `prior_losses` and offset before the Sparer-Pauschbetrag (§20(6), §20(9) S.4 EStG); losses withheld by a German bank need its Verlustbescheinigung (§20(6) S.5). Crypto (§23) losses from previous years are not taken.",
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
