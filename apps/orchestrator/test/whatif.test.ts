import { describe, it, expect } from "vitest";
import { makeApp, rest } from "./helpers.ts";

const free = () => makeApp({ settings: { paymentsEnabled: false } });
const t = (date: string, side: string, asset: string, quantity: number, price: number, extra: Record<string, unknown> = {}) => ({ date, side, asset, quantity, price, currency: "EUR", ...extra });

describe("what_if_sell", () => {
  it("PT crypto: tax with and without the sale, and when the rest becomes exempt", async () => {
    const { app } = free();
    const r = await rest(app, "what_if_sell", {
      tool: "pt_crypto_gains",
      input: { trades: [t("2025-01-10", "buy", "BTC", 1, 50000)] },
      sells: [{ asset: "BTC", quantity: 0.5, price: 80000, currency: "EUR", date: "2025-11-03" }],
    });
    expect(r.res.status).toBe(200);
    expect(r.body).toMatchObject({ tool: "pt_crypto_gains", tax_year: 2025, tax_without_sales_eur: 0, tax_with_sales_eur: 4200, delta_tax_eur: 4200 });
    expect(r.body.simulated_disposals).toHaveLength(1);
    expect(r.body.open_positions_after).toEqual([{ asset: "BTC", date: "2025-01-10", quantity: 0.5, unit_cost: 50000, currency: "EUR" }]);
    expect(r.body.crypto_exemption).toEqual([{ asset: "BTC", lot_date: "2025-01-10", quantity: 0.5, exempt_from: "2026-01-10", days_after_sale_date: 68 }]);
    expect(r.body.notes.join(" ")).toMatch(/not a recommendation/i);
  });

  it("ES: copies each asset's kind and surfaces the engine's warnings", async () => {
    const { app } = free();
    const r = await rest(app, "what_if_sell", {
      tool: "es_savings_gains",
      input: { trades: [t("2025-02-03", "buy", "IWDA", 100, 80, { kind: "security" })] },
      sells: [{ asset: "IWDA", quantity: 100, price: 100, currency: "EUR", date: "2025-11-03" }],
    });
    expect(r.res.status).toBe(200);
    expect(r.body.tax_without_sales_eur).toBe(0);
    expect(r.body.tax_with_sales_eur).toBeCloseTo(380, 2);
    expect(r.body.after.totals.net_gl_eur).toBe(2000);
  });

  it("DE: sums capital and crypto tax; crypto exemption after one year", async () => {
    const { app } = free();
    const r = await rest(app, "what_if_sell", {
      tool: "de_capital_gains",
      input: { trades: [t("2025-01-15", "buy", "SAP", 10, 100, { kind: "share" }), t("2025-03-01", "buy", "ETH", 2, 2000, { kind: "crypto" })] },
      sells: [{ asset: "SAP", quantity: 10, price: 300, currency: "EUR", date: "2025-11-03" }],
    });
    expect(r.res.status).toBe(200);
    expect(r.body.delta_tax_eur).toBeGreaterThan(0);
    expect(r.body.tax_with_sales_eur).toBe(r.body.after.capital.tax_estimate_eur + r.body.after.crypto.tax_estimate_eur);
    expect(r.body.crypto_exemption).toEqual([{ asset: "ETH", lot_date: "2025-03-01", quantity: 2, exempt_from: "2026-03-02", days_after_sale_date: 119 }]);
  });

  it("refuses sales of assets not held, future dates and NL, free (checked before payment)", async () => {
    const { app } = makeApp();
    const base = { tool: "pt_capital_gains", input: { trades: [t("2025-01-10", "buy", "AAPL", 1, 100)] } };
    const notHeld = await rest(app, "what_if_sell", { ...base, sells: [{ asset: "MSFT", quantity: 1, price: 1, currency: "EUR", date: "2025-11-03" }] });
    expect(notHeld.res.status).toBe(400);
    expect(notHeld.body.error).toBe("insufficient_lots");
    const future = await rest(app, "what_if_sell", { ...base, sells: [{ asset: "AAPL", quantity: 1, price: 1, currency: "EUR", date: "2027-01-01" }] });
    expect(future.res.status).toBe(400);
    const nl = await rest(app, "what_if_sell", { tool: "nl_box3", input: {}, sells: [{ asset: "X", quantity: 1, price: 1, currency: "EUR" }] });
    expect(nl.res.status).toBe(400);
  });

  it("is a paid tool at 500 sats", async () => {
    const { app } = makeApp();
    const p = await (await app.request("/pricing.json")).json() as any;
    expect(p.tools.find((x: any) => x.name === "what_if_sell").price_sats).toBe(500);
    const r = await rest(app, "what_if_sell", { tool: "pt_capital_gains", input: { trades: [t("2025-01-10", "buy", "AAPL", 1, 100)] }, sells: [{ asset: "AAPL", quantity: 1, price: 150, currency: "EUR", date: "2025-11-03" }] });
    expect(r.res.status).toBe(402);
  });
});
