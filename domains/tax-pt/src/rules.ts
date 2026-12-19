/** Versioned Portuguese tax rules. Orientative calculation; must be validated by a certified accountant. */
export const RULES_VERSION = "PT-2026.1";
/** Autonomous taxation rate for capital gains (CIRS art. 72). */
export const RATE = 0.28;
/** CIRS art. 10 n.19: crypto held for less than 365 days is taxed; 365 days or more is excluded. */
export const CRYPTO_EXEMPT_DAYS = 365;
export const isCryptoExempt = (holdingDays: number) => holdingDays >= CRYPTO_EXEMPT_DAYS;
/** Annex G for Portuguese-source assets (PT ISIN or Euronext Lisbon ticker), annex J for foreign-source. */
export const annexFor = (asset: string): "G" | "J" => (/^PT[A-Z0-9]{10}$/.test(asset) || asset.endsWith(".LS") ? "G" : "J");
export const MIN_TAX_YEAR = 2015;
