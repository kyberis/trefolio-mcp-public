import { createHash, randomBytes } from "node:crypto";
import type { Invoice, LightningNode } from "./types.ts";

/** Test double: `pay()` plays the agent's wallet and returns the preimage. */
export class FakeLightningNode implements LightningNode {
  private invoices = new Map<string, { preimage: string; paid: boolean }>();
  failing = false;
  async createInvoice(amountSat: number, _memo?: string, _expirySec?: number): Promise<Invoice> {
    if (this.failing) throw new Error("node down");
    const preimage = randomBytes(32).toString("hex");
    const paymentHash = createHash("sha256").update(Buffer.from(preimage, "hex")).digest("hex");
    this.invoices.set(paymentHash, { preimage, paid: false });
    return { paymentHash, bolt11: `lnbcrt${amountSat}fake${paymentHash.slice(0, 16)}` };
  }
  async isPaid(paymentHash: string) {
    return this.invoices.get(paymentHash)?.paid ?? false;
  }
  pay(paymentHash: string): string {
    const inv = this.invoices.get(paymentHash);
    if (!inv) throw new Error("unknown invoice");
    inv.paid = true;
    return inv.preimage;
  }
}
