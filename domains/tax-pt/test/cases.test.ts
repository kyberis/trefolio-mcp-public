import { describe, it, expect } from "vitest";
import { createEcbClient, MemoryCache } from "@trefolio/data";
import { fixtureFetch } from "../../../packages/data/test/fixture-fetch.ts";
import { taxPtManifest } from "../src/manifest.ts";

const ecb = createEcbClient({ fetch: fixtureFetch().fetch, cache: new MemoryCache() });
const ctx = { now: () => new Date("2026-12-19T10:00:00Z"), services: { ecb } };
const tool = (name: string) => taxPtManifest.tools.find((t) => t.name === name)!;
async function run(name: string, input: unknown) {
  const t = tool(name);
  const parsed = t.input.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid_input", message: parsed.error.message };
  return t.handler(parsed.data, ctx);
}
const tr = (date: string, side: "buy" | "sell", asset: string, quantity: number, price: number, currency = "EUR", fees?: number) =>
  ({ date, side, asset, quantity, price, currency, ...(fees !== undefined ? { fees } : {}) });

// Expected values computed by hand from the ECB fixture rates (USD 2025-01-10 1.0304, 2025-06-06 1.1411, 2025-10-03 1.1734; GBP 2025-03-03 0.8253, 2025-09-01 0.8662).
describe("pt_capital_gains — hand-computed cases", () => {
  it("case 1: all EUR, single disposal, annex J", async () => {
    const r: any = await run("pt_capital_gains", { tax_year: 2025, trades: [tr("2025-01-10", "buy", "AAPL", 10, 100), tr("2025-09-01", "sell", "AAPL", 10, 150)] });
    expect(r.ok).toBe(true);
    expect(r.data.totals).toEqual({ proceeds_eur: 1500, cost_eur: 1000, gains_eur: 500, losses_eur: 0, net_eur: 500 });
    expect(r.data.tax_estimate_eur).toBe(140);
    expect(r.data.disposals[0]).toMatchObject({ annex: "J", holding_days: 234 });
  });
  it("case 2: USD sold on a Saturday uses Friday's ECB rate; each leg at its own date", async () => {
    const r: any = await run("pt_capital_gains", { tax_year: 2025, trades: [tr("2025-01-10", "buy", "MSFT", 10, 400, "USD"), tr("2025-06-07", "sell", "MSFT", 10, 450, "USD")] });
    expect(r.data.disposals[0]).toMatchObject({ cost_eur: 3881.99, proceeds_eur: 3943.56, gain_eur: 61.58, buy_rate: { rate: 1.0304, rate_date: "2025-01-10" }, sell_rate: { rate: 1.1411, rate_date: "2025-06-06" } });
    expect(r.data.tax_estimate_eur).toBe(17.24);
  });
  it("case 3: net loss gives zero tax", async () => {
    const r: any = await run("pt_capital_gains", { tax_year: 2025, trades: [tr("2025-01-10", "buy", "X", 5, 200), tr("2025-09-01", "sell", "X", 5, 120)] });
    expect(r.data.totals).toEqual({ proceeds_eur: 600, cost_eur: 1000, gains_eur: 0, losses_eur: 400, net_eur: -400 });
    expect(r.data.tax_estimate_eur).toBe(0);
  });
  it("case 4: fees add to cost and reduce proceeds", async () => {
    const r: any = await run("pt_capital_gains", { tax_year: 2025, trades: [tr("2025-01-10", "buy", "X", 10, 100, "EUR", 5), tr("2025-09-01", "sell", "X", 10, 110, "EUR", 5)] });
    expect(r.data.totals).toMatchObject({ proceeds_eur: 1095, cost_eur: 1005, net_eur: 90 });
  });
  it("case 5: FIFO runs over history but only reports sales in tax_year", async () => {
    const r: any = await run("pt_capital_gains", { tax_year: 2025, trades: [tr("2024-12-20", "buy", "X", 10, 10), tr("2024-12-30", "sell", "X", 4, 20), tr("2025-03-03", "sell", "X", 6, 30)] });
    expect(r.data.disposals).toHaveLength(1);
    expect(r.data.totals).toEqual({ proceeds_eur: 180, cost_eur: 60, gains_eur: 120, losses_eur: 0, net_eur: 120 });
  });
  it("case 6: Portuguese ISIN goes to annex G, foreign to annex J", async () => {
    const r: any = await run("pt_capital_gains", { tax_year: 2025, trades: [
      tr("2025-01-10", "buy", "PTGAL0AM0009", 100, 15), tr("2025-09-01", "sell", "PTGAL0AM0009", 100, 17),
      tr("2025-01-10", "buy", "IWDA", 10, 80), tr("2025-09-01", "sell", "IWDA", 10, 90),
    ] });
    expect(r.data.by_annex.G.net_eur).toBe(200);
    expect(r.data.by_annex.J.net_eur).toBe(100);
    expect(r.data.totals.net_eur).toBe(300);
    expect(r.data.tax_estimate_eur).toBe(84);
  });
  it("case 7: GBP partial lots across two buys", async () => {
    const r: any = await run("pt_capital_gains", { tax_year: 2025, trades: [
      tr("2025-03-03", "buy", "VOD", 100, 0.7, "GBP"), tr("2025-03-03", "buy", "VOD", 100, 0.8, "GBP"), tr("2025-09-01", "sell", "VOD", 150, 0.9, "GBP"),
    ] });
    expect(r.data.disposals.map((d: any) => [d.quantity, d.cost_eur, d.proceeds_eur, d.gain_eur])).toEqual([[100, 84.82, 103.9, 19.08], [50, 48.47, 51.95, 3.48]]);
    expect(r.data.totals).toEqual({ proceeds_eur: 155.85, cost_eur: 133.28, gains_eur: 22.57, losses_eur: 0, net_eur: 22.57 });
  });
  it("case 10: selling more than held returns insufficient_lots and no result", async () => {
    const r: any = await run("pt_capital_gains", { tax_year: 2025, trades: [tr("2025-01-10", "buy", "X", 1, 10), tr("2025-09-01", "sell", "X", 2, 10)] });
    expect(r).toMatchObject({ ok: false, error: "insufficient_lots" });
    expect(r.data).toBeUndefined();
  });
  it("case 11: a currency without ECB rate is invalid_input", async () => {
    const r: any = await run("pt_capital_gains", { tax_year: 2025, trades: [tr("2025-01-10", "buy", "X", 1, 10, "XYZ"), tr("2025-09-01", "sell", "X", 1, 10, "XYZ")] });
    expect(r).toMatchObject({ ok: false, error: "invalid_input" });
    expect(r.message).toMatch(/XYZ/);
  });
  it("rejects a future tax year", async () => {
    const r: any = await run("pt_capital_gains", { tax_year: 2027, trades: [tr("2025-01-10", "buy", "X", 1, 10)] });
    expect(r).toMatchObject({ ok: false, error: "invalid_input" });
  });
  it("includes meta, tax_year and rules_version", async () => {
    const r: any = await run("pt_capital_gains", { tax_year: 2025, trades: [tr("2025-01-10", "buy", "X", 1, 10), tr("2025-09-01", "sell", "X", 1, 12)] });
    expect(r.data).toMatchObject({ tax_year: 2025, rules_version: "PT-2026.1", as_of: "2026-12-19", disclaimer: "Information, not financial or tax advice." });
    expect(r.data.sources[0].url).toMatch(/^https:\/\/data\.ecb\.europa\.eu/);
  });
});

describe("pt_crypto_gains — hand-computed cases", () => {
  it("case 8: 364 days taxed, 365 and 366 days exempt (CIRS art. 10 n.19)", async () => {
    const r: any = await run("pt_crypto_gains", { tax_year: 2025, trades: [
      tr("2024-06-01", "buy", "BTC", 1, 1000), tr("2025-05-31", "sell", "BTC", 1, 1500),
      tr("2024-06-01", "buy", "ETH", 1, 1000), tr("2025-06-01", "sell", "ETH", 1, 1500),
      tr("2024-06-01", "buy", "SOL", 1, 1000), tr("2025-06-02", "sell", "SOL", 1, 1500),
    ] });
    expect(r.data.disposals.map((d: any) => [d.asset, d.holding_days, d.exempt])).toEqual([["BTC", 364, false], ["ETH", 365, true], ["SOL", 366, true]]);
    expect(r.data.totals).toEqual({ exempt_gain_eur: 1000, taxable_gain_eur: 500, taxable_loss_eur: 0, taxable_net_eur: 500, tax_estimate_eur: 140 });
  });
  it("case 9: USD-priced crypto loss", async () => {
    const r: any = await run("pt_crypto_gains", { tax_year: 2025, trades: [tr("2025-01-10", "buy", "BTC", 1, 100000, "USD"), tr("2025-10-03", "sell", "BTC", 1, 90000, "USD")] });
    expect(r.data.totals).toEqual({ exempt_gain_eur: 0, taxable_gain_eur: 0, taxable_loss_eur: 20349.5, taxable_net_eur: -20349.5, tax_estimate_eur: 0 });
  });
});

describe("manifest", () => {
  it("states prices in the first line of each description", () => {
    expect(tool("pt_capital_gains").description.split("\n")[0]).toMatch(/^Computes Portuguese capital gains.*500 sats via L402/);
    expect(tool("pt_crypto_gains").description.split("\n")[0]).toMatch(/^Computes Portuguese crypto gains.*300 sats via L402/);
  });
});
