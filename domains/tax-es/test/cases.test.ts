import { describe, it, expect } from "vitest";
import { createEcbClient, MemoryCache } from "@trefolio/data";
import { fixtureFetch } from "../../../packages/data/test/fixture-fetch.ts";
import { taxEsManifest } from "../src/manifest.ts";
import { savingsBase, scaleTax } from "../src/savings.ts";

const ecb = createEcbClient({ fetch: fixtureFetch().fetch, cache: new MemoryCache() });
const ctx = { now: () => new Date("2026-12-20T10:00:00Z"), services: { ecb } };
async function run(input: unknown) {
  const t = taxEsManifest.tools.find((x) => x.name === "es_savings_gains")!;
  const parsed = t.input.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid_input", message: parsed.error.message };
  return t.handler(parsed.data, ctx) as Promise<any>;
}
type K = "security" | "crypto";
const tr = (date: string, side: "buy" | "sell", asset: string, quantity: number, price: number, extra: { fees?: number; kind?: K; swap_id?: string } = {}) =>
  ({ date, side, asset, quantity, price, currency: "EUR", kind: "security" as K, ...extra });

describe("savings scale (art. 66.1 + 76 LIRPF)", () => {
  it("ES-3: 60,000 → 12,680 in every year", () => {
    for (const y of [2024, 2025, 2026]) expect(scaleTax(60000, y)).toBe(12680);
  });
  it("ES-3: 350,000 → 85,880 in 2024 (28% top) and 86,880 from 2025 (30% top)", () => {
    expect(scaleTax(350000, 2024)).toBe(85880);
    expect(scaleTax(350000, 2025)).toBe(86880);
    expect(scaleTax(350000, 2026)).toBe(86880);
  });
  it("zero or negative base → 0", () => expect(scaleTax(-5, 2025)).toBe(0));
});

describe("savings base integration (art. 49 LIRPF)", () => {
  it("ES-2 (AEAT Manual 2025, cap. 12 caso práctico): base 200, tax 38, RCM 2021 leftover expires", () => {
    const r = savingsBase({ year: 2025, glNet: 4000, rcmNet: -800, carryforward: [
      { year: 2021, type: "gl", amount: -700 }, { year: 2022, type: "gl", amount: -2100 }, { year: 2021, type: "rcm", amount: -500 },
    ] });
    expect(r.base).toBe(200);
    expect(scaleTax(r.base, 2025)).toBe(38);
    expect(r.carryforwardOut).toEqual([]);
  });
  it("a current net loss carries forward 4 years", () => {
    const r = savingsBase({ year: 2025, glNet: -1500, rcmNet: 0, carryforward: [] });
    expect(r.base).toBe(0);
    expect(r.carryforwardOut).toEqual([{ year: 2025, type: "gl", amount: -1500, last_year: 2029 }]);
  });
  it("current G/L loss offsets at most 25% of positive RCM", () => {
    const r = savingsBase({ year: 2025, glNet: -1000, rcmNet: 2000, carryforward: [] });
    expect(r.base).toBe(1500);
    expect(r.carryforwardOut).toEqual([{ year: 2025, type: "gl", amount: -500, last_year: 2029 }]);
  });
});

describe("es_savings_gains", () => {
  it("ES-1 (AEAT Manual 2025, cap. 11 caso práctico): repurchase within 2 months defers the whole loss", async () => {
    const r = await run({ tax_year: 2025, trades: [
      tr("2015-05-25", "buy", "TSA", 1000, 16.8), tr("2025-07-16", "sell", "TSA", 1000, 12), tr("2025-08-16", "buy", "TSA", 1000, 16.5),
    ] });
    expect(r.ok).toBe(true);
    expect(r.data.disposals[0]).toMatchObject({ gain_eur: -4800, loss_deferred_eur: -4800, integrated_eur: 0 });
    expect(r.data.totals).toMatchObject({ net_gl_eur: 0, deferred_eur: -4800 });
    expect(r.data.tax_estimate_eur).toBe(0);
  });
  it("the deferred loss is released when the repurchased shares are sold with no new repurchase", async () => {
    const r = await run({ tax_year: 2026, trades: [
      tr("2015-05-25", "buy", "TSA", 1000, 16.8), tr("2025-07-16", "sell", "TSA", 1000, 12), tr("2025-08-16", "buy", "TSA", 1000, 16.5),
      tr("2026-03-02", "sell", "TSA", 1000, 17),
    ] });
    expect(r.data.disposals[0]).toMatchObject({ gain_eur: 500, released_deferred_eur: -4800, loss_deferred_eur: 0, integrated_eur: -4300 });
    expect(r.data.totals.net_gl_eur).toBe(-4300);
  });
  it("a December loss sale warns that a January repurchase would defer it", async () => {
    const r = await run({ tax_year: 2025, trades: [tr("2025-01-10", "buy", "X", 10, 100), tr("2025-12-15", "sell", "X", 10, 80)] });
    expect(r.data.disposals[0]).toMatchObject({ integrated_eur: -200, loss_deferred_eur: 0 });
    expect(r.data.warnings.join(" ")).toMatch(/X.*2026-02-15/);
  });
  it("a partial repurchase defers the loss pro rata", async () => {
    const r = await run({ tax_year: 2025, trades: [tr("2024-01-10", "buy", "X", 10, 100), tr("2025-06-02", "sell", "X", 10, 80), tr("2025-07-01", "buy", "X", 4, 85)] });
    expect(r.data.disposals[0]).toMatchObject({ gain_eur: -200, loss_deferred_eur: -80, integrated_eur: -120 });
  });
  it("gains are never deferred", async () => {
    const r = await run({ tax_year: 2025, trades: [tr("2024-01-10", "buy", "X", 10, 100), tr("2025-06-02", "sell", "X", 10, 120), tr("2025-07-01", "buy", "X", 10, 85)] });
    expect(r.data.disposals[0]).toMatchObject({ gain_eur: 200, loss_deferred_eur: 0, integrated_eur: 200 });
  });
  it("ES-4: crypto swap uses the higher market value for both legs; FIFO cost of ETH is that value", async () => {
    const r = await run({ tax_year: 2025, trades: [
      tr("2025-01-10", "buy", "BTC", 1, 40000, { fees: 40, kind: "crypto" }),
      tr("2025-06-01", "sell", "BTC", 1, 60000, { kind: "crypto", swap_id: "s1" }),
      tr("2025-06-01", "buy", "ETH", 15, 3900, { kind: "crypto", swap_id: "s1" }),
      tr("2025-11-20", "sell", "ETH", 5, 3000, { fees: 15, kind: "crypto" }),
    ] });
    expect(r.data.disposals.map((d: any) => [d.asset, d.gain_eur])).toEqual([["BTC", 19960], ["ETH", -5015]]);
    expect(r.data.totals.net_gl_eur).toBe(14945);
    expect(r.data.tax_estimate_eur).toBe(3018.45);
    expect(r.data.modelo100_2025).toMatchObject({ crypto: { "1814_gains": 19960, "1813_losses": 5015 } });
    expect(r.data.warnings.join(" ")).toMatch(/ETH.*2026-11-20/);
  });
  it("crypto losses are not deferred by default", async () => {
    const r = await run({ tax_year: 2025, trades: [tr("2025-01-10", "buy", "ETH", 1, 3000, { kind: "crypto" }), tr("2025-05-10", "sell", "ETH", 1, 2000, { kind: "crypto" }), tr("2025-05-20", "buy", "ETH", 1, 2100, { kind: "crypto" })] });
    expect(r.data.disposals[0]).toMatchObject({ integrated_eur: -1000, loss_deferred_eur: 0 });
  });
  it("a swap_id needs exactly one sell and one buy on the same date", async () => {
    const r = await run({ tax_year: 2025, trades: [tr("2025-01-10", "buy", "BTC", 1, 40000, { kind: "crypto" }), tr("2025-06-01", "sell", "BTC", 1, 60000, { kind: "crypto", swap_id: "s1" })] });
    expect(r).toMatchObject({ ok: false, error: "invalid_input" });
  });
  it("review #1: a deferred loss stays deferred when the repurchased shares are sold and bought again within 2 months", async () => {
    const r = await run({ tax_year: 2026, trades: [
      tr("2015-05-25", "buy", "TSA", 1000, 16.8), tr("2025-07-16", "sell", "TSA", 1000, 12), tr("2025-08-16", "buy", "TSA", 1000, 16.5),
      tr("2026-03-02", "sell", "TSA", 1000, 21.5), tr("2026-03-10", "buy", "TSA", 1000, 21),
    ] });
    expect(r.data.disposals[0]).toMatchObject({ gain_eur: 5000, released_deferred_eur: 0, loss_deferred_eur: -4800, integrated_eur: 5000 });
  });
  it("review #2: no deferral when the only buy in the prior 2 months is the one being sold and nothing was held before", async () => {
    const r = await run({ tax_year: 2025, trades: [tr("2025-03-01", "buy", "X", 100, 10), tr("2025-04-01", "sell", "X", 50, 8)] });
    expect(r.data.disposals[0]).toMatchObject({ gain_eur: -100, loss_deferred_eur: 0, integrated_eur: -100 });
  });
  it("two buys in the prior 2 months keep the repurchase rule", async () => {
    const r = await run({ tax_year: 2025, trades: [tr("2025-03-01", "buy", "X", 50, 10), tr("2025-03-15", "buy", "X", 50, 10), tr("2025-04-01", "sell", "X", 50, 8)] });
    expect(r.data.disposals[0]).toMatchObject({ gain_eur: -100, loss_deferred_eur: -100, integrated_eur: 0 });
  });
  it("kind is required, so crypto is never treated as a security by default", async () => {
    const r = await run({ tax_year: 2025, trades: [{ date: "2025-01-10", side: "buy", asset: "BTC", quantity: 1, price: 1, currency: "EUR" }] });
    expect(r).toMatchObject({ ok: false, error: "invalid_input" });
  });
  it("rejects tax years without verified rules", async () => {
    const r = await run({ tax_year: 2023, trades: [tr("2023-01-10", "buy", "X", 1, 1)] });
    expect(r.ok).toBe(false);
  });
  it("applies dividends and carryforward when given", async () => {
    const r = await run({ tax_year: 2025, rcm_net_eur: -800, carryforward: [{ year: 2021, type: "gl", amount: -700 }, { year: 2022, type: "gl", amount: -2100 }, { year: 2021, type: "rcm", amount: -500 }],
      trades: [tr("2024-01-10", "buy", "X", 100, 10), tr("2025-03-03", "sell", "X", 100, 50)] });
    expect(r.data.totals.net_gl_eur).toBe(4000);
    expect(r.data.savings_base_eur).toBe(200);
    expect(r.data.tax_estimate_eur).toBe(38);
  });
});
