import { describe, it, expect } from "vitest";
import { resolveSettings, SettingsCache, MemoryStores, DEFAULT_SETTINGS } from "../src/index.ts";

const manifests = [{ tools: [{ name: "pt_capital_gains", priceSats: 500 }, { name: "pt_crypto_gains", priceSats: 300 }] }];

describe("resolveSettings", () => {
  it("fills defaults from manifests when nothing is stored", () => {
    const s = resolveSettings(null, manifests);
    expect(s.paymentsEnabled).toBe(true);
    expect(s.rateLimitPerMin).toBe(60);
    expect(s.invoiceExpirySec).toBe(600);
    expect(s.credits).toEqual({ minSats: 1000, maxSats: 1000000 });
    expect(s.tools.pt_capital_gains).toEqual({ enabled: true, priceSats: 500, trialPerIpPerDay: 0 });
  });
  it("keeps stored overrides and adds new tools with manifest defaults", () => {
    const s = resolveSettings({ ...DEFAULT_SETTINGS, rateLimitPerMin: 5, tools: { pt_crypto_gains: { enabled: false, priceSats: 99, trialPerIpPerDay: 2 } } }, manifests);
    expect(s.rateLimitPerMin).toBe(5);
    expect(s.tools.pt_crypto_gains).toEqual({ enabled: false, priceSats: 99, trialPerIpPerDay: 2 });
    expect(s.tools.pt_capital_gains.priceSats).toBe(500);
  });
});

describe("SettingsCache", () => {
  it("refreshes from the store after the TTL", async () => {
    const stores = new MemoryStores();
    let t = 0;
    const cache = new SettingsCache(stores, manifests, { ttlMs: 15000, now: () => t });
    expect((await cache.get()).tools.pt_crypto_gains.priceSats).toBe(300);
    await stores.putSettings({ ...DEFAULT_SETTINGS, tools: { pt_crypto_gains: { enabled: true, priceSats: 10, trialPerIpPerDay: 0 } } });
    t = 10000;
    expect((await cache.get()).tools.pt_crypto_gains.priceSats).toBe(300);
    t = 16000;
    expect((await cache.get()).tools.pt_crypto_gains.priceSats).toBe(10);
  });
});
