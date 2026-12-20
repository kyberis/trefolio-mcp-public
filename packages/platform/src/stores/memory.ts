import type { CallBody, CallEvent, ClientRecord, CreditsState, DayStats, HitEvent, PaymentEvent, Stores, TrafficAgent, TrafficDay } from "./types.ts";
import { newCreditsToken, PAID_OUTCOMES, TRAFFIC_UNIQUE_CAP } from "./types.ts";
import type { Settings } from "../settings.ts";

type Credit = { status: "pending" | "active"; paymentHash: string; amount: number; balance: number };

/** In-memory Stores for unit tests. Same contract as DynamoStores. */
export class MemoryStores implements Stores {
  preimages = new Set<string>();
  credits = new Map<string, Credit>();
  counters = new Map<string, number>();
  settings: Settings | null = null;
  clients = new Map<string, ClientRecord>();
  calls: CallEvent[] = [];
  payments: PaymentEvent[] = [];
  days = new Map<string, DayStats>();
  bodies = new Map<string, CallBody>();
  bodyTtl = new Map<string, number>();
  trafficDays = new Map<string, TrafficDay & { seen: Set<string> }>();
  agents = new Map<string, TrafficAgent>();

  async claimPreimage(h: string) {
    if (this.preimages.has(h)) return false;
    this.preimages.add(h);
    return true;
  }
  async createCredits(token: string, paymentHash: string, sats: number) {
    this.credits.set(token, { status: "pending", paymentHash, amount: sats, balance: 0 });
  }
  async activateCredits(token: string, isPaid: (h: string) => Promise<boolean>): Promise<CreditsState | null> {
    const c = this.credits.get(token);
    if (!c) return null;
    let activatedNow = false;
    if (c.status === "pending" && (await isPaid(c.paymentHash)) && c.status === "pending") {
      c.status = "active";
      c.balance = c.amount;
      activatedNow = true;
    }
    return { status: c.status, balance: c.balance, activatedNow, paymentHash: c.paymentHash };
  }
  async balance(token: string) {
    const c = this.credits.get(token);
    return c && c.status === "active" ? c.balance : c ? 0 : null;
  }
  async debit(token: string, sats: number) {
    const c = this.credits.get(token);
    if (!c || c.status !== "active" || c.balance < sats) return false;
    c.balance -= sats;
    return true;
  }
  async credit(token: string, sats: number) {
    const c = this.credits.get(token);
    if (c) c.balance += sats;
  }
  async newRefundToken(sats: number) {
    const t = newCreditsToken();
    this.credits.set(t, { status: "active", paymentHash: "", amount: sats, balance: sats });
    return t;
  }
  async incrCounter(key: string) {
    const n = (this.counters.get(key) ?? 0) + 1;
    this.counters.set(key, n);
    return n;
  }
  async recordCall(e: CallEvent) {
    this.calls.push(e);
    const paid = PAID_OUTCOMES.includes(e.outcome) ? 1 : 0;
    const prev = this.clients.get(e.client);
    this.clients.set(e.client, {
      id: e.client,
      label: prev?.label,
      blocked: prev?.blocked ?? false,
      firstSeen: prev?.firstSeen ?? e.at,
      lastSeen: e.at,
      calls: (prev?.calls ?? 0) + 1,
      paidCalls: (prev?.paidCalls ?? 0) + paid,
      sats: (prev?.sats ?? 0) + e.sats,
      lastUserAgent: e.userAgent,
      lastTool: e.tool,
    });
    const day = e.at.slice(0, 10);
    const d = this.days.get(day) ?? { day, calls: 0, paidCalls: 0, sats: 0, latencyMsSum: 0, outcomes: {}, byTool: {} };
    d.calls++; d.paidCalls += paid; d.sats += e.sats; d.latencyMsSum += e.latencyMs;
    d.outcomes[e.outcome] = (d.outcomes[e.outcome] ?? 0) + 1;
    const t = (d.byTool[e.tool] ??= { calls: 0, paidCalls: 0, sats: 0 });
    t.calls++; t.paidCalls += paid; t.sats += e.sats;
    this.days.set(day, d);
  }
  async recordPayment(e: PaymentEvent) { this.payments.push(e); }
  async recordCallBody(id: string, body: CallBody, ttlSec: number) { this.bodies.set(id, structuredClone(body)); this.bodyTtl.set(id, ttlSec); }
  async getCallBody(id: string) { return this.bodies.get(id) ?? null; }
  async getSettings() { return this.settings ? structuredClone(this.settings) : null; }
  async putSettings(s: Settings) { this.settings = structuredClone(s); }
  async listClients() { return [...this.clients.values()].sort((a, b) => b.lastSeen.localeCompare(a.lastSeen)); }
  async getClient(id: string) { return this.clients.get(id) ?? null; }
  async setClientMeta(id: string, meta: { label?: string; blocked?: boolean }) {
    const c = this.clients.get(id) ?? { id, blocked: false, firstSeen: "", lastSeen: "", calls: 0, paidCalls: 0, sats: 0, lastUserAgent: "", lastTool: "" };
    if (meta.label !== undefined) c.label = meta.label;
    if (meta.blocked !== undefined) c.blocked = meta.blocked;
    this.clients.set(id, c);
  }
  async listCalls(day: string, limit: number) {
    return this.calls.filter((c) => c.at.startsWith(day)).sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
  }
  async listClientCalls(client: string, limit: number) {
    return this.calls.filter((c) => c.client === client).sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
  }
  async listPayments(month: string, limit: number) {
    return this.payments.filter((p) => p.at.startsWith(month)).sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
  }
  async stats(from: string, to: string) {
    return [...this.days.values()].filter((d) => d.day >= from && d.day <= to).sort((a, b) => a.day.localeCompare(b.day));
  }

  async recordHit(e: HitEvent) {
    const day = e.at.slice(0, 10);
    const d = this.trafficDays.get(day) ?? { day, requests: 0, uniqueClients: 0, x402: 0, routes: {}, statuses: {}, seen: new Set<string>() };
    d.requests++;
    if (e.x402) d.x402++;
    d.routes[e.route] = (d.routes[e.route] ?? 0) + 1;
    const sc = `${Math.floor(e.status / 100)}xx`;
    d.statuses[sc] = (d.statuses[sc] ?? 0) + 1;
    if (d.seen.size < TRAFFIC_UNIQUE_CAP) d.seen.add(e.client);
    d.uniqueClients = d.seen.size;
    this.trafficDays.set(day, d);
    const ua = e.userAgent.slice(0, 200);
    const key = `${day}|${ua}`;
    const a = this.agents.get(key) ?? { userAgent: ua, requests: 0, firstSeen: e.at, lastSeen: e.at, routes: [] };
    a.requests++;
    if (e.at < a.firstSeen) a.firstSeen = e.at;
    if (e.at > a.lastSeen) a.lastSeen = e.at;
    if (!a.routes.includes(e.route)) a.routes.push(e.route);
    this.agents.set(key, a);
  }
  async traffic(from: string, to: string) {
    return [...this.trafficDays.values()].filter((d) => d.day >= from && d.day <= to).sort((a, b) => a.day.localeCompare(b.day))
      .map(({ seen: _seen, ...d }) => structuredClone(d));
  }
  async trafficAgents(day: string) {
    return [...this.agents.entries()].filter(([k]) => k.startsWith(`${day}|`)).map(([, a]) => structuredClone(a)).sort(byRequests);
  }
}

export const byRequests = (a: TrafficAgent, b: TrafficAgent) => b.requests - a.requests || (a.userAgent < b.userAgent ? -1 : 1);
