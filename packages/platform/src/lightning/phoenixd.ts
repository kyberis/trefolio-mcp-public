import type { FetchLike, Invoice, LightningNode } from "./types.ts";

/** phoenixd caps invoice descriptions at 128 characters (Api.kt). */
const MAX_DESCRIPTION = 128;

/**
 * phoenixd HTTP API (production, home machine behind Cloudflare Tunnel).
 * Verified against ACINQ/phoenixd@651a4bf Api.kt:
 * - POST /createinvoice, form-urlencoded amountSat, description (<=128), expirySeconds -> {amountSat, paymentHash, serialized}
 * - GET /payments/incoming/{paymentHash} -> {isPaid, ...}, or 204 when the hash is unknown
 * - Basic auth, username ignored. Use the limited-access password (cannot spend).
 * The tunnel is protected by a Cloudflare Access service token (CF-Access-Client-Id/Secret).
 */
export class PhoenixdNode implements LightningNode {
  constructor(private o: { url: string; password: string; fetch: FetchLike; cfAccess?: { clientId: string; clientSecret: string } }) {}
  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      Authorization: `Basic ${Buffer.from(`:${this.o.password}`).toString("base64")}`,
      ...(this.o.cfAccess ? { "CF-Access-Client-Id": this.o.cfAccess.clientId, "CF-Access-Client-Secret": this.o.cfAccess.clientSecret } : {}),
      ...extra,
    };
  }
  async createInvoice(amountSat: number, memo: string, expirySec: number): Promise<Invoice> {
    const body = new URLSearchParams({ amountSat: String(amountSat), description: memo.slice(0, MAX_DESCRIPTION), expirySeconds: String(expirySec) }).toString();
    const res = await this.o.fetch(`${this.o.url}/createinvoice`, {
      method: "POST", body,
      headers: this.headers({ "Content-Type": "application/x-www-form-urlencoded" }),
    });
    if (!res.ok) throw new Error(`phoenixd createinvoice HTTP ${res.status}`);
    const j = (await res.json()) as { paymentHash: string; serialized: string };
    return { paymentHash: j.paymentHash, bolt11: j.serialized };
  }
  async isPaid(paymentHash: string): Promise<boolean> {
    const res = await this.o.fetch(`${this.o.url}/payments/incoming/${paymentHash}`, { headers: this.headers() });
    if (res.status === 204 || res.status === 404) return false;
    if (!res.ok) throw new Error(`phoenixd payment lookup HTTP ${res.status}`);
    return ((await res.json()) as { isPaid?: boolean }).isPaid === true;
  }
}
