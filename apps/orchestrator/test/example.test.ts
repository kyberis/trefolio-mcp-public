import { describe, it, expect } from "vitest";
import { makeApp, rest, callTool, capitalGainsArgs } from "./helpers.ts";

const PAID = ["pt_capital_gains", "pt_crypto_gains", "es_savings_gains", "nl_box3", "de_capital_gains"];

describe("get_example (free sample output)", () => {
  it("returns the real output of every paid tool for its fixed sample input, without charging", async () => {
    const { app, stores } = makeApp();
    for (const tool of PAID) {
      const r = await callTool(app, "get_example", { tool });
      expect(r.isError, tool).toBe(false);
      expect(r.json).toMatchObject({ example: true, tool });
      expect(r.json.input).toBeTypeOf("object");
      expect(r.json.output).toBeTypeOf("object");
      expect(r.json.note).toContain(tool);
    }
    expect(stores.payments).toHaveLength(0);
    const [day] = await stores.stats("2026-12-19", "2026-12-19");
    expect(day.outcomes.example).toBe(PAID.length);
    expect(day.outcomes.challenge ?? 0).toBe(0);
  });

  it("never computes on caller data: extra trades are ignored", async () => {
    const { app } = makeApp();
    const plain = await rest(app, "get_example", { tool: "pt_capital_gains" });
    const sneaky = await rest(app, "get_example", { tool: "pt_capital_gains", ...capitalGainsArgs, trades: [{ date: "2025-02-01", side: "buy", asset: "MSFT", quantity: 3, price: 10, currency: "EUR" }] });
    expect(sneaky.res.status).toBe(200);
    expect(sneaky.body).toEqual(plain.body);
    expect(JSON.stringify(sneaky.body)).not.toContain("MSFT");
  });

  it("unknown tool is a clear 404", async () => {
    const { app } = makeApp();
    const r = await rest(app, "get_example", { tool: "nope" });
    expect(r.res.status).toBe(404);
    expect(r.body.error).toBe("unknown_tool");
  });
  it("a tool disabled in settings has no free example either", async () => {
    const { app } = makeApp({ settings: { tools: { pt_capital_gains: { enabled: false, priceSats: 500, trialPerIpPerDay: 0 } } as any } });
    const r = await rest(app, "get_example", { tool: "pt_capital_gains" });
    expect(r.res.status).toBe(404);
  });

  it("a failing example is a clean 503, not a raw 500", async () => {
    const { app } = makeApp({ domains: [{ ...(await import("../src/registry.ts")).domains[0], tools: [{ name: "boom", priceSats: 1, description: "x", input: (await import("zod")).z.object({}), example: {}, handler: async () => { throw new Error("kaput"); } }] }] as any });
    const r = await rest(app, "get_example", { tool: "boom" });
    expect(r.res.status).toBe(503);
    expect(r.body.error).toBe("upstream_unavailable");
  });
});
