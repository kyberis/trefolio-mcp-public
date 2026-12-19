import { describe, it, expect, beforeAll } from "vitest";
import { MemoryStores, DynamoStores, ensureTable, type Stores } from "../src/index.ts";

const impls: [string, () => Promise<Stores>][] = [["memory", async () => new MemoryStores()]];
if (process.env.DYNAMODB_ENDPOINT) {
  impls.push(["dynamo", async () => {
    const table = `test-${Date.now()}-${Math.round(Math.random() * 1e6)}`;
    await ensureTable({ table, endpoint: process.env.DYNAMODB_ENDPOINT, region: "eu-west-1" });
    return new DynamoStores({ table, endpoint: process.env.DYNAMODB_ENDPOINT, region: "eu-west-1" });
  }]);
}

describe.each(impls)("Stores contract (%s)", (_name, make) => {
  let s: Stores;
  beforeAll(async () => { s = await make(); });

  it("claims a preimage hash exactly once", async () => {
    expect(await s.claimPreimage("h1", 600)).toBe(true);
    expect(await s.claimPreimage("h1", 600)).toBe(false);
  });

  it("activates prepaid credits only once the invoice is paid, then debits", async () => {
    await s.createCredits("tok1", "ph1", 1000);
    expect(await s.activateCredits("tok1", async () => false)).toMatchObject({ status: "pending", balance: 0, activatedNow: false });
    expect(await s.activateCredits("tok1", async () => true)).toEqual({ status: "active", balance: 1000, activatedNow: true, paymentHash: "ph1" });
    expect(await s.activateCredits("tok1", async () => true)).toMatchObject({ status: "active", balance: 1000, activatedNow: false });
    expect(await s.debit("tok1", 300)).toBe(true);
    expect(await s.debit("tok1", 800)).toBe(false);
    expect(await s.balance("tok1")).toBe(700);
    await s.credit("tok1", 50);
    expect(await s.balance("tok1")).toBe(750);
    expect(await s.activateCredits("nope", async () => true)).toBeNull();
  });

  it("cannot debit a pending token", async () => {
    await s.createCredits("tok2", "ph2", 1000);
    expect(await s.debit("tok2", 1)).toBe(false);
  });

  it("issues refund tokens with an active balance", async () => {
    const t = await s.newRefundToken(500);
    expect(t).toMatch(/^tfc_[0-9a-f]{64}$/);
    expect(await s.balance(t)).toBe(500);
  });

  it("increments counters atomically", async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => s.incrCounter("c1", 60)));
    expect(results.sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it("round-trips settings", async () => {
    expect(await s.getSettings()).toBeNull();
    const st = { paymentsEnabled: true, rateLimitPerMin: 10, invoiceExpirySec: 600, credits: { minSats: 1000, maxSats: 5000 }, tools: { a: { enabled: false, priceSats: 7, trialPerIpPerDay: 1 } } };
    await s.putSettings(st);
    expect(await s.getSettings()).toEqual(st);
  });

  it("records calls into clients, per-day stats and recent lists", async () => {
    const base = { tool: "pt_crypto_gains", client: "ip:abc", latencyMs: 12, userAgent: "agent/1" };
    await Promise.all([
      s.recordCall({ ...base, at: "2026-12-19T10:00:00.000Z", outcome: "challenge", sats: 0 }),
      s.recordCall({ ...base, at: "2026-12-19T10:00:01.000Z", outcome: "paid", sats: 300 }),
      s.recordCall({ ...base, at: "2026-12-19T10:00:02.000Z", outcome: "paid", sats: 300 }),
    ]);
    const c = await s.getClient("ip:abc");
    expect(c).toMatchObject({ id: "ip:abc", calls: 3, paidCalls: 2, sats: 600, lastUserAgent: "agent/1", lastTool: "pt_crypto_gains", blocked: false });
    const [day] = await s.stats("2026-12-19", "2026-12-19");
    expect(day).toMatchObject({ day: "2026-12-19", calls: 3, paidCalls: 2, sats: 600 });
    expect(day.outcomes).toMatchObject({ challenge: 1, paid: 2 });
    expect(day.byTool.pt_crypto_gains).toEqual({ calls: 3, paidCalls: 2, sats: 600 });
    expect((await s.listCalls("2026-12-19", 10)).length).toBe(3);
    expect((await s.listClientCalls("ip:abc", 10))[0].at).toBe("2026-12-19T10:00:02.000Z");
    expect((await s.listClients()).map((x) => x.id)).toContain("ip:abc");
  });

  it("stores client labels and blocking", async () => {
    await s.recordCall({ tool: "t", client: "ip:blk", latencyMs: 1, userAgent: "x", at: "2026-12-19T11:00:00.000Z", outcome: "free", sats: 0 });
    await s.setClientMeta("ip:blk", { label: "scraper", blocked: true });
    expect(await s.getClient("ip:blk")).toMatchObject({ label: "scraper", blocked: true });
  });

  it("stores and returns captured call bodies (local debug only)", async () => {
    await s.recordCall({ id: "call-1", tool: "t", client: "ip:body", latencyMs: 1, userAgent: "x", at: "2026-12-19T13:00:00.000Z", outcome: "free", sats: 0 });
    expect((await s.listCalls("2026-12-19", 50)).find((c) => c.client === "ip:body")?.id).toBe("call-1");
    expect(await s.getCallBody("call-1")).toBeNull();
    await s.recordCallBody("call-1", { request: { a: 1 }, response: { status: 200, body: { ok: true } } }, 3600);
    expect(await s.getCallBody("call-1")).toEqual({ request: { a: 1 }, response: { status: 200, body: { ok: true } } });
  });

  it("records payments by month", async () => {
    await s.recordPayment({ at: "2026-12-19T12:00:00.000Z", paymentHash: "ph9", tool: "pt_capital_gains", sats: 500, method: "l402", client: "ip:abc" });
    const p = await s.listPayments("2026-12", 10);
    expect(p[0]).toMatchObject({ paymentHash: "ph9", sats: 500, method: "l402" });
  });
});
