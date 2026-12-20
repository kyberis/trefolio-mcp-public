import { describe, it, expect } from "vitest";
import { makeApp, rpc, capitalGainsArgs } from "./helpers.ts";

describe("MCP structured output", () => {
  it("paid tools declare an outputSchema; results carry structuredContent identical to the text", async () => {
    const { app } = makeApp({ settings: { paymentsEnabled: false } });
    const list = await rpc(app, "/mcp", "tools/list");
    const t = list.tools.find((x: any) => x.name === "pt_capital_gains");
    expect(t.outputSchema).toMatchObject({ type: "object", properties: { tax_year: expect.any(Object), tax_estimate_eur: expect.any(Object), disposals: expect.any(Object) } });
    const withKind = (kind: string) => ({ ...capitalGainsArgs, trades: capitalGainsArgs.trades.map((t) => ({ ...t, kind })) });
    const args: Record<string, unknown> = { pt_capital_gains: capitalGainsArgs, pt_crypto_gains: capitalGainsArgs, es_savings_gains: withKind("security"), de_capital_gains: withKind("share") };
    for (const name of Object.keys(args)) {
      const r = await rpc(app, "/mcp", "tools/call", { name, arguments: args[name] });
      expect(r.isError, name).toBeFalsy();
      expect(r.structuredContent, name).toEqual(JSON.parse(r.content[0].text));
      expect(r.structuredContent.tax_year).toBe(2025);
    }
    const nl = await rpc(app, "/mcp", "tools/call", { name: "nl_box3", arguments: { tax_year: 2025, bank_eur: 100000, other_assets_eur: 0, debts_eur: 0 } });
    expect(nl.structuredContent.tax_estimate_eur).toBeTypeOf("number");
  });
  it("free tools return structuredContent too, errors keep plain text", async () => {
    const { app } = makeApp();
    const p = await rpc(app, "/mcp", "tools/call", { name: "get_pricing", arguments: {} });
    expect(p.structuredContent.tools.length).toBeGreaterThan(0);
    const bad = await rpc(app, "/mcp", "tools/call", { name: "pt_capital_gains", arguments: { tax_year: 2025, trades: [{ date: "2025-01-01", side: "sell", asset: "X", quantity: 1, price: 1, currency: "EUR" }] } });
    expect(bad.isError).toBe(true);
    expect(bad.structuredContent).toBeUndefined();
  });
});
