import { describe, it, expect } from "vitest";
import { SettingsCache } from "@trefolio/platform";
import { createBackend } from "../src/app.ts";
import { domains } from "../../orchestrator/src/registry.ts";
import { makeApp, rest, capitalGainsArgs, config } from "../../orchestrator/test/helpers.ts";

const ORIGIN = "https://backend.trefolio.localhost";

function setup() {
  const orch = makeApp();
  const backend = createBackend({ stores: orch.stores, domains, settings: new SettingsCache(orch.stores, domains, { ttlMs: 0 }), config, now: () => new Date("2026-12-19T10:00:00Z") });
  return { orch, backend };
}

async function login(backend: ReturnType<typeof createBackend>, password = "pw") {
  const res = await backend.request("/login", { method: "POST", headers: { origin: ORIGIN, "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": "10.9.9.9" }, body: `password=${encodeURIComponent(password)}` });
  const cookie = res.headers.get("set-cookie")?.split(";")[0] ?? "";
  return { res, cookie };
}
const post = (backend: ReturnType<typeof createBackend>, path: string, cookie: string, form: Record<string, string>, origin = ORIGIN) =>
  backend.request(path, { method: "POST", headers: { cookie, origin, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString() });

describe("auth", () => {
  it("redirects to /login without a session", async () => {
    const { backend } = setup();
    const r = await backend.request("/");
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe("/login");
  });
  it("rejects a wrong password and accepts the right one with a hardened cookie", async () => {
    const { backend } = setup();
    expect((await login(backend, "nope")).res.status).toBe(401);
    const { res } = await login(backend);
    expect(res.status).toBe(302);
    const sc = res.headers.get("set-cookie")!;
    expect(sc).toMatch(/^tb_session=/);
    expect(sc).toMatch(/HttpOnly/);
    expect(sc).toMatch(/Secure/);
    expect(sc).toMatch(/SameSite=Strict/);
  });
  it("rejects a forged session cookie", async () => {
    const { backend } = setup();
    const r = await backend.request("/", { headers: { cookie: "tb_session=eyJleHAiOjk5OTk5OTk5OTk5fQ.deadbeef" } });
    expect(r.status).toBe(302);
  });
  it("rejects POSTs without a same-origin Origin header", async () => {
    const { backend } = setup();
    const { cookie } = await login(backend);
    expect((await post(backend, "/settings", cookie, { rateLimitPerMin: "5" }, "https://evil.example")).status).toBe(403);
  });
  it("rate limits login attempts", async () => {
    const { backend } = setup();
    for (let i = 0; i < 5; i++) await login(backend, "x");
    expect((await login(backend, "pw")).res.status).toBe(429);
  });
});

describe("settings", () => {
  it("saving settings changes what the orchestrator publishes", async () => {
    const { orch, backend } = setup();
    const { cookie } = await login(backend);
    const page = await backend.request("/settings", { headers: { cookie } });
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("pt_capital_gains");
    expect(html).toContain('value="500"');
    const r = await post(backend, "/settings", cookie, {
      paymentsEnabled: "on", rateLimitPerMin: "30", invoiceExpirySec: "600", creditsMin: "1000", creditsMax: "50000",
      "enabled.pt_capital_gains": "on", "price.pt_capital_gains": "450", "trial.pt_capital_gains": "1",
      "price.pt_crypto_gains": "300", "trial.pt_crypto_gains": "0",
      ...Object.fromEntries(["es_savings_gains", "nl_box3", "de_capital_gains", "what_if_sell"].flatMap((n) => [[`price.${n}`, "500"], [`trial.${n}`, "0"]])),
    });
    expect(r.status).toBe(302);
    const pricing = await (await orch.app.request("/pricing.json")).json() as any;
    expect(pricing.tools.map((t: any) => [t.name, t.price_sats])).toEqual([["pt_capital_gains", 450]]);
    expect((await orch.stores.getSettings())!.rateLimitPerMin).toBe(30);
  });
  it("rejects invalid numbers without saving", async () => {
    const { orch, backend } = setup();
    const { cookie } = await login(backend);
    const r = await post(backend, "/settings", cookie, { rateLimitPerMin: "-1", invoiceExpirySec: "600", creditsMin: "1000", creditsMax: "10" });
    expect(r.status).toBe(400);
    expect(await orch.stores.getSettings()).toBeNull();
  });
});

describe("payments page with USDC", () => {
  it("shows sats and USDC totals and the method", async () => {
    const { orch, backend } = setup();
    await orch.stores.recordPayment({ at: "2026-12-19T09:00:00.000Z", paymentHash: "0xtx1", tool: "nl_box3", sats: 0, usdc: 0.03, method: "x402", client: "c1" });
    await orch.stores.recordPayment({ at: "2026-12-19T09:30:00.000Z", paymentHash: "h2", tool: "pt_capital_gains", sats: 500, method: "l402", client: "c2" });
    const { cookie } = await login(backend);
    const html = await (await backend.request("/payments?month=2026-12", { headers: { cookie } })).text();
    expect(html).toContain("500 sats");
    expect(html).toContain("0.03 USDC");
    expect(html).toContain("x402");
    const csv = await (await backend.request("/payments.csv?month=2026-12", { headers: { cookie } })).text();
    expect(csv.split("\n")[0]).toBe("at,payment_hash,tool,sats,usdc,method");
  });
});

describe("x402 wallet setting", () => {
  const base = { paymentsEnabled: "on", rateLimitPerMin: "60", invoiceExpirySec: "600", creditsMin: "1000", creditsMax: "50000",
    ...Object.fromEntries(["pt_capital_gains", "pt_crypto_gains", "es_savings_gains", "nl_box3", "de_capital_gains", "what_if_sell"].flatMap((n) => [[`enabled.${n}`, "on"], [`price.${n}`, "500"], [`trial.${n}`, "0"]])) };
  it("saves a Base address (trimmed) and the orchestrator starts offering USDC", async () => {
    const { orch, backend } = setup();
    const { cookie } = await login(backend);
    expect(await (await backend.request("/settings", { headers: { cookie } })).text()).toContain('name="x402PayTo"');
    const r = await post(backend, "/settings", cookie, { ...base, x402PayTo: "  0x209693Bc6afc0C5328bA36FaF03C514EF312287C " });
    expect(r.status).toBe(302);
    expect((await orch.stores.getSettings())!.x402PayTo).toBe("0x209693Bc6afc0C5328bA36FaF03C514EF312287C");
  });
  it("rejects anything that is not an EVM address, and empty turns USDC off", async () => {
    const { orch, backend } = setup();
    const { cookie } = await login(backend);
    expect((await post(backend, "/settings", cookie, { ...base, x402PayTo: "bc1qnotanevmaddress" })).status).toBe(400);
    expect((await post(backend, "/settings", cookie, { ...base, x402PayTo: "0x209693Bc6afc0C5328bA36FaF03C514EF31228" })).status).toBe(400);
    expect(await orch.stores.getSettings()).toBeNull();
    expect((await post(backend, "/settings", cookie, { ...base, x402PayTo: "" })).status).toBe(302);
    expect((await orch.stores.getSettings())!.x402PayTo).toBe("");
  });
});

describe("usage", () => {
  it("shows who uses the service and lets the operator block a client", async () => {
    const { orch, backend } = setup();
    await rest(orch.app, "pt_capital_gains", capitalGainsArgs, { "user-agent": "claude-agent/2" });
    const { cookie } = await login(backend);
    const list = await (await backend.request("/clients", { headers: { cookie } })).text();
    const [client] = await orch.stores.listClients();
    expect(list).toContain(client.id);
    expect(list).toContain("claude-agent/2");
    const detail = await (await backend.request(`/clients/${encodeURIComponent(client.id)}`, { headers: { cookie } })).text();
    expect(detail).toContain("challenge");
    expect((await post(backend, `/clients/${encodeURIComponent(client.id)}`, cookie, { label: "test agent", blocked: "on" })).status).toBe(302);
    const r = await rest(orch.app, "pt_capital_gains", capitalGainsArgs);
    expect(r.res.status).toBe(403);
  });
  it("dashboard summarises calls, clients and sats", async () => {
    const { orch, backend } = setup();
    await rest(orch.app, "pt_capital_gains", capitalGainsArgs);
    const { cookie } = await login(backend);
    const html = await (await backend.request("/", { headers: { cookie } })).text();
    expect(html).toMatch(/Llamadas/);
    expect(html).toContain("2026-12-19");
  });
  it("exports payments as CSV for accounting", async () => {
    const { orch, backend } = setup();
    await orch.stores.recordPayment({ at: "2026-12-19T09:00:00.000Z", paymentHash: "ph", tool: "pt_capital_gains", sats: 500, method: "l402", client: "ip:x" });
    const { cookie } = await login(backend);
    const r = await backend.request("/payments.csv?month=2026-12", { headers: { cookie } });
    expect(r.headers.get("content-type")).toContain("text/csv");
    expect((await r.text()).split("\n").slice(0, 2)).toEqual(["at,payment_hash,tool,sats,usdc,method", "2026-12-19T09:00:00.000Z,ph,pt_capital_gains,500,0,l402"]);
  });
  it("calls and payments pages render", async () => {
    const { backend } = setup();
    const { cookie } = await login(backend);
    expect((await backend.request("/calls?day=2026-12-19", { headers: { cookie } })).status).toBe(200);
    expect((await backend.request("/payments?month=2026-12", { headers: { cookie } })).status).toBe(200);
  });
});

describe("traffic", () => {
  it("shows who reached the MCP host by day, route and user agent", async () => {
    const { orch, backend } = setup();
    await orch.app.request("/llms.txt", { headers: { "x-forwarded-for": "10.0.0.7", "user-agent": "GPTBot/1.0 <script>" } });
    await orch.app.request("/mcp", { method: "POST", headers: { "x-forwarded-for": "10.0.0.8", "user-agent": "claude-code/2.1", "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    const { cookie } = await login(backend);
    const html = await (await backend.request("/traffic", { headers: { cookie } })).text();
    expect(html).toContain("2026-12-19");
    expect(html).toContain("mcp:tools/list");
    expect(html).toContain("claude-code/2.1");
    expect(html).toContain("GPTBot/1.0 &lt;script&gt;");
    expect(html).toContain("<th class=\"num\">x402</th>");
    expect(html).not.toContain("<script>");
    const home = await (await backend.request("/", { headers: { cookie } })).text();
    expect(home).toMatch(/Visitas al MCP/);
    expect(home).toContain('href="/traffic"');
  });
});

describe("funnel", () => {
  it("computes initialize → list → call → challenge → paid per agent, bots apart", async () => {
    const { orch, backend } = setup();
    const mcp = (ua: string, method: string, params: unknown = {}) => orch.app.request("/mcp", { method: "POST", headers: { "x-forwarded-for": "10.0.0.9", "user-agent": ua, "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    await mcp("mcpbeat/0.1 (+https://mcpbeat.com/bot/)", "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "b", version: "1" } });
    await mcp("claude-code/2.1", "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "c", version: "1" } });
    await mcp("claude-code/2.1", "tools/list");
    await mcp("claude-code/2.1", "tools/call", { name: "pt_capital_gains", arguments: capitalGainsArgs });
    const { cookie } = await login(backend);
    const html = await (await backend.request("/traffic", { headers: { cookie } })).text();
    const funnel = html.slice(html.indexOf("Embudo"));
    expect(funnel).toMatch(/Clientes \(no bots\)<\/td><td class="num">1<\/td><td class="num">1<\/td><td class="num">1<\/td><td class="num">1<\/td><td class="num">0<\/td>/);
    expect(funnel).toMatch(/Bots<\/td><td class="num">1<\/td><td class="num">0<\/td><td class="num">0<\/td><td class="num">0<\/td><td class="num">0<\/td>/);
    expect(funnel).toContain("claude-code/2.1");
  });
});

describe("call detail (local capture)", () => {
  it("shows request and response JSON, escaped, linked from /calls", async () => {
    const orch = makeApp({ captureBodies: true });
    const backend = createBackend({ stores: orch.stores, domains, settings: new SettingsCache(orch.stores, domains, { ttlMs: 0 }), config: { ...config, captureBodies: true }, now: () => new Date("2026-12-19T10:00:00Z") });
    await rest(orch.app, "pt_capital_gains", capitalGainsArgs, { "user-agent": "<script>alert(1)</script>" });
    const { cookie } = await login(backend);
    const list = await (await backend.request("/calls?day=2026-12-19", { headers: { cookie } })).text();
    const id = orch.stores.calls[0].id!;
    expect(list).toContain(`/calls/${id}`);
    const detail = await (await backend.request(`/calls/${id}`, { headers: { cookie } })).text();
    expect(detail).toContain("payment_required");
    expect(detail).toContain("AAPL");
    expect(detail).not.toContain("<script>alert(1)</script>");
    expect(detail).toContain("&lt;script&gt;");
  });
  it("says when a call has no captured body", async () => {
    const { backend } = setup();
    const { cookie } = await login(backend);
    const r = await backend.request("/calls/nope", { headers: { cookie } });
    expect(r.status).toBe(404);
    expect(await r.text()).toMatch(/CAPTURE_BODIES/);
  });
});
