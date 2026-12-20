import { z } from "zod";
import { defineDomain, defineTool, withMeta, type ToolResult } from "@trefolio/domain-sdk";
import { round2 } from "@trefolio/tax-core";
import { BOX3, RULES_VERSION, SOURCES } from "./rules.ts";

const eur = z.number().min(0).max(1e11);
export const NlInput = z.object({
  tax_year: z.number().int().describe(`Fiscal year: ${Object.keys(BOX3).join(", ")}`),
  bank_eur: eur.describe("Bank balances on 1 January"),
  other_assets_eur: eur.describe("Other assets on 1 January: shares and ETFs at the last closing price of the previous year, crypto, bonds, second home"),
  debts_eur: eur.describe("Box 3 debts on 1 January"),
  fiscal_partner: z.boolean().default(false).describe("Household with a fiscal partner: amounts are the joint totals"),
  actual: z.object({
    income_eur: z.number().describe("Interest, dividends and other regular income of the year"),
    other_start_eur: eur.describe("Value of the other assets on 1 January"),
    other_end_eur: eur.describe("Value of the other assets on 31 December"),
    purchases_eur: eur.default(0).describe("Money put into the other assets during the year (purchases)"),
    sales_eur: eur.default(0).describe("Money taken out of the other assets during the year (sales)"),
    debt_interest_eur: eur.default(0).describe("Interest paid on box 3 debts"),
  }).optional().describe("Optional counter-evidence data (tegenbewijsregeling, art. 5.25-5.28) to compare the actual return"),
});

/** Share of the base above the tax-free amount, truncated to 4 decimals as in the Belastingdienst examples. */
const truncate4 = (x: number) => Math.floor(x * 10000 + 1e-9) / 10000;

export const nlBox3 = defineTool({
  name: "nl_box3",
  example: { tax_year: 2025, bank_eur: 20000, other_assets_eur: 150000, debts_eur: 0 },
  title: "Netherlands Box 3 wealth tax",
  priceSats: 300,
  description:
    "Computes Dutch Box 3 tax on savings and investments (deemed return on 1 January assets, 36%) and compares the actual return under the counter-evidence rule. 300 sats via L402. Coverage: tax years 2024-2026.\n" +
    "Box 3 does not tax individual sales: send the 1 January balances (bank, other assets including crypto, debts). Optionally send the year's actual return data to see whether the tegenbewijsregeling lowers the tax. 2026 bank and debt rates are provisional. Orientative calculation, not tax advice; inputs are processed in memory and never stored.",
  input: NlInput,
  async handler(input, ctx): Promise<ToolResult> {
    const y = BOX3[input.tax_year];
    if (!y) return { ok: false, error: "not_covered", message: `tax_year ${input.tax_year} is not covered; supported: ${Object.keys(BOX3).join(", ")}` };
    const people = input.fiscal_partner ? 2 : 1;
    const hvv = y.hvv * people, drempel = y.drempel * people;
    const debtsCounted = Math.max(input.debts_eur - drempel, 0);
    const rendement = Math.max(y.bank * input.bank_eur + y.other * input.other_assets_eur - y.debt * debtsCounted, 0);
    const rg = input.bank_eur + input.other_assets_eur - debtsCounted;
    const grondslag = Math.max(rg - hvv, 0);
    const share = rg > 0 ? truncate4(grondslag / rg) : 0;
    const voordeel = Math.round(rendement * share);
    const deemed = {
      rendement_eur: round2(rendement), rendementsgrondslag_eur: round2(rg), heffingvrij_vermogen_eur: hvv,
      grondslag_eur: round2(grondslag), share, voordeel_eur: voordeel,
      rates: { bank: y.bank, other: y.other, debt: y.debt },
    };
    let taxable = voordeel, taxedOn: "deemed" | "actual" = "deemed", actual: Record<string, number> | undefined;
    if (input.actual) {
      const a = input.actual;
      const growth = a.other_end_eur - a.other_start_eur - a.purchases_eur + a.sales_eur;
      const actualReturn = Math.max(a.income_eur + growth - a.debt_interest_eur, 0);
      actual = { actual_return_eur: round2(actualReturn), value_growth_eur: round2(growth) };
      if (actualReturn < voordeel) { taxable = actualReturn; taxedOn = "actual"; }
    }
    return {
      ok: true,
      data: withMeta({
        tax_year: input.tax_year,
        rules_version: RULES_VERSION,
        provisional: y.provisional,
        deemed,
        ...(actual ? { actual } : {}),
        taxed_on: taxedOn,
        taxable_income_eur: round2(taxable),
        tax_estimate_eur: round2(taxable * y.rate),
        notes: [
          "Box 3 taxes a deemed return on assets held on 1 January; individual sales and crypto swaps are not taxable events in 2024-2026.",
          "The actual return (art. 5.25-5.28) includes unrealised value changes, gets no tax-free allowance and is at least zero; it only applies when lower than the deemed income.",
          "Transaction costs are not deductible in the actual return; interest on box 3 debts is.",
          "Not modelled: moves between categories around 1 January (art. 5.24), second-home rules, persoonsgebonden aftrek, box 2 holdings, allocation between partners.",
          "The new Box 3 regime (taxing actual returns) starts on 1 January 2029.",
          ...(y.provisional ? ["Bank and debt rates for this year are provisional until the Belastingdienst sets them."] : []),
        ],
      }, SOURCES, ctx.now()),
    };
  },
});

export const taxNlManifest = defineDomain({
  name: "tax-nl",
  version: "1.0.0",
  endpoint: "/mcp/tax-nl",
  deployment: "inline",
  usesLlm: false,
  coverage: "Netherlands Box 3 (savings and investments), tax years 2024-2026, deemed and actual return.",
  tools: [nlBox3],
});
