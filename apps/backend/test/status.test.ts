import { describe, it, expect } from "vitest";
import { FakeLightningNode, MemoryStores, SettingsCache } from "@trefolio/platform";
import { createBackend } from "../src/app.ts";
import { domains } from "../../orchestrator/src/registry.ts";
import { config } from "../../orchestrator/test/helpers.ts";
import { x402Check, registryCheck, alarmsCheck, killSwitchCheck, lightningCheck, runChecks, snsCheck, httpCheck, lastPaymentCheck } from "../src/status.ts";

const ORIGIN = "https://backend.trefolio.localhost";

describe("status checks", () => {
  it("lightning is up when an unknown-hash lookup answers, down when it throws", async () => {
    expect(await lightningCheck(new FakeLightningNode()).run()).toMatchObject({ state: "ok" });
    const down = { createInvoice: async () => { throw new Error("x"); }, isPaid: async () => { throw new Error("phoenixd payment lookup HTTP 502"); } };
    expect(await lightningCheck(down).run()).toMatchObject({ state: "fail", detail: expect.stringContaining("502") });
  });
  it("kill switch fails when any function has reserved concurrency 0", async () => {
    const ok = await killSwitchCheck({ concurrency: async () => ({ fnA: null, fnB: null }) }).run();
    expect(ok.state).toBe("ok");
    const fired = await killSwitchCheck({ concurrency: async () => ({ fnA: 0, fnB: null }) }).run();
    expect(fired).toMatchObject({ state: "fail", detail: expect.stringContaining("fnA") });
  });
  it("alarms in ALARM fail, SNS pending confirmation warns", async () => {
    expect(await alarmsCheck({ alarms: async () => [{ name: "TrefolioMcp-orchestratorErrors", state: "OK" }] }).run()).toMatchObject({ state: "ok" });
    expect(await alarmsCheck({ alarms: async () => [{ name: "TrefolioMcp-orchestratorErrors", state: "ALARM" }] }).run()).toMatchObject({ state: "fail", detail: expect.stringContaining("orchestratorErrors") });
    expect(await alarmsCheck({ alarms: async () => [{ name: "TrefolioMcp-PaymentReceived1234", state: "ALARM" }] }).run()).toMatchObject({ state: "ok", detail: expect.stringMatching(/pago reciente/) });
    expect(await snsCheck({ subscriptions: async () => ["PendingConfirmation"] }).run()).toMatchObject({ state: "warn" });
    expect(await snsCheck({ subscriptions: async () => ["arn:aws:sns:eu-west-1:1:t:abc"] }).run()).toMatchObject({ state: "ok" });
  });
  it("http check reports status and a hanging or throwing check becomes a failed row", async () => {
    const fetchOk = async () => new Response("{}", { status: 200 });
    expect(await httpCheck("MCP público", "https://x/healthz", fetchOk).run()).toMatchObject({ state: "ok" });
    const rows = await runChecks([
      { name: "a", run: async () => ({ state: "ok", detail: "" }) },
      { name: "b", run: async () => { throw new Error("boom"); } },
      { name: "c", run: () => new Promise(() => {}) },
    ], 50);
    expect(rows.map((r) => [r.name, r.state])).toEqual([["a", "ok"], ["b", "fail"], ["c", "fail"]]);
    expect(rows[2].detail).toMatch(/timeout/i);
  });
  it("last payment shows the newest payment or 'none yet'", async () => {
    const stores = new MemoryStores();
    const now = () => new Date("2026-12-19T10:00:00Z");
    expect(await lastPaymentCheck(stores, now).run()).toMatchObject({ state: "ok", detail: expect.stringMatching(/ninguno/i) });
    await stores.recordPayment({ at: "2026-12-19T09:00:00.000Z", paymentHash: "h", tool: "nl_box3", sats: 300, method: "l402", client: "c" });
    expect(await lastPaymentCheck(stores, now).run()).toMatchObject({ detail: expect.stringContaining("nl_box3") });
  });
});

describe("registry check", () => {
  const fake = (live: string, reg: string) => async (u: string) =>
    new Response(JSON.stringify(u.includes("server.json") ? { name: "com.trefolio/finance-tools", version: live } : { servers: [{ server: { name: "com.trefolio/finance-tools", version: reg }, _meta: { "io.modelcontextprotocol.registry/official": { isLatest: true } } }] }), { status: 200 });
  it("ok when the registry lists the live version, warns when it is behind", async () => {
    expect(await registryCheck("https://mcp.x", fake("0.1.2", "0.1.2")).run()).toMatchObject({ state: "ok" });
    expect(await registryCheck("https://mcp.x", fake("0.1.3", "0.1.2")).run()).toMatchObject({ state: "warn", detail: expect.stringContaining("mcp-publisher") });
  });
});

describe("x402 check", () => {
  const supported = async () => new Response(JSON.stringify({ kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:8453" }] }), { status: 200 });
  it("warns while no wallet is set, ok when set and the facilitator supports Base", async () => {
    expect(await x402Check(async () => "", supported).run()).toMatchObject({ state: "warn", detail: expect.stringMatching(/Configuración/) });
    expect(await x402Check(async () => "0x209693Bc6afc0C5328bA36FaF03C514EF312287C", supported).run()).toMatchObject({ state: "ok", detail: expect.stringContaining("0x2096…287C") });
    const none = async () => new Response(JSON.stringify({ kinds: [] }), { status: 200 });
    expect(await x402Check(async () => "0x209693Bc6afc0C5328bA36FaF03C514EF312287C", none).run()).toMatchObject({ state: "fail" });
  });
});

describe("/status page", () => {
  it("requires login and renders every check with its state", async () => {
    const stores = new MemoryStores();
    const backend = createBackend({
      stores, domains, settings: new SettingsCache(stores, domains, { ttlMs: 0 }), config, now: () => new Date("2026-12-19T10:00:00Z"),
      status: [lightningCheck(new FakeLightningNode()), { name: "Kill switch", run: async () => ({ state: "fail", detail: "fnA en 0 <b>" }) }],
    });
    expect((await backend.request("/status")).status).toBe(302);
    const login = await backend.request("/login", { method: "POST", headers: { origin: ORIGIN, "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": "10.9.9.9" }, body: "password=pw" });
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    const html = await (await backend.request("/status", { headers: { cookie } })).text();
    expect(html).toContain("phoenixd");
    expect(html).toContain("Kill switch");
    expect(html).toContain("fnA en 0 &lt;b&gt;");
    expect(html).toMatch(/1 con problemas/);
  });
});
