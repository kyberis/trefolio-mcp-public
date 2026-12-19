import { describe, it, expect } from "vitest";
import { createEcbClient, MemoryCache, EcbError } from "../src/index.ts";
import { fixtureFetch } from "./fixture-fetch.ts";

describe("ECB client", () => {
  it("uses the last business day on or before a weekend date", async () => {
    const ecb = createEcbClient({ fetch: fixtureFetch().fetch, cache: new MemoryCache() });
    expect(await ecb.rate("USD", "2026-01-03")).toEqual({ rate: 1.1721, rate_date: "2026-01-02" });
  });
  it("uses the exact day when published", async () => {
    const ecb = createEcbClient({ fetch: fixtureFetch().fetch, cache: new MemoryCache() });
    expect(await ecb.rate("USD", "2025-12-31")).toEqual({ rate: 1.175, rate_date: "2025-12-31" });
  });
  it("returns 1 for EUR without fetching", async () => {
    const f = fixtureFetch();
    const ecb = createEcbClient({ fetch: f.fetch, cache: new MemoryCache() });
    expect(await ecb.rate("EUR", "2026-01-03")).toEqual({ rate: 1, rate_date: "2026-01-03" });
    expect(f.calls.length).toBe(0);
  });
  it("caches repeated lookups", async () => {
    const f = fixtureFetch();
    const ecb = createEcbClient({ fetch: f.fetch, cache: new MemoryCache() });
    await ecb.rate("USD", "2026-01-03");
    await ecb.rate("USD", "2026-01-03");
    expect(f.calls.length).toBe(1);
  });
  it("throws EcbError for an unknown currency", async () => {
    const ecb = createEcbClient({ fetch: fixtureFetch().fetch, cache: new MemoryCache() });
    await expect(ecb.rate("XYZ", "2026-01-03")).rejects.toBeInstanceOf(EcbError);
  });
});
