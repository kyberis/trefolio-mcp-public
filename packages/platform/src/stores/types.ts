import { randomBytes } from "node:crypto";
import type { Settings } from "../settings.ts";

export type Outcome =
  | "paid" | "credits" | "trial" | "free" | "challenge" | "error"
  | "example" | "blocked" | "rate_limited" | "invalid" | "disabled" | "payments_unavailable" | "payment_invalid" | "not_covered";

export interface CallEvent {
  /** Only set when CAPTURE_BODIES is on (local dev); links to the captured body. */
  id?: string;
  at: string;
  tool: string;
  client: string;
  outcome: Outcome;
  sats: number;
  latencyMs: number;
  userAgent: string;
}

export interface PaymentEvent {
  at: string;
  paymentHash: string;
  tool: string;
  sats: number;
  /** USDC amount (x402 payments only). */
  usdc?: number;
  method: "l402" | "credits_purchase" | "x402";
  client: string;
}

export interface ClientRecord {
  id: string;
  label?: string;
  blocked: boolean;
  firstSeen: string;
  lastSeen: string;
  calls: number;
  paidCalls: number;
  sats: number;
  lastUserAgent: string;
  lastTool: string;
}

export interface DayStats {
  day: string;
  calls: number;
  paidCalls: number;
  sats: number;
  latencyMsSum: number;
  outcomes: Partial<Record<Outcome, number>>;
  byTool: Record<string, { calls: number; paidCalls: number; sats: number }>;
}

/** One HTTP request to the public MCP host. Only a fixed route label is kept, never inputs. */
export interface HitEvent {
  at: string;
  /** Fixed vocabulary: mcp:<json-rpc method>, rest:<tool>, doc:<file>, other. */
  route: string;
  status: number;
  /** Salted IP hash (same ids as calls). */
  client: string;
  userAgent: string;
  /** Request carried x402 payment headers or came from an x402 client (we do not accept x402 yet). */
  x402?: boolean;
}

export interface TrafficDay {
  day: string;
  requests: number;
  /** Distinct client ids that day; stops counting at TRAFFIC_UNIQUE_CAP. */
  uniqueClients: number;
  /** Requests that looked like x402 payers (demand we cannot serve yet). */
  x402: number;
  routes: Record<string, number>;
  statuses: Record<string, number>;
}

export interface TrafficAgent {
  userAgent: string;
  requests: number;
  firstSeen: string;
  lastSeen: string;
  routes: string[];
}

export const TRAFFIC_UNIQUE_CAP = 5000;

/** Captured request/response of one call. Local debugging only (never in prod). */
export interface CallBody { request: unknown; response: unknown }

export type CreditsState = { status: "pending" | "active"; balance: number; activatedNow: boolean; paymentHash: string };

export interface Stores {
  claimPreimage(paymentHash: string, ttlSec: number): Promise<boolean>;
  createCredits(token: string, paymentHash: string, sats: number): Promise<void>;
  /** Activates a pending token when `isPaid(paymentHash)` is true. Null if the token is unknown. */
  activateCredits(token: string, isPaid: (paymentHash: string) => Promise<boolean>): Promise<CreditsState | null>;
  balance(token: string): Promise<number | null>;
  debit(token: string, sats: number): Promise<boolean>;
  credit(token: string, sats: number): Promise<void>;
  newRefundToken(sats: number): Promise<string>;
  incrCounter(key: string, ttlSec: number): Promise<number>;
  recordCall(e: CallEvent): Promise<void>;
  recordPayment(e: PaymentEvent): Promise<void>;
  recordCallBody(id: string, body: CallBody, ttlSec: number): Promise<void>;
  getCallBody(id: string): Promise<CallBody | null>;
  getSettings(): Promise<Settings | null>;
  putSettings(s: Settings): Promise<void>;
  listClients(): Promise<ClientRecord[]>;
  getClient(id: string): Promise<ClientRecord | null>;
  setClientMeta(id: string, meta: { label?: string; blocked?: boolean }): Promise<void>;
  listCalls(day: string, limit: number): Promise<CallEvent[]>;
  listClientCalls(client: string, limit: number): Promise<CallEvent[]>;
  listPayments(month: string, limit: number): Promise<PaymentEvent[]>;
  stats(fromDay: string, toDay: string): Promise<DayStats[]>;
  recordHit(e: HitEvent): Promise<void>;
  traffic(fromDay: string, toDay: string): Promise<TrafficDay[]>;
  /** User agents seen that day, most requests first. */
  trafficAgents(day: string): Promise<TrafficAgent[]>;
}

export function newCreditsToken(): string {
  return `tfc_${randomBytes(32).toString("hex")}`;
}

export const PAID_OUTCOMES: Outcome[] = ["paid", "credits"];
