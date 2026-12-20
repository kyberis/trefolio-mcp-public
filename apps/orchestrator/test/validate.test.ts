import { describe, it, expect } from "vitest";
import { makeApp, callTool, rest, capitalGainsArgs } from "./helpers.ts";

describe("validate_trades (free)", () => {
  it("valid input: price, counts and FIFO open positions, without the result", async () => {
    const { app, stores } = makeApp({ settings: { x402PayTo: "0x209693Bc6afc0C5328bA36FaF03C514EF312287C" } });
    const input = { tax_year: 2025, trades: [
      { date: "2024-03-01", side: "buy", asset: "BTC", quantity: 1, price: 50000, currency: "EUR" },
      { date: "2025-01-10", side: "buy", asset: "BTC", quantity: 1, price: 90000, currency: "EUR" },
      { date: "2025-06-01", side: "sell", asset: "BTC", quantity: 1.5, price: 100000, currency: "EUR" },
    ] };
    const r = await callTool(app, "validate_trades", { tool: "pt_crypto_gains", input });
    expect(r.isError).toBe(false);
    expect(r.json).toMatchObject({ valid: true, tool: "pt_crypto_gains", price_sats: 300, price_usdc: "0.03", trades: 3, open_positions: [{ asset: "BTC", date: "2025-01-10", quantity: 0.5, unit_cost: 90000, currency: "EUR" }] });
    expect(r.json.disposals).toBeUndefined();
    expect(r.json.total_gain_eur).toBeUndefined();
    expect((await stores.listCalls("2026-12-19", 5))[0]).toMatchObject({ tool: "validate_trades", outcome: "free" });
  });
  it("schema and engine problems come back as valid:false with the same error a paid call would give", async () => {
    const { app } = makeApp();
    const lots = await callTool(app, "validate_trades", { tool: "pt_capital_gains", input: { tax_year: 2025, trades: [{ date: "2025-09-01", side: "sell", asset: "X", quantity: 1, price: 1, currency: "EUR" }] } });
    expect(lots.json).toMatchObject({ valid: false, error: "insufficient_lots" });
    const schema = await callTool(app, "validate_trades", { tool: "pt_capital_gains", input: { tax_year: 2025, trades: [] } });
    expect(schema.json).toMatchObject({ valid: false, error: "invalid_input" });
    const unknown = await callTool(app, "validate_trades", { tool: "nope", input: {} });
    expect(unknown.isError).toBe(true);
  });
  it("works over REST too and tools without trades skip open positions", async () => {
    const { app } = makeApp();
    const r = await rest(app, "validate_trades", { tool: "nl_box3", input: { tax_year: 2025, bank_eur: 1000, other_assets_eur: 0, debts_eur: 0 } });
    expect(r.res.status).toBe(200);
    expect(r.body).toMatchObject({ valid: true, price_sats: 300 });
    expect(r.body.open_positions).toBeUndefined();
    void capitalGainsArgs;
  });
});
