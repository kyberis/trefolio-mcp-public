import type { Cache } from "./cache.ts";

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

export class EcbError extends Error {
  constructor(public currency: string, public date: string, message: string, public kind: "no_rate" | "unavailable" = "no_rate") {
    super(message);
  }
}

export interface EcbClient {
  /** Units of `currency` per 1 EUR, from the last ECB reference day on or before `date`. */
  rate(currency: string, date: string): Promise<{ rate: number; rate_date: string }>;
}

export const ECB_SOURCE = { name: "ECB euro foreign exchange reference rates", url: "https://data.ecb.europa.eu/data/datasets/EXR" };
const BASE = "https://data-api.ecb.europa.eu/service/data/EXR";
const LOOKBACK_DAYS = 10;
const TTL_SEC = 30 * 24 * 3600;

function minusDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export function createEcbClient(opts: { fetch: Fetcher; cache: Cache }): EcbClient {
  return {
    async rate(currency, date) {
      const cur = currency.toUpperCase();
      if (cur === "EUR") return { rate: 1, rate_date: date };
      const key = `ecb:${cur}:${date}`;
      const hit = await opts.cache.get<{ rate: number; rate_date: string }>(key);
      if (hit) return hit;
      const url = `${BASE}/D.${cur}.EUR.SP00.A?format=csvdata&startPeriod=${minusDays(date, LOOKBACK_DAYS)}&endPeriod=${date}`;
      let res: Response;
      try {
        res = await opts.fetch(url);
      } catch (e) {
        throw new EcbError(cur, date, `ECB unreachable: ${(e as Error).message}`, "unavailable");
      }
      if (res.status === 404) throw new EcbError(cur, date, `No ECB reference rate for ${cur} on or before ${date}`);
      if (!res.ok) throw new EcbError(cur, date, `ECB returned HTTP ${res.status}`, "unavailable");
      const rows = (await res.text()).trim().split("\n").slice(1);
      let best: { rate: number; rate_date: string } | undefined;
      for (const row of rows) {
        const cols = row.split(",");
        const d = cols[6];
        const v = Number(cols[7]);
        if (d && d <= date && Number.isFinite(v) && v > 0 && (!best || d > best.rate_date)) best = { rate: v, rate_date: d };
      }
      if (!best) throw new EcbError(cur, date, `No ECB reference rate for ${cur} on or before ${date}`);
      await opts.cache.set(key, best, TTL_SEC);
      return best;
    },
  };
}
