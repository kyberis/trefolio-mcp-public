import type { FetchLike, Invoice, LightningNode } from "./types.ts";

/** LND REST (used locally against regtest; same interface as phoenixd in prod). */
export class LndNode implements LightningNode {
  constructor(private o: { url: string; macaroonHex: string; fetch: FetchLike }) {}
  private headers() {
    return { "Grpc-Metadata-macaroon": this.o.macaroonHex, "Content-Type": "application/json" };
  }
  async createInvoice(amountSat: number, memo: string, expirySec: number): Promise<Invoice> {
    const res = await this.o.fetch(`${this.o.url}/v1/invoices`, {
      method: "POST", headers: this.headers(),
      body: JSON.stringify({ value: String(amountSat), memo, expiry: String(expirySec) }),
    });
    if (!res.ok) throw new Error(`lnd createInvoice HTTP ${res.status}`);
    const j = (await res.json()) as { r_hash: string; payment_request: string };
    return { paymentHash: Buffer.from(j.r_hash, "base64").toString("hex"), bolt11: j.payment_request };
  }
  async isPaid(paymentHash: string): Promise<boolean> {
    const res = await this.o.fetch(`${this.o.url}/v1/invoice/${paymentHash}`, { headers: this.headers() });
    if (res.status === 404) return false;
    if (!res.ok) throw new Error(`lnd lookupInvoice HTTP ${res.status}`);
    return ((await res.json()) as { state?: string }).state === "SETTLED";
  }
}
