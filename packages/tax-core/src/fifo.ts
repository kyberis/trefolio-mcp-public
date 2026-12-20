import type { Trade } from "./trade.ts";

export interface Leg { date: string; amount: number; currency: string }
export interface Disposal { asset: string; quantity: number; buy: Leg; sell: Leg }
export type FifoError = { error: "insufficient_lots"; asset: string; sell_date: string };

const EPS = 1e-9;

/**
 * FIFO matching per asset. Amounts stay in each trade's own currency:
 * buy.amount = qty × price + fees share (cost), sell.amount = qty × price − fees share (proceeds).
 * Trades are ordered by date; same-day trades keep input order.
 */
export function fifoMatch(trades: Trade[]): Disposal[] | FifoError {
  const r = fifoRun(trades);
  return "error" in r ? r : r.out;
}

export interface OpenLot { asset: string; date: string; quantity: number; unit_cost: number; currency: string }

/** What FIFO leaves unsold after all trades, oldest lot first per asset (unit_cost includes the buy fees share, in the trade currency). */
export function openLots(trades: Trade[]): OpenLot[] | FifoError {
  const r = fifoRun(trades);
  if ("error" in r) return r;
  return [...r.lots].flatMap(([asset, q]) => q.filter((l) => l.qty > EPS).map((l) => ({ asset, date: l.date, quantity: l.qty, unit_cost: l.unitCost, currency: l.currency })));
}

function fifoRun(trades: Trade[]): { out: Disposal[]; lots: Map<string, { date: string; qty: number; unitCost: number; currency: string }[]> } | FifoError {
  const ordered = trades.map((t, i) => ({ t, i })).sort((a, b) => a.t.date.localeCompare(b.t.date) || a.i - b.i).map((x) => x.t);
  const lots = new Map<string, { date: string; qty: number; unitCost: number; currency: string }[]>();
  const out: Disposal[] = [];
  for (const t of ordered) {
    const fees = t.fees ?? 0;
    if (t.side === "buy") {
      const q = lots.get(t.asset) ?? [];
      q.push({ date: t.date, qty: t.quantity, unitCost: (t.quantity * t.price + fees) / t.quantity, currency: t.currency });
      lots.set(t.asset, q);
      continue;
    }
    const q = lots.get(t.asset) ?? [];
    const held = q.reduce((s, l) => s + l.qty, 0);
    if (held + EPS < t.quantity) return { error: "insufficient_lots", asset: t.asset, sell_date: t.date };
    const unitProceeds = (t.quantity * t.price - fees) / t.quantity;
    let remaining = t.quantity;
    while (remaining > EPS) {
      const lot = q[0];
      const take = Math.min(lot.qty, remaining);
      out.push({
        asset: t.asset,
        quantity: take,
        buy: { date: lot.date, amount: take * lot.unitCost, currency: lot.currency },
        sell: { date: t.date, amount: take * unitProceeds, currency: t.currency },
      });
      lot.qty -= take;
      remaining -= take;
      if (lot.qty <= EPS) q.shift();
    }
  }
  return { out, lots };
}
