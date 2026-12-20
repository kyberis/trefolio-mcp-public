import { describe, it, expect } from "vitest";
import { makeApp, rpc, rest, capitalGainsArgs, IP } from "./helpers.ts";

const UA = { "user-agent": "claude-code/2.1" };

describe("traffic metrics", () => {
  it("counts every public request by fixed route label and user agent", async () => {
    const { app, stores } = makeApp();
    await rpc(app, "/mcp", "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } }, UA);
    await rpc(app, "/mcp/tax-pt", "tools/list", {}, UA);
    await app.request("/llms.txt", { headers: { ...IP, ...UA } });
    await app.request("/.well-known/mcp.json", { headers: { ...IP, "user-agent": "GPTBot/1.0" } });
    await app.request("/wp-login.php?x=secret", { headers: { ...IP, "user-agent": "scanner" } });
    await rest(app, "pt_capital_gains", capitalGainsArgs, UA);
    await rest(app, "no_such_tool", {}, UA);
    await app.request("/healthz");

    const [d] = await stores.traffic("2026-12-19", "2026-12-19");
    expect(d.routes).toEqual({
      "mcp:initialize": 1, "mcp:tools/list": 1, "doc:llms.txt": 1, "doc:.well-known/mcp.json": 1,
      other: 1, "rest:pt_capital_gains": 1, "rest:unknown": 1,
    });
    expect(d.requests).toBe(7);
    expect(d.uniqueClients).toBe(1);
    const agents = await stores.trafficAgents("2026-12-19");
    expect(agents[0]).toMatchObject({ userAgent: "claude-code/2.1", requests: 5 });
  });

  it("never stores tool inputs or raw paths", async () => {
    const { app, stores } = makeApp();
    await rest(app, "pt_capital_gains", capitalGainsArgs, UA);
    await rpc(app, "/mcp", "tools/call", { name: "pt_capital_gains", arguments: capitalGainsArgs }, UA);
    await app.request("/secret-path-123", { headers: IP });
    const dump = JSON.stringify([await stores.traffic("2026-12-19", "2026-12-19"), await stores.trafficAgents("2026-12-19")]);
    expect(dump).not.toContain("AAPL");
    expect(dump).not.toContain("secret-path");
    expect(dump).toContain("mcp:tools/call");
  });

  it("does not record direct hits that skip CloudFront", async () => {
    const { app, stores } = makeApp({ originVerify: "s3cret" });
    expect((await app.request("/llms.txt", { headers: IP })).status).toBe(403);
    expect(await stores.traffic("2026-12-19", "2026-12-19")).toEqual([]);
    await app.request("/llms.txt", { headers: { ...IP, "x-origin-verify": "s3cret" } });
    expect((await stores.traffic("2026-12-19", "2026-12-19"))[0].routes).toEqual({ "doc:llms.txt": 1 });
  });
  it("flags requests that carry x402 payment headers or come from x402 clients", async () => {
    const { app, stores } = makeApp();
    await app.request("/v1/pt_capital_gains", { method: "POST", headers: { ...IP, "content-type": "application/json", "x-payment": "eyJ4NDAyIjoxfQ==" }, body: "{}" });
    await app.request("/v1/pt_capital_gains", { method: "POST", headers: { ...IP, "content-type": "application/json", "payment-signature": "abc" }, body: "{}" });
    await app.request("/llms.txt", { headers: { ...IP, "user-agent": "x402-axios/0.6" } });
    await app.request("/llms.txt", { headers: { ...IP, "user-agent": "claude-code/2.1" } });
    const [d] = await stores.traffic("2026-12-19", "2026-12-19");
    expect(d.x402).toBe(3);
    expect(d.requests).toBe(4);
  });
});
