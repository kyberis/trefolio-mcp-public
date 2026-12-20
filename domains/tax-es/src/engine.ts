import { addMonths } from "@trefolio/tax-core";
import { REPURCHASE_MONTHS } from "./rules.ts";

/** A trade already converted to EUR. gross = quantity × price; fees separate. */
export interface EurTrade { i: number; date: string; side: "buy" | "sell"; asset: string; kind: "security" | "crypto"; quantity: number; grossEur: number; feesEur: number }

export interface EsDisposal {
  asset: string; kind: "security" | "crypto"; sell_date: string; quantity: number;
  cost_eur: number; proceeds_eur: number;
  /** proceeds − cost of this sale. */
  gain_eur: number;
  /** Losses deferred earlier (art. 33.5 f) attached to the shares sold now and released by this definitive sale. */
  released_deferred_eur: number;
  /** Loss (own or carried from earlier sales) not integrated now because of a repurchase; moves to the repurchased shares. */
  loss_deferred_eur: number;
  /** What enters the savings base this year: gain + released − deferred. */
  integrated_eur: number;
  lots: { buy_date: string; quantity: number; cost_eur: number }[];
}

interface Lot { date: string; i: number; qty: number; cost: number; deferred: number }
const EPS = 1e-9;

/**
 * FIFO per asset (art. 37.2; crypto per AEAT Manual, global across exchanges) with the art. 33.5 f) repurchase rule
 * for securities. Interpretation of the AEAT Manual steps (docs/tax-rules/es-nl.md A4): repurchased units R =
 * min(sold, units bought in the 2 months before the sale still held after it + units bought in the 2 months after);
 * the loss × R/sold is deferred and attached to those units, and released when they are sold.
 */
export function runEngine(trades: EurTrade[]): EsDisposal[] | { error: "insufficient_lots"; asset: string; sell_date: string } {
  const ordered = [...trades].sort((a, b) => a.date.localeCompare(b.date) || a.i - b.i);
  const lots = new Map<string, Lot[]>();
  const pending = new Map<number, number>(); // buy trade index -> deferred loss to attach when it is processed
  const out: EsDisposal[] = [];
  for (const [pos, t] of ordered.entries()) {
    const q = lots.get(t.asset) ?? [];
    lots.set(t.asset, q);
    if (t.side === "buy") {
      q.push({ date: t.date, i: t.i, qty: t.quantity, cost: t.grossEur + t.feesEur, deferred: pending.get(t.i) ?? 0 });
      continue;
    }
    const held = q.reduce((s, l) => s + l.qty, 0);
    if (held + EPS < t.quantity) return { error: "insufficient_lots", asset: t.asset, sell_date: t.date };
    const proceeds = t.grossEur - t.feesEur;
    let remaining = t.quantity, cost = 0, released = 0;
    const used: EsDisposal["lots"] = [];
    while (remaining > EPS) {
      const lot = q[0];
      const take = Math.min(lot.qty, remaining);
      const share = take / lot.qty;
      const c = lot.cost * share, d = lot.deferred * share;
      cost += c; released += d;
      used.push({ buy_date: lot.date, quantity: take, cost_eur: c });
      lot.qty -= take; lot.cost -= c; lot.deferred -= d; remaining -= take;
      if (lot.qty <= EPS) q.shift();
    }
    const gain = proceeds - cost;
    // Repurchased units R (art. 33.5 f). They decide both a new deferral and whether earlier deferred losses
    // attached to the units sold are released: only a definitive sale (no homogeneous buy within ±2 months) releases them.
    let r = 0;
    let prevLots: Lot[] = [], postBuys: EurTrade[] = [];
    if (t.kind === "security" && (gain < -EPS || released < -EPS)) {
      const from = addMonths(t.date, -REPURCHASE_MONTHS), to = addMonths(t.date, REPURCHASE_MONTHS);
      const before = ordered.slice(0, pos).filter((x) => x.asset === t.asset);
      const buysInWindow = before.filter((x) => x.side === "buy" && x.date >= from).length;
      const heldAtStart = before.filter((x) => x.date < from).reduce((s, x) => s + (x.side === "buy" ? x.quantity : -x.quantity), 0);
      // AEAT Manual: no limitation if there was a single purchase in the prior 2 months and nothing was held when they began.
      const singleBuyException = buysInWindow === 1 && heldAtStart <= EPS;
      prevLots = singleBuyException ? [] : q.filter((l) => l.date >= from && l.date <= t.date);
      postBuys = ordered.slice(pos + 1).filter((x) => x.side === "buy" && x.asset === t.asset && x.date <= to);
      const prevQty = prevLots.reduce((s, l) => s + l.qty, 0);
      const postQty = postBuys.reduce((s, x) => s + x.quantity, 0);
      r = Math.min(t.quantity, prevQty + postQty);
    }
    const ratio = r / t.quantity;
    // The part of (own loss + attached deferred loss) that belongs to repurchased units moves to them; gains are never deferred.
    const carried = (Math.min(gain, 0) + released) * ratio;
    const releasedNow = released * (1 - ratio);
    if (r > EPS && carried < -EPS) {
      const perUnit = carried / r;
      let toAttach = r;
      for (const l of prevLots) { const u = Math.min(l.qty, toAttach); l.deferred += perUnit * u; toAttach -= u; if (toAttach <= EPS) break; }
      for (const b of postBuys) { if (toAttach <= EPS) break; const u = Math.min(b.quantity, toAttach); pending.set(b.i, (pending.get(b.i) ?? 0) + perUnit * u); toAttach -= u; }
    }
    out.push({
      asset: t.asset, kind: t.kind, sell_date: t.date, quantity: t.quantity,
      cost_eur: cost, proceeds_eur: proceeds, gain_eur: gain,
      released_deferred_eur: releasedNow, loss_deferred_eur: carried, integrated_eur: gain + released - carried, lots: used,
    });
  }
  return out;
}
