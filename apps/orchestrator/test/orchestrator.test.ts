import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { validateManifests } from "@trefolio/domain-sdk";
import { templateManifest } from "@trefolio/domain-_template";
import { makeApp, rpc, rest, capitalGainsArgs, callTool } from "./helpers.ts";
import { domains } from "../src/registry.ts";

describe("registry", () => {
  it("passes the manifest contract", () => {
    expect(validateManifests(domains)).toEqual([]);
    expect(validateManifests([...domains, templateManifest])).toEqual([]);
  });
  it("app code never names a domain (new domains only touch registry.ts)", () => {
    for (const f of ["app.ts", "mcp.ts", "discovery.ts", "billing/gate.ts"]) {
      const src = readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");
      expect(src).not.toMatch(/tax-pt|pt_capital_gains|pt_crypto_gains|_template/);
    }
  });
});

describe("MCP endpoints", () => {
  it("lists paid and free tools on /mcp", async () => {
    const { app } = makeApp();
    const r = await rpc(app, "/mcp", "tools/list");
    expect(r.tools.map((t: any) => t.name).sort()).toEqual(["buy_credits", "de_capital_gains", "es_savings_gains", "get_balance", "get_example", "get_pricing", "nl_box3", "parse_broker_csv", "pt_capital_gains", "pt_crypto_gains", "validate_trades", "what_if_sell"]);
    const cg = r.tools.find((t: any) => t.name === "pt_capital_gains");
    expect(cg.description).toMatch(/500 sats via L402/);
    expect(Object.keys(cg.inputSchema.properties)).toEqual(expect.arrayContaining(["tax_year", "trades", "l402", "credits_token"]));
  });
  it("serves a per-domain endpoint", async () => {
    const { app } = makeApp();
    const r = await rpc(app, "/mcp/tax-pt", "tools/list");
    expect(r.tools.length).toBe(8);
    const nf = await app.request("/mcp/nope", { method: "POST", body: "{}" });
    expect(nf.status).toBe(404);
  });
  it("a template domain appears everywhere with no orchestrator change", async () => {
    const { app } = makeApp({ domains: [...domains, templateManifest] });
    expect((await rpc(app, "/mcp", "tools/list")).tools.map((t: any) => t.name)).toContain("template_echo");
    expect((await rpc(app, "/mcp/_template", "tools/list")).tools.map((t: any) => t.name)).toContain("template_echo");
    const pricing = await (await app.request("/pricing.json")).json() as any;
    expect(pricing.tools.map((t: any) => t.name)).toContain("template_echo");
    const openapi = await (await app.request("/openapi.json")).json() as any;
    expect(Object.keys(openapi.paths)).toContain("/v1/template_echo");
    expect(await (await app.request("/llms.txt")).text()).toContain("template_echo");
  });
});

describe("settings from the backend", () => {
  it("a disabled tool disappears from lists and discovery and cannot be called", async () => {
    const { app } = makeApp({ settings: { tools: { pt_crypto_gains: { enabled: false, priceSats: 300, trialPerIpPerDay: 0 } } } });
    expect((await rpc(app, "/mcp", "tools/list")).tools.map((t: any) => t.name)).not.toContain("pt_crypto_gains");
    const pricing = await (await app.request("/pricing.json")).json() as any;
    expect(pricing.tools.map((t: any) => t.name)).not.toContain("pt_crypto_gains");
    const { res, body } = await rest(app, "pt_crypto_gains", capitalGainsArgs);
    expect(res.status).toBe(404);
    expect(body.error).toBe("tool_disabled");
  });
  it("a changed price shows in pricing.json, the tool description and the challenge", async () => {
    const { app } = makeApp({ settings: { tools: { pt_crypto_gains: { enabled: true, priceSats: 42, trialPerIpPerDay: 0 } } } });
    const pricing = await (await app.request("/pricing.json")).json() as any;
    expect(pricing.tools.find((t: any) => t.name === "pt_crypto_gains").price_sats).toBe(42);
    const listed = (await rpc(app, "/mcp", "tools/list")).tools.find((t: any) => t.name === "pt_crypto_gains");
    expect(listed.description.split("\n")[0]).toMatch(/42 sats via L402/);
    const { body } = await rest(app, "pt_crypto_gains", capitalGainsArgs);
    expect(body.price_sats).toBe(42);
  });
});

describe("REST mirror and errors", () => {
  it("unknown tool is 404", async () => {
    const { res } = await rest(makeApp().app, "nope", {});
    expect(res.status).toBe(404);
  });
  it("invalid input is 400 and never issues an invoice", async () => {
    const { app, lightning } = makeApp();
    let invoices = 0;
    const orig = lightning.createInvoice.bind(lightning);
    lightning.createInvoice = async (...a) => { invoices++; return orig(...a); };
    const { res, body } = await rest(app, "pt_capital_gains", { tax_year: "x" });
    expect(res.status).toBe(400);
    expect(body.error).toBe("invalid_input");
    expect(invoices).toBe(0);
  });
  it("free tools work over MCP", async () => {
    const { app } = makeApp();
    const r = await callTool(app, "get_pricing", {});
    expect(r.json.tools.find((t: any) => t.name === "pt_capital_gains").price_sats).toBe(500);
  });
});

describe("discovery", () => {
  it("serves every machine-readable file", async () => {
    const { app } = makeApp();
    for (const [path, type] of [["/pricing.json", "application/json"], ["/openapi.json", "application/json"], ["/server.json", "application/json"], ["/.well-known/mcp.json", "application/json"], ["/llms.txt", "text/plain"], ["/privacy", "text/plain"], ["/healthz", "application/json"]]) {
      const res = await app.request(path);
      expect(res.status, path).toBe(200);
      expect(res.headers.get("content-type"), path).toContain(type);
    }
  });
  it("pricing.json matches get_pricing", async () => {
    const { app } = makeApp();
    const file = await (await app.request("/pricing.json")).json();
    expect((await callTool(app, "get_pricing", {})).json).toEqual(file);
  });
  it("openapi documents 402 on each paid operation", async () => {
    const o = await (await makeApp().app.request("/openapi.json")).json() as any;
    expect(o.openapi).toBe("3.1.0");
    for (const p of ["/v1/pt_capital_gains", "/v1/pt_crypto_gains"]) {
      expect(o.paths[p].post.responses["402"]).toBeDefined();
      expect(o.paths[p].post["x-price-sats"]).toBeGreaterThan(0);
    }
  });
  it("every paid tool has a human title in tools/list", async () => {
    const { app } = makeApp();
    await rpc(app, "/mcp", "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    const r = await rpc(app, "/mcp", "tools/list");
    const titles = Object.fromEntries(r.tools.map((t: any) => [t.name, t.title]));
    expect(titles).toMatchObject({
      pt_capital_gains: "Portugal capital gains tax (stocks/ETFs)",
      pt_crypto_gains: "Portugal crypto gains tax",
      es_savings_gains: "Spain IRPF savings gains (stocks, ETFs, crypto)",
      nl_box3: "Netherlands Box 3 wealth tax",
      de_capital_gains: "Germany capital gains tax (stocks, funds, crypto)",
    });
  });
  it("serves the public 402 Index domain-verification hash as plain text", async () => {
    const { app } = makeApp();
    const r = await app.request("/.well-known/402index-verify.txt");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toMatch(/^text\/plain/);
    expect(await r.text()).toBe("ee6a5d4e4cfe7a0eef9b434456c23b82ffe92218c0e401e9e63a05db01e7d516");
  });
  it("server.json and well-known describe the remote server", async () => {
    const { app } = makeApp();
    const s = await (await app.request("/server.json")).json() as any;
    expect(s.name).toBe("com.trefolio/finance-tools");
    expect(s.description.length, "MCP registry rejects descriptions over 100 chars").toBeLessThanOrEqual(100);
    expect(s.remotes[0]).toEqual({ type: "streamable-http", url: "https://mcp.trefolio.localhost/mcp" });
    expect(s.repository).toEqual({ url: "https://github.com/kyberis/trefolio-mcp-public", source: "github" });
    const w = await (await app.request("/.well-known/mcp.json")).json() as any;
    expect(w.servers.map((x: any) => x.url)).toEqual(["https://mcp.trefolio.localhost/mcp", ...["tax-pt", "tax-es", "tax-nl", "tax-de", "what-if"].map((d) => `https://mcp.trefolio.localhost/mcp/${d}`)]);
    expect(w.payment.l402).toBeDefined();
  });
});
