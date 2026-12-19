import type { FetchLike, Invoice, LightningNode } from "./types.ts";

/**
 * phoenixd HTTP API (production, home machine behind Cloudflare Tunnel).
 * VERIFY against the phoenixd docs before enabling payments in prod:
 * POST /createinvoice (form: amountSat, description, expirySeconds) and GET /payments/incoming/{paymentHash}.
 */
export class PhoenixdNode implements LightningNode {
  constructor(private o: { url: string; password: string; fetch: FetchLike }) {}
  private auth() {
    return `Basic ${Buffer.from(`:${this.o.password}`).toString("base64")}`;
  }
  async createInvoice(amountSat: number, memo: string, expirySec: number): Promise<Invoice> {
    const body = new URLSearchParams({ amountSat: String(amountSat), description: memo, expirySeconds: String(expirySec) }).toString();
    const res = await this.o.fetch(`${this.o.url}/createinvoice`, {
      method: "POST", body,
      headers: { Authorization: this.auth(), "Content-Type": "application/x-www-form-urlencoded" },
    });
    if (!res.ok) throw new Error(`phoenixd createinvoice HTTP ${res.status}`);
    const j = (await res.json()) as { paymentHash: string; serialized: string };
    return { paymentHash: j.paymentHash, bolt11: j.serialized };
  }
  async isPaid(paymentHash: string): Promise<boolean> {
    const res = await this.o.fetch(`${this.o.url}/payments/incoming/${paymentHash}`, { headers: { Authorization: this.auth() } });
    if (res.status === 404) return false;
    if (!res.ok) throw new Error(`phoenixd payment lookup HTTP ${res.status}`);
    return ((await res.json()) as { isPaid?: boolean }).isPaid === true;
  }
}
