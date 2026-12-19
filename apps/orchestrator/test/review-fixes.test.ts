import { describe, it, expect } from "vitest";
import { createEcbClient, MemoryCache } from "@trefolio/data";
import { makeApp, rest, capitalGainsArgs } from "./helpers.ts";
import { clientIp } from "../src/ids.ts";
import { verifyMacaroon } from "../src/billing/macaroon.ts";
import { domains } from "../src/registry.ts";
import { fixtureFetch } from "../../../packages/data/test/fixture-fetch.ts";

const ROOT = "root-key-for-tests-0123456789abcdef";
const challengeOf = (res: Response) => {
  const m = /macaroon="([^"]+)", invoice="([^"]+)"/.exec(res.headers.get("www-authenticate")!)!;
  return { macaroon: m[1], hash: verifyMacaroon(ROOT, m[1])!.paymentHash };
};

describe("I1: telemetry failures never cost a paid result", () => {
  it("returns the paid result even if recordCall and recordPayment throw", async () => {
    const { app, lightning, stores } = makeApp();
    const c = await rest(app, "pt_capital_gains", capitalGainsArgs);
    const { macaroon, hash } = challengeOf(c.res);
    const pre = lightning.pay(hash);
    stores.recordCall = async () => { throw new Error("ProvisionedThroughputExceeded"); };
    stores.recordPayment = async () => { throw new Error("ProvisionedThroughputExceeded"); };
    const r = await rest(app, "pt_capital_gains", capitalGainsArgs, { authorization: `L402 ${macaroon}:${pre}` });
    expect(r.res.status).toBe(200);
    expect(r.body.totals.net_eur).toBe(500);
  });
});

describe("I2: slow upstream after payment is refunded", () => {
  it("one ECB fetch per currency for many trade dates", async () => {
    const f = fixtureFetch();
    const ecb = createEcbClient({ fetch: f.fetch, cache: new MemoryCache() });
    const dates = ["2025-01-10", "2025-03-03", "2025-06-07", "2025-09-01", "2025-10-03", "2025-12-30"];
    await ecb.prefetch("USD", dates);
    for (const d of dates) await ecb.rate("USD", d);
    expect(f.calls.length).toBe(1);
    expect(await ecb.rate("USD", "2025-06-07")).toEqual({ rate: 1.1411, rate_date: "2025-06-06" });
  });
  it("a hanging ECB fetch times out as unavailable", async () => {
    const ecb = createEcbClient({ fetch: () => new Promise<Response>(() => {}), cache: new MemoryCache(), timeoutMs: 50 });
    await expect(ecb.rate("USD", "2025-01-10")).rejects.toMatchObject({ kind: "unavailable" });
  });
  it("a tool exceeding the deadline after L402 returns upstream_unavailable with a refund token", async () => {
    const tool = domains[0].tools.find((t) => t.name === "pt_capital_gains")!;
    const handler = tool.handler;
    tool.handler = () => new Promise(() => {});
    try {
      const { app, lightning, stores } = makeApp({ toolTimeoutMs: 50 });
      const c = await rest(app, "pt_capital_gains", capitalGainsArgs);
      const { macaroon, hash } = challengeOf(c.res);
      const r = await rest(app, "pt_capital_gains", capitalGainsArgs, { authorization: `L402 ${macaroon}:${lightning.pay(hash)}` });
      expect(r.res.status).toBe(503);
      expect(r.body.error).toBe("upstream_unavailable");
      expect(await stores.balance(r.body.refund_credits_token)).toBe(500);
    } finally {
      tool.handler = handler;
    }
  });
});

describe("I3: made-up credits tokens cannot dodge limits", () => {
  const rnd = () => `tfc_${[...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  it("rate limit still applies per IP with a fresh random token each call", async () => {
    const { app } = makeApp({ settings: { rateLimitPerMin: 3 } });
    for (let i = 0; i < 3; i++) await rest(app, "get_pricing", {}, { authorization: `Bearer ${rnd()}` });
    expect((await rest(app, "get_pricing", {}, { authorization: `Bearer ${rnd()}` })).res.status).toBe(429);
  });
  it("a blocked IP stays blocked with a random token", async () => {
    const { app, stores } = makeApp();
    await rest(app, "get_pricing", {});
    const [client] = await stores.listClients();
    await stores.setClientMeta(client.id, { blocked: true });
    expect((await rest(app, "get_pricing", {}, { authorization: `Bearer ${rnd()}` })).res.status).toBe(403);
  });
  it("unknown or malformed tokens do not create client records", async () => {
    const { app, stores } = makeApp();
    await rest(app, "get_pricing", {}, { authorization: "Bearer x" });
    await rest(app, "get_pricing", {}, { authorization: `Bearer ${rnd()}` });
    expect((await stores.listClients()).map((c) => c.id.slice(0, 3))).toEqual(["ip:"]);
  });
});

describe("I4: paying at the end of the invoice window", () => {
  it("a paid invoice redeemed after the 10-minute macaroon expiry is kept as credits, once", async () => {
    let t = new Date("2026-12-19T10:00:00Z");
    const { app, lightning, stores } = makeApp({ now: () => t });
    const c = await rest(app, "pt_capital_gains", capitalGainsArgs);
    const { macaroon, hash } = challengeOf(c.res);
    const pre = lightning.pay(hash);
    t = new Date("2026-12-19T10:40:00Z");
    const r = await rest(app, "pt_capital_gains", capitalGainsArgs, { authorization: `L402 ${macaroon}:${pre}` });
    expect(r.body.error).toBe("payment_expired");
    expect(await stores.balance(r.body.refund_credits_token)).toBe(500);
    const again = await rest(app, "pt_capital_gains", capitalGainsArgs, { authorization: `L402 ${macaroon}:${pre}` });
    expect(again.body.refund_credits_token).toBeUndefined();
    expect(again.body.error).toBe("payment_invalid");
  });
});

describe("I5: client IP behind CloudFront", () => {
  it("prefers CloudFront-Viewer-Address over X-Forwarded-For", () => {
    expect(clientIp(new Headers({ "cloudfront-viewer-address": "203.0.113.7:51234", "x-forwarded-for": "1.1.1.1, 9.9.9.9" }))).toBe("203.0.113.7");
    expect(clientIp(new Headers({ "cloudfront-viewer-address": "[2001:db8::1]:443" }))).toBe("2001:db8::1");
  });
});
