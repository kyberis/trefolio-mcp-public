/**
 * Versioned Spanish IRPF rules (territorio común, base imponible del ahorro).
 * Sources and verification status: docs/tax-rules/es-nl.md, Part A. Orientative; not tax advice.
 */
export const RULES_VERSION = "ES-2026.1";
export const SUPPORTED_YEARS = [2024, 2025, 2026] as const;

/** Combined state (art. 66.1) + autonomic (art. 76) savings scale. 2025+: Ley 7/2024 DF 7ª raises the top rate to 30%. */
export function savingsScale(year: number): [upTo: number, rate: number][] {
  return [[6000, 0.19], [50000, 0.21], [200000, 0.23], [300000, 0.27], [Infinity, year >= 2025 ? 0.30 : 0.28]];
}

/** Art. 33.5 f) LIRPF: listed securities repurchased within two months before or after a loss sale. */
export const REPURCHASE_MONTHS = 2;
/** Art. 33.5 e) may reach crypto (1 year after the sale); not settled in official guidance, so warning only. */
export const CRYPTO_REPURCHASE_WARN_MONTHS = 12;
/** Art. 49 LIRPF: cross-offset limit between G/L and RCM balances, and carryforward years. */
export const CROSS_OFFSET = 0.25;
export const CARRY_YEARS = 4;

export const SOURCES = [
  { name: "Ley 35/2006 del IRPF (arts. 33, 35, 37, 49, 66, 76), BOE consolidated text", url: "https://www.boe.es/buscar/act.php?id=BOE-A-2006-20764" },
  { name: "AEAT Manual práctico Renta 2025, ganancias y pérdidas patrimoniales", url: "https://sede.agenciatributaria.gob.es/Sede/ayuda/manuales-videos-folletos/manuales-practicos/irpf-2025.html" },
];
