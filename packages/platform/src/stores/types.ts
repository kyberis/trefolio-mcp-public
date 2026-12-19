import { randomBytes } from "node:crypto";
import type { Settings } from "../settings.ts";

export type Outcome =
  | "paid" | "credits" | "trial" | "free" | "challenge" | "error"
  | "blocked" | "rate_limited" | "invalid" | "disabled" | "payments_unavailable" | "payment_invalid" | "not_covered";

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
  method: "l402" | "credits_purchase";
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
}

export function newCreditsToken(): string {
  return `tfc_${randomBytes(32).toString("hex")}`;
}

export const PAID_OUTCOMES: Outcome[] = ["paid", "credits"];
