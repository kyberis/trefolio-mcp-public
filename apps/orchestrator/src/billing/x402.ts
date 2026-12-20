/**
 * x402: USDC payments on Base, verified and settled by an external facilitator (PayAI by default, no API key).
 * Spec: github.com/x402-foundation/x402 specs/x402-specification-v{1,2}.md, transports-v{1,2}/{http,mcp}.md.
 * The server builds the requirements; the client's copy is only compared, never forwarded.
 */

export const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
/** EIP-712 domain of USDC on Base, read on-chain (name(), version()). */
const USDC_DOMAIN = { name: "USD Coin", version: "2" };
const NETWORK_V2 = "eip155:8453";
const NETWORK_V1 = "base";
const MAX_TIMEOUT_S = 60;
export const DEFAULT_FACILITATOR_URL = "https://facilitator.payai.network";

/** 1 sat of list price = 100 atomic USDC (6 decimals): 500 sats → 0.05 USDC. */
export const usdcAtomic = (priceSats: number) => String(priceSats * 100);
export const usdcDecimal = (priceSats: number) => (priceSats / 10000).toFixed(priceSats % 100 === 0 ? 2 : 4);

export interface RequirementsV2 { scheme: "exact"; network: string; amount: string; asset: string; payTo: string; maxTimeoutSeconds: number; extra: { name: string; version: string } }
export interface RequirementsV1 { scheme: "exact"; network: string; maxAmountRequired: string; resource: string; description: string; mimeType: string; payTo: string; maxTimeoutSeconds: number; asset: string; extra: { name: string; version: string } }

export interface Offer { tool: string; priceSats: number; payTo: string; resourceUrl: string; description: string }

export function requirementsV2(o: Offer): RequirementsV2 {
  return { scheme: "exact", network: NETWORK_V2, amount: usdcAtomic(o.priceSats), asset: BASE_USDC, payTo: o.payTo, maxTimeoutSeconds: MAX_TIMEOUT_S, extra: { ...USDC_DOMAIN } };
}
export function requirementsV1(o: Offer): RequirementsV1 {
  return { scheme: "exact", network: NETWORK_V1, maxAmountRequired: usdcAtomic(o.priceSats), resource: o.resourceUrl, description: o.description, mimeType: "application/json", payTo: o.payTo, maxTimeoutSeconds: MAX_TIMEOUT_S, asset: BASE_USDC, extra: { ...USDC_DOMAIN } };
}
export function paymentRequiredV2(o: Offer, error = "Payment required") {
  return { x402Version: 2, error, resource: { url: o.resourceUrl, description: o.description, mimeType: "application/json", serviceName: "trefolio finance tools", tags: ["tax", "finance", "eu"] }, accepts: [requirementsV2(o)] };
}

export interface FacilitatorRequest { x402Version: 1 | 2; paymentPayload: unknown; paymentRequirements: RequirementsV1 | RequirementsV2 }
export interface VerifyResponse { isValid: boolean; invalidReason?: string; payer?: string }
export interface SettleResponse { success: boolean; errorReason?: string; transaction: string; network: string; payer?: string }
export interface Facilitator {
  verify(body: FacilitatorRequest): Promise<VerifyResponse>;
  settle(body: FacilitatorRequest): Promise<SettleResponse>;
}

export class HttpFacilitator implements Facilitator {
  constructor(private url = DEFAULT_FACILITATOR_URL, private fetchFn: typeof fetch = fetch) {}
  private async post<T>(path: string, body: FacilitatorRequest): Promise<T> {
    const r = await this.fetchFn(`${this.url}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const text = await r.text();
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error(`facilitator ${path} HTTP ${r.status}`);
    }
  }
  verify(body: FacilitatorRequest) { return this.post<VerifyResponse>("/verify", body); }
  settle(body: FacilitatorRequest) { return this.post<SettleResponse>("/settle", body); }
}

/** A payment as received: from PAYMENT-SIGNATURE (v2), X-PAYMENT (v1 or v2) or MCP _meta["x402/payment"]. */
export interface X402Payment { raw: unknown; via: "payment-signature" | "x-payment" | "mcp" }

type Authorization = { from: string; to: string; value: string; nonce: string };
export interface CheckedPayment { version: 1 | 2; request: FacilitatorRequest; authorization: Authorization; responseHeader: string }

export function decodeHeader(value: string): unknown {
  try {
    return JSON.parse(Buffer.from(value.trim(), "base64").toString("utf8"));
  } catch {
    return undefined;
  }
}

const same = (a: unknown, b: unknown) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);

/** Compares the client's payment with our own terms; returns the facilitator request, or the reason it cannot be accepted. */
export function checkPayment(p: X402Payment, o: Offer): CheckedPayment | { reason: string } {
  const raw = p.raw;
  if (!isObj(raw) || !isObj(raw.payload) || !isObj(raw.payload.authorization)) return { reason: "payment payload is malformed (expected base64 JSON PaymentPayload)" };
  const a = raw.payload.authorization as Authorization;
  if (typeof a.from !== "string" || typeof a.nonce !== "string" || typeof raw.payload.signature !== "string") return { reason: "payment authorization is incomplete" };
  if (raw.x402Version === 2) {
    const ours = requirementsV2(o);
    const acc = raw.accepted;
    if (!isObj(acc) || acc.scheme !== ours.scheme || acc.network !== ours.network || acc.amount !== ours.amount || !same(acc.asset, ours.asset) || !same(acc.payTo, ours.payTo)) {
      return { reason: `accepted terms do not match this tool's price (${ours.amount} atomic USDC on ${ours.network} to ${ours.payTo})` };
    }
    if (!same(a.to, ours.payTo) || a.value !== ours.amount) return { reason: "authorization recipient or amount does not match" };
    return { version: 2, request: { x402Version: 2, paymentPayload: raw, paymentRequirements: ours }, authorization: a, responseHeader: p.via === "x-payment" ? "X-PAYMENT-RESPONSE" : "PAYMENT-RESPONSE" };
  }
  if (raw.x402Version === 1) {
    const ours = requirementsV1(o);
    if (raw.scheme !== ours.scheme || raw.network !== ours.network) return { reason: `only exact USDC on ${ours.network} is accepted` };
    if (!same(a.to, ours.payTo) || a.value !== ours.maxAmountRequired) return { reason: "authorization recipient or amount does not match" };
    return { version: 1, request: { x402Version: 1, paymentPayload: raw, paymentRequirements: ours }, authorization: a, responseHeader: "X-PAYMENT-RESPONSE" };
  }
  return { reason: "unsupported x402Version (1 and 2 are accepted)" };
}

export const encodeHeader = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64");
