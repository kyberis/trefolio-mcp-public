/**
 * Versioned German rules for private investors. Sources: docs/tax-rules/eu-survey.md (Germany) and the
 * 2026-12-20 checks on gesetze-im-internet.de listed in docs/superpowers/plans/2026-12-20-tax-es-nl-de.md.
 * Orientative; not tax advice.
 */
export const RULES_VERSION = "DE-2026.2";
export const SUPPORTED_YEARS = [2024, 2025, 2026] as const;

/** §32d(1) EStG Abgeltungsteuer. */
export const FLAT_RATE = 0.25;
/** SolZG §4 S.1 and S.4, §3(3) S.2: 5.5% on the §32d tax with no Freigrenze. */
export const SOLI = 0.055;
/** §20(9) EStG Sparer-Pauschbetrag, single / jointly assessed. */
export const sparer = (joint: boolean) => (joint ? 2000 : 1000);
/** InvStG §20(1)-(2) Teilfreistellung for private investors; §2(6)-(7) fund definitions. */
export const TEILFREISTELLUNG: Record<string, number> = { equity_fund: 0.3, mixed_fund: 0.15, other_fund: 0 };
/** §23(1) Nr.2 EStG: taxable if sold within one year of acquisition. */
export const CRYPTO_HOLD_MONTHS = 12;
/** §23(3) S.5 EStG (from 2024): total private-sale gains below 1,000 EUR are tax-free (Freigrenze, not an allowance). */
export const CRYPTO_FREIGRENZE = 1000;

export const SOURCES = [
  { name: "EStG §20, §23, §32d", url: "https://www.gesetze-im-internet.de/estg/__20.html" },
  { name: "SolZG 1995 §3, §4", url: "https://www.gesetze-im-internet.de/solzg_1995/__4.html" },
  { name: "InvStG 2018 §2, §19, §20", url: "https://www.gesetze-im-internet.de/invstg_2018/__20.html" },
];
