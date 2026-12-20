/**
 * Broker exports → the trades schema. Header-based detection; anything not understood is returned in
 * unparsed_rows with a reason, never guessed. Formats (as documented by the brokers' export screens):
 * - Degiro "Transactions" CSV: Date (DD-MM-YYYY), Product, ISIN, Quantity (negative = sell), Price + unnamed currency column, fees + currency.
 * - Interactive Brokers Activity Statement CSV, "Trades" section: Header/Data rows, Asset Category, Currency, Symbol, Date/Time, Quantity, T. Price, Comm/Fee.
 * - Trading 212 history CSV: Action (Market/Limit/Stop buy|sell), Time, ISIN, Ticker, No. of shares, Price / share, Currency (Price / share).
 * The caller should show the parsed trades to the user before using them.
 */
import type { Trade } from "./trade.ts";

export type Broker = "degiro" | "ibkr" | "trading212";
export interface ParseResult {
  broker: Broker | null;
  trades: Trade[];
  unparsed_rows: { line: number; reason: string }[];
  /** Rows that are not trades by design (deposits, dividends, subtotals). */
  skipped: number;
  warnings: string[];
  /** Assets whose `kind` must be added for es_savings_gains / de_capital_gains. */
  needs_kind: string[];
}

/** RFC 4180-style CSV: quotes, doubled quotes, commas and newlines inside quotes, CRLF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

class Ambiguous extends Error {}
/** Accepts 1234.5, 1,234.5, 1.234,5, 150,25; refuses "1,234" or "1.234,567.8"-style input it cannot read for sure. */
function num(raw: string | undefined): number | null {
  const s = (raw ?? "").trim().replace(/\s/g, "");
  if (!s) return null;
  let t = s;
  const lc = s.lastIndexOf(","), ld = s.lastIndexOf(".");
  if (lc >= 0 && ld >= 0) t = lc > ld ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (lc >= 0) {
    if ((s.match(/,/g) ?? []).length > 1 || /,\d{3}$/.test(s)) throw new Ambiguous(`ambiguous number "${s}" (thousands or decimal comma?)`);
    t = s.replace(",", ".");
  }
  const n = Number(t);
  if (!Number.isFinite(n)) throw new Ambiguous(`not a number: "${s}"`);
  return n;
}

const isoFromDmy = (d: string) => { const m = /^(\d{2})[-/.](\d{2})[-/.](\d{4})$/.exec(d.trim()); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };
const isoPrefix = (d: string) => (/^\d{4}-\d{2}-\d{2}/.test(d.trim()) ? d.trim().slice(0, 10) : null);
const CUR = /^[A-Z]{3}$/;

export function parseBrokerCsv(text: string): ParseResult {
  const rows = parseCsv(text.replace(/^﻿/, ""));
  const out: ParseResult = { broker: null, trades: [], unparsed_rows: [], skipped: 0, warnings: [], needs_kind: [] };
  const warn = (w: string) => { if (!out.warnings.includes(w)) out.warnings.push(w); };
  const add = (line: number, f: () => Trade | "skip") => {
    try {
      const t = f();
      if (t === "skip") out.skipped++;
      else out.trades.push(t);
    } catch (e) {
      out.unparsed_rows.push({ line, reason: (e as Error).message });
    }
  };
  const bad = (reason: string): never => { throw new Error(reason); };
  const header = rows[0]?.map((h) => h.trim()) ?? [];

  if (rows.some((r) => r[0] === "Trades" && r[1] === "Header")) {
    out.broker = "ibkr";
    let cols: string[] = [];
    rows.forEach((r, i) => {
      if (r[0] !== "Trades") return;
      if (r[1] === "Header") { cols = r.map((c) => c.trim()); return; }
      if (r[1] !== "Data") { out.skipped++; return; }
      const g = (name: string) => r[cols.indexOf(name)] ?? "";
      add(i + 1, () => {
        if (!["Order", "Trade"].includes(g("DataDiscriminator"))) return "skip";
        const cat = g("Asset Category");
        if (cat !== "Stocks") bad(`Asset Category ${cat} is not supported (stocks and ETFs only)`);
        const date = isoPrefix(g("Date/Time")) ?? bad(`unreadable date "${g("Date/Time")}"`);
        const qty = num(g("Quantity")) ?? bad("no quantity");
        const price = num(g("T. Price")) ?? bad("no price");
        const currency = CUR.test(g("Currency")) ? g("Currency") : bad(`unreadable currency "${g("Currency")}"`);
        const fee = Math.abs(num(g("Comm/Fee")) ?? 0);
        if (qty === 0 || price <= 0) bad("zero quantity or price");
        return { date, side: qty > 0 ? "buy" : "sell", asset: g("Symbol").trim() || bad("no symbol"), quantity: Math.abs(qty), price, currency, ...(fee > 0 ? { fees: fee } : {}) };
      });
    });
  } else if (["Date", "Product", "ISIN", "Quantity", "Price"].every((h) => header.includes(h))) {
    out.broker = "degiro";
    const iPrice = header.indexOf("Price");
    const iFee = header.findIndex((h) => /fees/i.test(h));
    rows.slice(1).forEach((r, k) => {
      if (r.every((c) => !c.trim())) return;
      const g = (name: string) => r[header.indexOf(name)] ?? "";
      add(k + 2, () => {
        const qty = num(g("Quantity")) ?? bad("no quantity (not a trade row)");
        const date = isoFromDmy(g("Date")) ?? bad(`unreadable date "${g("Date")}"`);
        const price = num(r[iPrice]) ?? bad("no price");
        const currency = CUR.test((r[iPrice + 1] ?? "").trim()) ? r[iPrice + 1].trim() : bad("no price currency (column after Price)");
        const asset = g("ISIN").trim() || g("Product").trim() || bad("no ISIN or product");
        let fees: number | undefined;
        if (iFee >= 0) {
          const f = Math.abs(num(r[iFee]) ?? 0), fc = (r[iFee + 1] ?? "").trim();
          if (f > 0 && fc === currency) fees = f;
          else if (f > 0) warn(`Some fees are in ${fc} while the trade is in another currency; they were not added (add them in the trade currency if you want them deducted).`);
        }
        if (qty === 0 || price <= 0) bad("zero quantity or price");
        return { date, side: qty > 0 ? "buy" : "sell", asset, quantity: Math.abs(qty), price, currency, ...(fees ? { fees } : {}) };
      });
    });
  } else if (["Action", "Time", "No. of shares", "Price / share", "Currency (Price / share)"].every((h) => header.includes(h))) {
    out.broker = "trading212";
    rows.slice(1).forEach((r, k) => {
      if (r.every((c) => !c.trim())) return;
      const g = (name: string) => (r[header.indexOf(name)] ?? "").trim();
      add(k + 2, () => {
        const action = g("Action").toLowerCase();
        const side = /\bbuy\b/.test(action) ? "buy" : /\bsell\b/.test(action) ? "sell" : null;
        if (!side) return "skip";
        const date = isoPrefix(g("Time")) ?? bad(`unreadable date "${g("Time")}"`);
        const qty = num(g("No. of shares")) ?? bad("no quantity");
        const price = num(g("Price / share")) ?? bad("no price");
        const currency = CUR.test(g("Currency (Price / share)")) ? g("Currency (Price / share)") : bad("no price currency");
        if (qty <= 0 || price <= 0) bad("zero quantity or price");
        return { date, side, asset: g("ISIN") || g("Ticker") || bad("no ISIN or ticker"), quantity: qty, price, currency };
      });
    });
  } else {
    out.unparsed_rows.push({ line: 1, reason: "format not recognised: supported are Degiro Transactions, Interactive Brokers Activity Statement (Trades section) and Trading 212 history exports" });
  }
  out.needs_kind = [...new Set(out.trades.map((t) => t.asset))];
  return out;
}
