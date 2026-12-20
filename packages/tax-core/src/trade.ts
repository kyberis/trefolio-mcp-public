import { z } from "zod";

export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD").refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), "invalid calendar date");

export const Trade = z.object({
  date: isoDate.describe("Trade date, YYYY-MM-DD"),
  side: z.enum(["buy", "sell"]),
  asset: z.string().min(1).max(32).describe("Ticker, ISIN or crypto symbol; the same identifier for every trade of one asset"),
  quantity: z.number().positive(),
  price: z.number().positive().describe("Unit price in `currency`"),
  currency: z.string().regex(/^[A-Z]{3}$/).describe("ISO 4217 code of the price and fees, e.g. EUR, USD"),
  fees: z.number().min(0).optional().describe("Total fees for this trade, in `currency`"),
});
export type Trade = z.infer<typeof Trade>;

export const GainsInput = z.object({
  tax_year: z.number().int().min(2015).describe("Fiscal year to report, e.g. 2025"),
  trades: z.array(Trade).min(1).max(5000).describe("Full trade history needed for FIFO, including buys from earlier years"),
});
export type GainsInput = z.infer<typeof GainsInput>;
