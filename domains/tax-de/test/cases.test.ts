import { describe, it, expect } from "vitest";
import { createEcbClient, MemoryCache } from "@trefolio/data";
import { fixtureFetch } from "../../../packages/data/test/fixture-fetch.ts";
import { taxDeManifest } from "../src/manifest.ts";

const ecb = createEcbClient({ fetch: fixtureFetch().fetch, cache: new MemoryCache() });
const ctx = { now: () => new Date("2026-12-20T10:00:00Z"), services: { ecb } };
async function run(input: unknown) {
  const t = taxDeManifest.tools.find((x) => x.name === "de_capital_gains")!;
  const parsed = t.input.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid_input", message: parsed.error.message };
  return t.handler(parsed.data, ctx) as Promise<any>;
}
type Kind = "share" | "equity_fund" | "mixed_fund" | "other_fund" | "other" | "crypto";
const tr = (date: string, side: "buy" | "sell", asset: string, quantity: number, price: number, kind: Kind = "share", extra: Record<string, number> = {}) =>
  ({ date, side, asset, quantity, price, currency: "EUR", kind, ...extra });

describe("de_capital_gains: Abgeltungsteuer (§20, §32d EStG, SolZG)", () => {
  it("share gain 3,000 − Sparer-Pauschbetrag 1,000 → 2,000 × 26.375% = 527.50", async () => {
    const r = await run({ tax_year: 2025, trades: [tr("2025-01-10", "buy", "SAP", 10, 100), tr("2025-09-01", "sell", "SAP", 10, 400)] });
    expect(r.ok).toBe(true);
    expect(r.data.capital).toMatchObject({ share_pot_eur: 3000, general_pot_eur: 0, sparer_pauschbetrag_eur: 1000, taxable_eur: 2000, income_tax_eur: 500, soli_eur: 27.5, tax_estimate_eur: 527.5 });
  });
  it("share losses do not offset other gains; they carry forward in the share pot", async () => {
    const r = await run({ tax_year: 2025, trades: [
      tr("2025-01-10", "buy", "SAP", 10, 300), tr("2025-09-01", "sell", "SAP", 10, 100),
      tr("2025-01-10", "buy", "BOND", 10, 100, "other"), tr("2025-09-01", "sell", "BOND", 10, 300, "other"),
    ] });
    expect(r.data.capital).toMatchObject({ share_pot_eur: -2000, general_pot_eur: 2000, taxable_eur: 1000, tax_estimate_eur: 263.75 });
    expect(r.data.capital.carryforward).toMatchObject({ share_losses_eur: -2000, general_losses_eur: 0 });
  });
  it("general losses offset share gains", async () => {
    const r = await run({ tax_year: 2025, trades: [
      tr("2025-01-10", "buy", "SAP", 10, 100), tr("2025-09-01", "sell", "SAP", 10, 400),
      tr("2025-01-10", "buy", "BOND", 10, 300, "other"), tr("2025-09-01", "sell", "BOND", 10, 200, "other"),
    ] });
    expect(r.data.capital).toMatchObject({ taxable_eur: 1000, tax_estimate_eur: 263.75 });
  });
  it("equity fund: Vorabpauschale deducted in full, then 30% Teilfreistellung", async () => {
    const r = await run({ tax_year: 2025, trades: [tr("2024-01-10", "buy", "IWDA", 10, 100, "equity_fund"), tr("2025-09-01", "sell", "IWDA", 10, 200, "equity_fund", { vorabpauschale_eur: 100 })] });
    expect(r.data.disposals[0]).toMatchObject({ gain_eur: 1000, vorabpauschale_eur: 100, teilfreistellung: 0.3, taxable_gain_eur: 630 });
    expect(r.data.capital).toMatchObject({ general_pot_eur: 630, taxable_eur: 0, tax_estimate_eur: 0 });
  });
  it("mixed fund gets 15% Teilfreistellung; joint filers get 2,000", async () => {
    const r = await run({ tax_year: 2025, joint: true, trades: [tr("2025-01-10", "buy", "MIX", 10, 100, "mixed_fund"), tr("2025-09-01", "sell", "MIX", 10, 500, "mixed_fund")] });
    expect(r.data.disposals[0].taxable_gain_eur).toBe(3400);
    expect(r.data.capital).toMatchObject({ sparer_pauschbetrag_eur: 2000, taxable_eur: 1400, tax_estimate_eur: 369.25 });
  });
});

describe("de_capital_gains: review fixes", () => {
  it("review #4: kind is required", async () => {
    const r = await run({ tax_year: 2025, trades: [{ date: "2025-01-10", side: "buy", asset: "BTC", quantity: 1, price: 1, currency: "EUR" }] });
    expect(r).toMatchObject({ ok: false, error: "invalid_input" });
  });
  it("review #3: crypto FIFO per wallet when wallets are given", async () => {
    const r = await run({ tax_year: 2025, personal_marginal_rate: 0.42, trades: [
      { ...tr("2024-01-10", "buy", "BTC", 1, 30000, "crypto"), wallet: "A" },
      { ...tr("2025-03-01", "buy", "BTC", 1, 40000, "crypto"), wallet: "B" },
      { ...tr("2025-09-01", "sell", "BTC", 1, 50000, "crypto"), wallet: "B" },
    ] });
    expect(r.data.disposals[0]).toMatchObject({ asset: "BTC", wallet: "B", crypto_exempt: false, gain_eur: 10000 });
    expect(r.data.crypto).toMatchObject({ taxable_eur: 10000, tax_estimate_eur: 4200 });
  });
  it("review #5: Vorabpauschalen received on the first working day of tax_year are taxed after Teilfreistellung", async () => {
    const r = await run({ tax_year: 2025, trades: [tr("2025-01-10", "buy", "SAP", 10, 100), tr("2025-09-01", "sell", "SAP", 10, 300)],
      vorabpauschalen: [{ fund: "IWDA", kind: "equity_fund", amount_eur: 1000 }] });
    expect(r.data.capital).toMatchObject({ share_pot_eur: 2000, general_pot_eur: 700, taxable_eur: 1700, tax_estimate_eur: 448.38 });
  });
  it("review #6: dividends and interest use the Sparer-Pauschbetrag first", async () => {
    const r = await run({ tax_year: 2025, other_capital_income_eur: 1000, trades: [tr("2025-01-10", "buy", "SAP", 10, 100), tr("2025-09-01", "sell", "SAP", 10, 400)] });
    expect(r.data.capital).toMatchObject({ taxable_eur: 3000, tax_estimate_eur: 791.25 });
  });
  it("review #6: allowance already used at a German bank is not applied again", async () => {
    const r = await run({ tax_year: 2025, sparer_used_eur: 1000, trades: [tr("2025-01-10", "buy", "SAP", 10, 100), tr("2025-09-01", "sell", "SAP", 10, 400)] });
    expect(r.data.capital).toMatchObject({ sparer_pauschbetrag_eur: 0, taxable_eur: 3000 });
  });
});

describe("de_capital_gains: private crypto sales (§23 EStG)", () => {
  it("net short-term crypto gain below 1,000 is tax-free (Freigrenze)", async () => {
    const r = await run({ tax_year: 2025, personal_marginal_rate: 0.42, trades: [tr("2025-01-10", "buy", "BTC", 1, 10000, "crypto"), tr("2025-06-02", "sell", "BTC", 1, 10999.99, "crypto")] });
    expect(r.data.crypto).toMatchObject({ net_eur: 999.99, freigrenze_applied: true, taxable_eur: 0, tax_estimate_eur: 0 });
  });
  it("reaching 1,000 taxes the whole amount at the personal rate", async () => {
    const r = await run({ tax_year: 2025, personal_marginal_rate: 0.42, trades: [tr("2025-01-10", "buy", "BTC", 1, 10000, "crypto"), tr("2025-06-02", "sell", "BTC", 1, 11000, "crypto")] });
    expect(r.data.crypto).toMatchObject({ net_eur: 1000, freigrenze_applied: false, taxable_eur: 1000, tax_estimate_eur: 420 });
  });
  it("crypto held more than one year is exempt; exactly one year is still taxable", async () => {
    const r = await run({ tax_year: 2025, personal_marginal_rate: 0.3, trades: [
      tr("2024-01-10", "buy", "ETH", 1, 1000, "crypto"), tr("2025-01-11", "sell", "ETH", 1, 5000, "crypto"),
      tr("2024-01-10", "buy", "SOL", 1, 1000, "crypto"), tr("2025-01-10", "sell", "SOL", 1, 3000, "crypto"),
    ] });
    expect(r.data.disposals.map((d: any) => [d.asset, d.crypto_exempt])).toEqual([["SOL", false], ["ETH", true]]);
    expect(r.data.crypto).toMatchObject({ exempt_gain_eur: 4000, net_eur: 2000, taxable_eur: 2000, tax_estimate_eur: 600 });
  });
  it("without a personal rate the crypto tax is not estimated", async () => {
    const r = await run({ tax_year: 2025, trades: [tr("2025-01-10", "buy", "BTC", 1, 10000, "crypto"), tr("2025-06-02", "sell", "BTC", 1, 15000, "crypto")] });
    expect(r.data.crypto).toMatchObject({ taxable_eur: 5000, tax_estimate_eur: null });
  });
  it("rejects years without verified rules", async () => {
    const r = await run({ tax_year: 2023, trades: [tr("2023-01-10", "buy", "X", 1, 1)] });
    expect(r.ok).toBe(false);
  });
});

describe("de_capital_gains: prior-year loss carryforward (§20(6) S.2-4, §20(9) S.4 EStG)", () => {
  const shareGain = [tr("2025-01-10", "buy", "SAP", 10, 100), tr("2025-09-01", "sell", "SAP", 10, 400)]; // +3,000 share pot
  const bondGain = [tr("2025-01-10", "buy", "BOND", 10, 100, "other"), tr("2025-09-01", "sell", "BOND", 10, 200, "other")]; // +1,000 general pot
  it("share losses carried forward offset only share gains, before the Sparer-Pauschbetrag", async () => {
    const r = await run({ tax_year: 2025, trades: [...shareGain, ...bondGain], prior_losses: { share_eur: 2500 } });
    // shares 3,000 − 2,500 = 500; general 1,000; 1,500 − 1,000 allowance = 500 taxable
    expect(r.data.capital).toMatchObject({ taxable_eur: 500, prior_losses_used: { share_eur: 2500, general_eur: 0 }, carryforward: { share_losses_eur: 0, general_losses_eur: 0 } });
  });
  it("unused share losses stay share losses; they never touch general income", async () => {
    const r = await run({ tax_year: 2025, trades: bondGain, prior_losses: { share_eur: 5000 } });
    expect(r.data.capital).toMatchObject({ taxable_eur: 0, sparer_pauschbetrag_eur: 1000, prior_losses_used: { share_eur: 0, general_eur: 0 }, carryforward: { share_losses_eur: -5000, general_losses_eur: 0 } });
  });
  it("general losses carried forward offset general income first, then share gains; the rest carries on", async () => {
    const r = await run({ tax_year: 2025, trades: [...shareGain, ...bondGain], prior_losses: { general_eur: 3500 } });
    // general 1,000 − 1,000; shares 3,000 − 2,500 = 500 → below the allowance; nothing left over
    expect(r.data.capital).toMatchObject({ taxable_eur: 0, sparer_pauschbetrag_eur: 500, prior_losses_used: { share_eur: 0, general_eur: 3500 }, carryforward: { general_losses_eur: 0 } });
    const more = await run({ tax_year: 2025, trades: bondGain, prior_losses: { general_eur: 1500 } });
    expect(more.data.capital).toMatchObject({ taxable_eur: 0, prior_losses_used: { general_eur: 1000 }, carryforward: { general_losses_eur: -500 } });
  });
  it("without prior_losses nothing changes", async () => {
    const r = await run({ tax_year: 2025, trades: shareGain });
    expect(r.data.capital).toMatchObject({ taxable_eur: 2000, prior_losses_used: { share_eur: 0, general_eur: 0 } });
  });
});
