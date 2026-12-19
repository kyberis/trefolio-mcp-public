import { describe, it, expect } from "vitest";
import { SettingsCache } from "@trefolio/platform";
import { createBackend } from "../../backend/src/app.ts";
import { domains } from "../src/registry.ts";
import { clientIp } from "../src/ids.ts";
import { makeApp, config } from "./helpers.ts";

const SECRET = "origin-secret-0123456789";

describe("only CloudFront may reach the Lambdas (x-origin-verify)", () => {
  it("orchestrator: 403 without the header, 403 with a wrong one, OK with the right one; /healthz open", async () => {
    const { app, stores } = makeApp({ originVerify: SECRET });
    const call = (h: Record<string, string>) => app.request("/v1/get_pricing", { method: "POST", headers: { "content-type": "application/json", ...h }, body: "{}" });
    expect((await call({})).status).toBe(403);
    expect((await call({ "x-origin-verify": "wrong" })).status).toBe(403);
    expect(stores.calls.length).toBe(0);
    expect((await call({ "x-origin-verify": SECRET })).status).toBe(200);
    expect((await app.request("/healthz")).status).toBe(200);
    expect((await app.request("/llms.txt")).status).toBe(403);
  });
  it("orchestrator: no check when ORIGIN_VERIFY is not configured (local without Caddy)", async () => {
    const { app } = makeApp();
    expect((await app.request("/llms.txt")).status).toBe(200);
  });
  it("backend: 403 without the header, login page with it", async () => {
    const orch = makeApp();
    const backend = createBackend({ stores: orch.stores, domains, settings: new SettingsCache(orch.stores, domains, { ttlMs: 0 }), config: { ...config, originVerify: SECRET }, now: () => new Date("2026-12-19T10:00:00Z") });
    expect((await backend.request("/login")).status).toBe(403);
    expect((await backend.request("/login", { headers: { "x-origin-verify": SECRET } })).status).toBe(200);
    expect((await backend.request("/healthz")).status).toBe(200);
  });
});

describe("viewer IP from the CloudFront Function", () => {
  it("prefers x-trefolio-viewer-ip over CloudFront-Viewer-Address and X-Forwarded-For", () => {
    expect(clientIp(new Headers({ "x-trefolio-viewer-ip": "198.51.100.4", "cloudfront-viewer-address": "203.0.113.7:1", "x-forwarded-for": "9.9.9.9" }))).toBe("198.51.100.4");
  });
});
