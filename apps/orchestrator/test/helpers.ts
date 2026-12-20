import { MemoryStores, FakeLightningNode, SettingsCache, DEFAULT_SETTINGS, type Settings, type PaymentNotice } from "@trefolio/platform";
import { createEcbClient, MemoryCache } from "@trefolio/data";
import type { DomainManifest } from "@trefolio/domain-sdk";
import { fixtureFetch } from "../../../packages/data/test/fixture-fetch.ts";
import { createOrchestrator } from "../src/app.ts";
import type { Facilitator } from "../src/billing/x402.ts";
import { domains as registryDomains } from "../src/registry.ts";

export const config = {
  l402RootKey: "root-key-for-tests-0123456789abcdef",
  adminPassword: "pw", sessionSecret: "s".repeat(32), ipHashSalt: "salt",
  dynamo: { table: "t", region: "eu-west-1" },
  lightning: { backend: "fake" as const, url: "" },
  publicBaseUrl: "https://mcp.trefolio.localhost",
  backendBaseUrl: "https://backend.trefolio.localhost",
  captureBodies: false,
};

export function makeApp(opts: { domains?: DomainManifest[]; settings?: Partial<Settings>; now?: () => Date; toolTimeoutMs?: number; captureBodies?: boolean; originVerify?: string; facilitator?: Facilitator } = {}) {
  const stores = new MemoryStores();
  const lightning = new FakeLightningNode();
  const domains = opts.domains ?? registryDomains;
  if (opts.settings) stores.settings = { ...DEFAULT_SETTINGS, ...opts.settings };
  let clock = opts.now ?? (() => new Date("2026-12-19T10:00:00Z"));
  const settings = new SettingsCache(stores, domains, { ttlMs: 0 });
  const ecb = createEcbClient({ fetch: fixtureFetch().fetch, cache: new MemoryCache() });
  const notices: PaymentNotice[] = [];
  const notifier = { async paymentReceived(n: PaymentNotice) { notices.push(n); } };
  const app = createOrchestrator({ domains, stores, lightning, settings, config: { ...config, captureBodies: opts.captureBodies ?? false, originVerify: opts.originVerify }, services: { ecb }, now: () => clock(), toolTimeoutMs: opts.toolTimeoutMs, notifier, ...(opts.facilitator ? { facilitator: opts.facilitator } : {}) });
  return { app, stores, lightning, notices, setNow: (f: () => Date) => { clock = f; } };
}

export const capitalGainsArgs = {
  tax_year: 2025,
  trades: [
    { date: "2025-01-10", side: "buy", asset: "AAPL", quantity: 10, price: 100, currency: "EUR" },
    { date: "2025-09-01", side: "sell", asset: "AAPL", quantity: 10, price: 150, currency: "EUR" },
  ],
};

export const IP = { "x-forwarded-for": "10.0.0.1" };

export async function rest(app: ReturnType<typeof makeApp>["app"], tool: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await app.request(`/v1/${tool}`, { method: "POST", headers: { "content-type": "application/json", ...IP, ...headers }, body: JSON.stringify(body) });
  return { res, body: (await res.json()) as any };
}

let id = 0;
export async function rpc(app: ReturnType<typeof makeApp>["app"], path: string, method: string, params: unknown = {}, headers: Record<string, string> = {}) {
  const res = await app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18", ...IP, ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
  });
  const j = (await res.json()) as any;
  return j.result ?? j;
}

export async function callTool(app: ReturnType<typeof makeApp>["app"], name: string, args: unknown, path = "/mcp", headers: Record<string, string> = {}) {
  const r = await rpc(app, path, "tools/call", { name, arguments: args }, headers);
  const text = r.content?.[0]?.text;
  return { isError: r.isError === true, json: text ? JSON.parse(text) : r };
}
