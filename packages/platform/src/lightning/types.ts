export interface Invoice { paymentHash: string; bolt11: string }

/** Non-custodial node that receives payments. Sats always land on the operator's node. */
export interface LightningNode {
  createInvoice(amountSat: number, memo: string, expirySec: number): Promise<Invoice>;
  isPaid(paymentHash: string): Promise<boolean>;
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
