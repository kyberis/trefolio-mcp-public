import { describe, it, expect } from "vitest";
import { fifoMatch } from "../src/fifo.ts";

const t = (date: string, side: "buy" | "sell", quantity: number, price: number, asset = "X", fees?: number) =>
  ({ date, side, asset, quantity, price, currency: "EUR", fees });

describe("fifoMatch", () => {
  it("splits a lot and allocates cost proportionally", () => {
    const r = fifoMatch([t("2025-01-02", "buy", 10, 100, "X", 10), t("2025-02-03", "sell", 4, 120)]);
    expect(Array.isArray(r)).toBe(true);
    const [d] = r as Exclude<typeof r, { error: string }>;
    expect(d).toMatchObject({ asset: "X", quantity: 4, buy: { date: "2025-01-02", amount: 404 }, sell: { date: "2025-02-03", amount: 480 } });
  });
  it("consumes lots oldest first across two buys", () => {
    const r = fifoMatch([t("2025-01-02", "buy", 5, 100), t("2025-01-03", "buy", 5, 200), t("2025-02-03", "sell", 7, 300)]) as { quantity: number; buy: { date: string; amount: number } }[];
    expect(r.map((d) => [d.quantity, d.buy.date, d.buy.amount])).toEqual([[5, "2025-01-02", 500], [2, "2025-01-03", 400]]);
  });
  it("keeps assets independent", () => {
    const r = fifoMatch([t("2025-01-02", "buy", 1, 10, "A"), t("2025-01-02", "buy", 1, 20, "B"), t("2025-02-03", "sell", 1, 30, "B")]) as { buy: { amount: number } }[];
    expect(r[0].buy.amount).toBe(20);
  });
  it("returns insufficient_lots with no partial result when selling more than held", () => {
    expect(fifoMatch([t("2025-01-02", "buy", 1, 10), t("2025-02-03", "sell", 2, 30)])).toEqual({ error: "insufficient_lots", asset: "X", sell_date: "2025-02-03" });
  });
  it("returns insufficient_lots for a sale with no prior buy", () => {
    expect(fifoMatch([t("2025-02-03", "sell", 1, 30), t("2025-03-03", "buy", 1, 10)])).toEqual({ error: "insufficient_lots", asset: "X", sell_date: "2025-02-03" });
  });
});

describe("addMonths", () => {
  it("moves by calendar months and clamps to month end", async () => {
    const { addMonths } = await import("../src/compute.ts");
    expect(addMonths("2025-07-16", 2)).toBe("2025-09-16");
    expect(addMonths("2025-07-16", -2)).toBe("2025-05-16");
    expect(addMonths("2025-12-31", 2)).toBe("2026-02-28");
    expect(addMonths("2025-01-15", -2)).toBe("2024-11-15");
  });
});

import { openLots } from "../src/fifo.ts";
describe("openLots", () => {
  it("returns what FIFO leaves unsold, oldest first, per asset", () => {
    const r = openLots([
      { date: "2025-02-01", side: "buy", asset: "A", quantity: 2, price: 10, currency: "USD", fees: 2 },
      { date: "2025-01-01", side: "buy", asset: "A", quantity: 1, price: 5, currency: "USD" },
      { date: "2025-03-01", side: "sell", asset: "A", quantity: 2, price: 20, currency: "USD" },
      { date: "2025-01-05", side: "buy", asset: "B", quantity: 3, price: 1, currency: "EUR" },
    ]);
    expect(r).toEqual([
      { asset: "A", date: "2025-02-01", quantity: 1, unit_cost: 11, currency: "USD" },
      { asset: "B", date: "2025-01-05", quantity: 3, unit_cost: 1, currency: "EUR" },
    ]);
  });
  it("reports an oversold asset", () => {
    expect(openLots([{ date: "2025-01-01", side: "sell", asset: "A", quantity: 1, price: 1, currency: "EUR" }])).toEqual({ error: "insufficient_lots", asset: "A", sell_date: "2025-01-01" });
  });
});
