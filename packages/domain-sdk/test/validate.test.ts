import { describe, it, expect } from "vitest";
import { z } from "zod";
import { defineDomain, validateManifests, withMeta, DISCLAIMER, type DomainManifest } from "../src/index.ts";

const tool = (name: string, priceSats: number, description: string) => ({
  name, priceSats, description, input: z.object({}),
  handler: async () => ({ ok: true as const, data: {} }),
});
const dom = (name: string, tools: ReturnType<typeof tool>[], extra: Partial<DomainManifest> = {}) =>
  defineDomain({ name, version: "1.0.0", endpoint: `/mcp/${name}`, deployment: "inline", usesLlm: false, coverage: "x", tools, ...extra } as DomainManifest);

describe("validateManifests", () => {
  it("accepts a valid manifest", () => {
    expect(validateManifests([dom("a", [tool("a_x", 500, "Does x. 500 sats via L402. Coverage: all.")])])).toEqual([]);
  });
  it("rejects duplicate tool names across domains", () => {
    const errs = validateManifests([dom("a", [tool("t", 1, "X. 1 sats via L402.")]), dom("b", [tool("t", 1, "X. 1 sats via L402.")])]);
    expect(errs.join()).toMatch(/duplicate tool name: t/);
  });
  it("requires the price in the first line of the description", () => {
    expect(validateManifests([dom("a", [tool("t", 500, "Does x.\n500 sats via L402.")])]).join()).toMatch(/price/);
  });
  it("rejects negative or fractional prices", () => {
    expect(validateManifests([dom("a", [tool("t", -1, "X. -1 sats via L402.")])]).join()).toMatch(/priceSats/);
    expect(validateManifests([dom("a", [tool("t", 1.5, "X. 1.5 sats via L402.")])]).join()).toMatch(/priceSats/);
  });
  it("rejects non-ASCII first lines (descriptions must be English)", () => {
    expect(validateManifests([dom("a", [tool("t", 1, "Calcula plusvalías. 1 sats via L402.")])]).join()).toMatch(/English/);
  });
  it("requires endpoint = /mcp/<name>", () => {
    expect(validateManifests([dom("a", [], { endpoint: "/mcp/b" })]).join()).toMatch(/endpoint/);
  });
  it("rejects usesLlm in the MVP", () => {
    expect(validateManifests([dom("a", [], { usesLlm: true })]).join()).toMatch(/usesLlm/);
  });
});

describe("withMeta", () => {
  it("adds as_of, sources and disclaimer", () => {
    const d = withMeta({ x: 1 }, [{ name: "ECB", url: "https://data.ecb.europa.eu" }], new Date("2026-12-19T10:00:00Z"));
    expect(d).toEqual({ x: 1, as_of: "2026-12-19", sources: [{ name: "ECB", url: "https://data.ecb.europa.eu" }], disclaimer: DISCLAIMER });
    expect(DISCLAIMER).toBe("Information, not financial or tax advice.");
  });
});
