import { describe, it, expect } from "vitest";
import { taxNlManifest } from "../src/manifest.ts";

const ctx = { now: () => new Date("2026-12-20T10:00:00Z"), services: {} };
async function run(input: unknown) {
  const t = taxNlManifest.tools.find((x) => x.name === "nl_box3")!;
  const parsed = t.input.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "invalid_input", message: parsed.error.message };
  return t.handler(parsed.data, ctx) as Promise<any>;
}

describe("nl_box3 forfaitair (art. 5.2-5.5 Wet IB 2001)", () => {
  it("NL-1 (Belastingdienst 2025 example): voordeel 12,885", async () => {
    const r = await run({ tax_year: 2025, bank_eur: 150000, other_assets_eur: 275000, debts_eur: 100000 });
    expect(r.ok).toBe(true);
    expect(r.data.deemed).toMatchObject({ rendement_eur: 15627.6, rendementsgrondslag_eur: 328800, grondslag_eur: 271116, share: 0.8245, voordeel_eur: 12885 });
    expect(r.data.tax_estimate_eur).toBe(4638.6);
    expect(r.data.provisional).toBe(false);
  });
  it("NL-2 (Belastingdienst werkelijk rendement 2025): actual 13,500 > deemed 7,838, so the deemed return is taxed", async () => {
    const r = await run({ tax_year: 2025, bank_eur: 100000, other_assets_eur: 150000, debts_eur: 0,
      actual: { income_eur: 1700, other_start_eur: 150000, other_end_eur: 160000, purchases_eur: 1200, sales_eur: 3000 } });
    expect(r.data.deemed.voordeel_eur).toBe(7838);
    expect(r.data.actual.actual_return_eur).toBe(13500);
    expect(r.data.taxed_on).toBe("deemed");
    expect(r.data.tax_estimate_eur).toBe(2821.68);
  });
  it("a lower actual return replaces the deemed one, floored at zero, with no tax-free allowance", async () => {
    const r = await run({ tax_year: 2025, bank_eur: 0, other_assets_eur: 200000, debts_eur: 0,
      actual: { income_eur: 0, other_start_eur: 200000, other_end_eur: 190000, purchases_eur: 0, sales_eur: 0 } });
    expect(r.data.actual.actual_return_eur).toBe(0);
    expect(r.data.taxed_on).toBe("actual");
    expect(r.data.tax_estimate_eur).toBe(0);
  });
  it("NL-4: 2026 uses provisional bank and debt rates and says so", async () => {
    const r = await run({ tax_year: 2026, bank_eur: 150000, other_assets_eur: 275000, debts_eur: 100000 });
    expect(r.data.deemed).toMatchObject({ rendement_eur: 15822.6, grondslag_eur: 269443, share: 0.8194, voordeel_eur: 12965 });
    expect(r.data.provisional).toBe(true);
    expect(r.data.rules_version).toMatch(/provisional/);
  });
  it("a fiscal partner doubles the tax-free assets and the debt threshold", async () => {
    const r = await run({ tax_year: 2025, bank_eur: 150000, other_assets_eur: 0, debts_eur: 0, fiscal_partner: true });
    expect(r.data.deemed).toMatchObject({ heffingvrij_vermogen_eur: 115368, grondslag_eur: 34632, share: 0.2308, voordeel_eur: 474 });
  });
  it("assets below the tax-free amount → no tax", async () => {
    const r = await run({ tax_year: 2024, bank_eur: 50000, other_assets_eur: 5000, debts_eur: 0 });
    expect(r.data.deemed.voordeel_eur).toBe(0);
    expect(r.data.tax_estimate_eur).toBe(0);
  });
  it("debts larger than assets give a zero rendement, not a negative one", async () => {
    const r = await run({ tax_year: 2025, bank_eur: 1000, other_assets_eur: 0, debts_eur: 500000 });
    expect(r.data.deemed.rendement_eur).toBe(0);
    expect(r.data.tax_estimate_eur).toBe(0);
  });
  it("rejects years without verified rules", async () => {
    const r = await run({ tax_year: 2023, bank_eur: 1, other_assets_eur: 0, debts_eur: 0 });
    expect(r.ok).toBe(false);
  });
});
