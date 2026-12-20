import { round2 } from "@trefolio/tax-core";
import { CARRY_YEARS, CROSS_OFFSET, savingsScale } from "./rules.ts";

export interface Carry { year: number; type: "gl" | "rcm"; amount: number }
export interface CarryOut extends Carry { last_year: number }

/** Progressive savings scale applied to the savings base (art. 66.1 + 76). */
export function scaleTax(base: number, year: number): number {
  let tax = 0, from = 0;
  for (const [upTo, rate] of savingsScale(year)) {
    if (base <= from) break;
    tax += (Math.min(base, upTo) - from) * rate;
    from = upTo;
  }
  return round2(tax);
}

/**
 * Art. 49 LIRPF, in the order of the AEAT Manual 2025 (cap. 12):
 * (1) current-year cross-offset up to 25% of the other positive balance;
 * (2) prior losses of the same type, oldest first, without limit;
 * (3) prior leftovers of the other type, jointly capped with (1) at 25%.
 * Prior balances older than 4 years are ignored.
 */
export function savingsBase(o: { year: number; glNet: number; rcmNet: number; carryforward: Carry[] }) {
  let gl = o.glNet, rcm = o.rcmNet;
  let capGl = CROSS_OFFSET * Math.max(o.glNet, 0);
  let capRcm = CROSS_OFFSET * Math.max(o.rcmNet, 0);
  if (rcm < 0 && gl > 0) { const x = Math.min(-rcm, capGl, gl); gl -= x; rcm += x; capGl -= x; }
  if (gl < 0 && rcm > 0) { const x = Math.min(-gl, capRcm, rcm); rcm -= x; gl += x; capRcm -= x; }

  const prior = o.carryforward
    .filter((c) => c.year < o.year && c.year >= o.year - CARRY_YEARS && c.amount < 0)
    .sort((a, b) => a.year - b.year)
    .map((c) => ({ ...c, left: -c.amount }));
  for (const c of prior) {
    if (c.type === "gl") { const x = Math.min(c.left, Math.max(gl, 0)); gl -= x; c.left -= x; }
    else { const x = Math.min(c.left, Math.max(rcm, 0)); rcm -= x; c.left -= x; }
  }
  for (const c of prior) {
    if (c.type === "rcm") { const x = Math.min(c.left, Math.max(gl, 0), capGl); gl -= x; capGl -= x; c.left -= x; }
    else { const x = Math.min(c.left, Math.max(rcm, 0), capRcm); rcm -= x; capRcm -= x; c.left -= x; }
  }

  const out: CarryOut[] = [];
  for (const c of prior) if (c.left > 1e-9 && c.year + CARRY_YEARS > o.year) out.push({ year: c.year, type: c.type, amount: round2(-c.left), last_year: c.year + CARRY_YEARS });
  if (gl < 0) out.push({ year: o.year, type: "gl", amount: round2(gl), last_year: o.year + CARRY_YEARS });
  if (rcm < 0) out.push({ year: o.year, type: "rcm", amount: round2(rcm), last_year: o.year + CARRY_YEARS });
  return { base: round2(Math.max(gl, 0) + Math.max(rcm, 0)), gl: round2(gl), rcm: round2(rcm), carryforwardOut: out };
}
