/**
 * Versioned Dutch Box 3 rules (forfaitair regime 2024-2026 with the counter-evidence route).
 * Sources and verification status: docs/tax-rules/es-nl.md, Part B. Orientative; not tax advice.
 */
export const RULES_VERSION = "NL-2026.1-provisional";

export interface Box3Year { bank: number; other: number; debt: number; hvv: number; drempel: number; rate: number; provisional: boolean }

/** Art. 5.2 (deemed rates), 5.3 (schuldendrempel), 5.5 (heffingvrij vermogen), 2.13 (36%). Per person; doubled with a fiscal partner. */
export const BOX3: Record<number, Box3Year> = {
  2024: { bank: 0.0144, other: 0.0604, debt: 0.0261, hvv: 57000, drempel: 3700, rate: 0.36, provisional: false },
  2025: { bank: 0.0137, other: 0.0588, debt: 0.027, hvv: 57684, drempel: 3800, rate: 0.36, provisional: false },
  // Bank and debt rates are provisional until set in early 2027 (Belastingdienst box 3 2026 page).
  2026: { bank: 0.0128, other: 0.06, debt: 0.027, hvv: 59357, drempel: 3800, rate: 0.36, provisional: true },
};

export const SOURCES = [
  { name: "Wet inkomstenbelasting 2001, hoofdstuk 5 (arts. 5.2-5.5, 5.25-5.28)", url: "https://wetten.overheid.nl/BWBR0011353/" },
  { name: "Belastingdienst, box 3 berekening en werkelijk rendement", url: "https://www.belastingdienst.nl/wps/wcm/connect/nl/box-3/" },
];
