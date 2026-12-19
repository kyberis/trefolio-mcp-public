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
  /** Loads all `dates` for one currency with a single range request (avoids one fetch per trade date). */
  prefetch(currency: string, dates: string[]): Promise<void>;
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

type Rate = { rate: number; rate_date: string };

export function createEcbClient(opts: { fetch: Fetcher; cache: Cache; timeoutMs?: number }): EcbClient {
  const timeoutMs = opts.timeoutMs ?? 5000;

  /** Fetches [from, to] and returns the published observations sorted by date. */
  async function series(cur: string, from: string, to: string): Promise<Rate[]> {
    const url = `${BASE}/D.${cur}.EUR.SP00.A?format=csvdata&startPeriod=${minusDays(from, LOOKBACK_DAYS)}&endPeriod=${to}`;
    let res: Response;
    try {
      res = await new Promise<Response>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`timeout after ${timeoutMs} ms`)), timeoutMs);
        opts.fetch(url).then((r) => { clearTimeout(t); resolve(r); }, (e) => { clearTimeout(t); reject(e); });
      });
    } catch (e) {
      throw new EcbError(cur, to, `ECB unreachable: ${(e as Error).message}`, "unavailable");
    }
    if (res.status === 404) return [];
    if (!res.ok) throw new EcbError(cur, to, `ECB returned HTTP ${res.status}`, "unavailable");
    const out: Rate[] = [];
    for (const row of (await res.text()).trim().split("\n").slice(1)) {
      const cols = row.split(",");
      const v = Number(cols[7]);
      if (cols[6] && Number.isFinite(v) && v > 0) out.push({ rate: v, rate_date: cols[6] });
    }
    return out.sort((a, b) => a.rate_date.localeCompare(b.rate_date));
  }
  const lastOnOrBefore = (obs: Rate[], date: string) => {
    let best: Rate | undefined;
    for (const o of obs) if (o.rate_date <= date) best = o;
    return best;
  };
  const noRate = (cur: string, date: string) => new EcbError(cur, date, `No ECB reference rate for ${cur} on or before ${date}`);

  return {
    async rate(currency, date) {
      const cur = currency.toUpperCase();
      if (cur === "EUR") return { rate: 1, rate_date: date };
      const key = `ecb:${cur}:${date}`;
      const hit = await opts.cache.get<Rate>(key);
      if (hit) return hit;
      const best = lastOnOrBefore(await series(cur, date, date), date);
      if (!best) throw noRate(cur, date);
      await opts.cache.set(key, best, TTL_SEC);
      return best;
    },
    async prefetch(currency, dates) {
      const cur = currency.toUpperCase();
      if (cur === "EUR" || dates.length === 0) return;
      const missing: string[] = [];
      for (const d of new Set(dates)) if (!(await opts.cache.get<Rate>(`ecb:${cur}:${d}`))) missing.push(d);
      if (!missing.length) return;
      missing.sort();
      const obs = await series(cur, missing[0], missing[missing.length - 1]);
      for (const d of missing) {
        const best = lastOnOrBefore(obs, d);
        if (best) await opts.cache.set(`ecb:${cur}:${d}`, best, TTL_SEC);
      }
    },
  };
}
