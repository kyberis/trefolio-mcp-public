import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { FakeLightningNode, LndNode, PhoenixdNode } from "../src/index.ts";

describe("FakeLightningNode", () => {
  it("issues invoices whose preimage hashes to the payment hash once paid", async () => {
    const n = new FakeLightningNode();
    const inv = await n.createInvoice(500, "memo", 600);
    expect(inv.bolt11).toMatch(/^lnbcrt500/);
    expect(await n.isPaid(inv.paymentHash)).toBe(false);
    const pre = n.pay(inv.paymentHash);
    expect(createHash("sha256").update(Buffer.from(pre, "hex")).digest("hex")).toBe(inv.paymentHash);
    expect(await n.isPaid(inv.paymentHash)).toBe(true);
  });
});

describe("LndNode", () => {
  it("creates invoices over REST with the macaroon header and hex payment hash", async () => {
    const seen: { url: string; init?: RequestInit }[] = [];
    const fetch = async (url: string, init?: RequestInit) => {
      seen.push({ url, init });
      if (url.endsWith("/v1/invoices")) return Response.json({ r_hash: Buffer.from("ab".repeat(32), "hex").toString("base64"), payment_request: "lnbcrt5u1x" });
      return Response.json({ state: "SETTLED" });
    };
    const n = new LndNode({ url: "https://lnd:8080", macaroonHex: "deadbeef", fetch });
    const inv = await n.createInvoice(500, "m", 600);
    expect(inv).toEqual({ paymentHash: "ab".repeat(32), bolt11: "lnbcrt5u1x" });
    expect(JSON.parse(String(seen[0].init!.body))).toEqual({ value: "500", memo: "m", expiry: "600" });
    expect((seen[0].init!.headers as Record<string, string>)["Grpc-Metadata-macaroon"]).toBe("deadbeef");
    expect(await n.isPaid("ab".repeat(32))).toBe(true);
    expect(seen[1].url).toBe(`https://lnd:8080/v1/invoice/${"ab".repeat(32)}`);
  });
});

describe("PhoenixdNode", () => {
  it("creates invoices with basic auth and form body", async () => {
    const seen: { url: string; init?: RequestInit }[] = [];
    const fetch = async (url: string, init?: RequestInit) => {
      seen.push({ url, init });
      if (url.endsWith("/createinvoice")) return Response.json({ paymentHash: "cd".repeat(32), serialized: "lnbc1x" });
      return Response.json({ isPaid: true });
    };
    const n = new PhoenixdNode({ url: "https://phoenixd.example", password: "pw", fetch });
    expect(await n.createInvoice(300, "m", 600)).toEqual({ paymentHash: "cd".repeat(32), bolt11: "lnbc1x" });
    expect((seen[0].init!.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from(":pw").toString("base64")}`);
    expect(String(seen[0].init!.body)).toBe("amountSat=300&description=m&expirySeconds=600");
    expect(await n.isPaid("cd".repeat(32))).toBe(true);
  });
});
