import { EcbError, type EcbClient } from "@trefolio/data";
import type { ToolResult } from "@trefolio/domain-sdk";
import { fifoMatch } from "./fifo.ts";
import type { GainsInput } from "./trade.ts";

export interface ConvertedDisposal {
  asset: string;
  buy_date: string;
  sell_date: string;
  quantity: number;
  cost_eur: number;
  proceeds_eur: number;
  gain_eur: number;
  holding_days: number;
  buy_rate: { currency: string; rate: number; rate_date: string };
  sell_rate: { currency: string; rate: number; rate_date: string };
}

export const round2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

/** FIFO + ECB conversion of each leg at its own date. Unrounded values; callers round at output. */
export async function computeDisposals(input: GainsInput, ecb: EcbClient, now: Date): Promise<ToolResult<ConvertedDisposal[]>> {
  if (input.tax_year > now.getUTCFullYear()) {
    return { ok: false, error: "invalid_input", message: `tax_year ${input.tax_year} is in the future` };
  }
  const matched = fifoMatch(input.trades);
  if (!Array.isArray(matched)) {
    return {
      ok: false, error: "insufficient_lots",
      message: `Sale of ${matched.asset} on ${matched.sell_date} exceeds the quantity bought before it.`,
      hint: "Include the full trade history (buys from earlier years) so FIFO can match every sale.",
    };
  }
  const year = String(input.tax_year);
  const inYear = matched.filter((d) => d.sell.date.startsWith(year));
  try {
    const byCurrency = new Map<string, string[]>();
    for (const d of inYear) for (const leg of [d.buy, d.sell]) byCurrency.set(leg.currency, [...(byCurrency.get(leg.currency) ?? []), leg.date]);
    await Promise.all([...byCurrency].map(([cur, dates]) => ecb.prefetch(cur, dates)));
    const out: ConvertedDisposal[] = [];
    for (const d of inYear) {
      const [br, sr] = await Promise.all([ecb.rate(d.buy.currency, d.buy.date), ecb.rate(d.sell.currency, d.sell.date)]);
      const cost = d.buy.amount / br.rate;
      const proceeds = d.sell.amount / sr.rate;
      out.push({
        asset: d.asset, buy_date: d.buy.date, sell_date: d.sell.date, quantity: d.quantity,
        cost_eur: cost, proceeds_eur: proceeds, gain_eur: proceeds - cost,
        holding_days: daysBetween(d.buy.date, d.sell.date),
        buy_rate: { currency: d.buy.currency, ...br }, sell_rate: { currency: d.sell.currency, ...sr },
      });
    }
    return { ok: true, data: out };
  } catch (e) {
    const f = ecbFailure(e);
    if (f) return f;
    throw e;
  }
}

/** Maps ECB client errors to tool errors (unknown currency vs upstream down); undefined for anything else. */
export function ecbFailure(e: unknown): { ok: false; error: "invalid_input" | "upstream_unavailable"; message: string; hint?: string } | undefined {
  if (!(e instanceof EcbError)) return undefined;
  return e.kind === "no_rate"
    ? { ok: false, error: "invalid_input", message: `${e.message}. Use an ISO 4217 currency published by the ECB.` }
    : { ok: false, error: "upstream_unavailable", message: "ECB exchange rates are temporarily unavailable; you were not charged.", hint: "Retry in a few minutes." };
}

/** Same day n calendar months later (negative n = earlier), clamped to the month's last day. */
export function addMonths(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12), nm = total % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${String(ny).padStart(4, "0")}-${String(nm + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

export function roundDisposal(d: ConvertedDisposal) {
  return { ...d, cost_eur: round2(d.cost_eur), proceeds_eur: round2(d.proceeds_eur), gain_eur: round2(d.gain_eur) };
}
