import { describe, it, expect, vi } from "vitest";
import { makeApp, rest, rpc, capitalGainsArgs } from "./helpers.ts";
import type { Facilitator, FacilitatorRequest } from "../src/billing/x402.ts";

const PAY_TO = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C";
const PAYER = "0x857b06519E91e3A54538791bDbb0E22373e36b66";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64");
const unb64 = (s: string | null) => JSON.parse(Buffer.from(s ?? "", "base64").toString("utf8"));

function fakeFacilitator(opts: { verify?: Partial<{ isValid: boolean; invalidReason: string }>; settle?: Partial<{ success: boolean; errorReason: string; transaction: string }> } = {}) {
  const calls: { op: "verify" | "settle"; body: FacilitatorRequest }[] = [];
  const f: Facilitator = {
    async verify(body) { calls.push({ op: "verify", body }); return { isValid: true, payer: PAYER, ...opts.verify }; },
    async settle(body) { calls.push({ op: "settle", body }); return { success: true, transaction: "0xtx1", network: "eip155:8453", payer: PAYER, ...opts.settle }; },
  };
  return { f, calls };
}

let n = 0;
const auth = (req: { payTo: string; amount?: string; maxAmountRequired?: string }) => ({
  from: PAYER, to: req.payTo, value: req.amount ?? req.maxAmountRequired, validAfter: "0", validBefore: "9999999999",
  nonce: `0x${(++n).toString(16).padStart(64, "0")}`,
});
const v2Payment = (accepted: any) => ({ x402Version: 2, accepted, payload: { signature: "0xsig", authorization: auth(accepted) } });

async function challenge(app: ReturnType<typeof makeApp>["app"]) {
  const first = await rest(app, "pt_capital_gains", capitalGainsArgs);
  return { first, required: unb64(first.res.headers.get("payment-required")) };
}

describe("x402 (USDC on Base) challenge", () => {
  it("is not offered while no wallet is configured", async () => {
    const { app } = makeApp();
    const { res, body } = await rest(app, "pt_capital_gains", capitalGainsArgs);
    expect(res.status).toBe(402);
    expect(res.headers.get("payment-required")).toBeNull();
    expect(body.x402Version).toBeUndefined();
    expect(body.invoice).toBeTruthy();
  });

  it("offers v2 in PAYMENT-REQUIRED and v1 in the body, next to the Lightning invoice", async () => {
    const { app } = makeApp({ settings: { x402PayTo: PAY_TO } });
    const { first, required } = await challenge(app);
    expect(required).toMatchObject({
      x402Version: 2,
      resource: { url: "https://mcp.trefolio.localhost/v1/pt_capital_gains", mimeType: "application/json" },
      accepts: [{ scheme: "exact", network: "eip155:8453", amount: "50000", asset: USDC, payTo: PAY_TO, maxTimeoutSeconds: 60, extra: { name: "USD Coin", version: "2" } }],
    });
    expect(first.body).toMatchObject({
      x402Version: 1,
      accepts: [{ scheme: "exact", network: "base", maxAmountRequired: "50000", resource: "https://mcp.trefolio.localhost/v1/pt_capital_gains", asset: USDC, payTo: PAY_TO }],
      price_usdc: "0.05",
    });
    expect(first.body.invoice).toBeTruthy();
    expect(first.res.headers.get("www-authenticate")).toMatch(/^L402 /);
  });

  it("still offers USDC when the Lightning node is down", async () => {
    const { app, lightning } = makeApp({ settings: { x402PayTo: PAY_TO } });
    lightning.failing = true;
    const { res, body } = await rest(app, "pt_capital_gains", capitalGainsArgs);
    expect(res.status).toBe(402);
    expect(res.headers.get("payment-required")).toBeTruthy();
    expect(body.invoice).toBeUndefined();
    expect(body.lightning_unavailable).toBe(true);
  });
});

describe("x402 payment", () => {
  it("v2: verifies with the server's own requirements, runs, settles, records and emails", async () => {
    const { f, calls } = fakeFacilitator();
    const { app, stores, notices } = makeApp({ settings: { x402PayTo: PAY_TO }, facilitator: f });
    const { required } = await challenge(app);
    const { res, body } = await rest(app, "pt_capital_gains", capitalGainsArgs, { "payment-signature": b64(v2Payment(required.accepts[0])) });
    expect(res.status).toBe(200);
    expect(body.disposals).toHaveLength(1);
    expect(unb64(res.headers.get("payment-response"))).toMatchObject({ success: true, transaction: "0xtx1", network: "eip155:8453" });
    expect(calls.map((c) => c.op)).toEqual(["verify", "settle"]);
    expect(calls[0].body).toMatchObject({ x402Version: 2, paymentRequirements: required.accepts[0] });
    const [p] = await stores.listPayments("2026-12", 10);
    expect(p).toMatchObject({ tool: "pt_capital_gains", method: "x402", usdc: 0.05, sats: 0, paymentHash: "0xtx1" });
    expect(JSON.stringify(p)).not.toContain(PAYER);
    expect(notices).toEqual([{ at: "2026-12-19T10:00:00.000Z", tool: "pt_capital_gains", amount: 0.05, unit: "usdc", method: "x402" }]);
  });

  it("refuses a payment whose accepted terms differ from ours, without calling the facilitator", async () => {
    const { f, calls } = fakeFacilitator();
    const { app } = makeApp({ settings: { x402PayTo: PAY_TO }, facilitator: f });
    const { required } = await challenge(app);
    const mine = "0x1111111111111111111111111111111111111111";
    for (const accepted of [{ ...required.accepts[0], payTo: mine }, { ...required.accepts[0], amount: "1" }, { ...required.accepts[0], network: "eip155:84532" }]) {
      const r = await rest(app, "pt_capital_gains", capitalGainsArgs, { "payment-signature": b64(v2Payment(accepted)) });
      expect(r.res.status).toBe(402);
      expect(r.body.error).toBe("payment_invalid");
    }
    const sneaky = v2Payment(required.accepts[0]);
    sneaky.payload.authorization.to = mine;
    expect((await rest(app, "pt_capital_gains", capitalGainsArgs, { "payment-signature": b64(sneaky) })).res.status).toBe(402);
    expect((await rest(app, "pt_capital_gains", capitalGainsArgs, { "payment-signature": "%%%not-base64-json" })).body.error).toBe("payment_invalid");
    expect(calls).toEqual([]);
  });

  it("a signed authorization pays for one call only", async () => {
    const { f, calls } = fakeFacilitator();
    const { app } = makeApp({ settings: { x402PayTo: PAY_TO }, facilitator: f });
    const { required } = await challenge(app);
    const header = { "payment-signature": b64(v2Payment(required.accepts[0])) };
    expect((await rest(app, "pt_capital_gains", capitalGainsArgs, header)).res.status).toBe(200);
    const again = await rest(app, "pt_capital_gains", capitalGainsArgs, header);
    expect(again.res.status).toBe(402);
    expect(again.body.message).toMatch(/already used/);
    expect(calls.filter((c) => c.op === "settle")).toHaveLength(1);
  });

  it("an invalid payment never runs the tool", async () => {
    const { f, calls } = fakeFacilitator({ verify: { isValid: false, invalidReason: "insufficient_funds" } });
    const { app, stores } = makeApp({ settings: { x402PayTo: PAY_TO }, facilitator: f });
    const { required } = await challenge(app);
    const r = await rest(app, "pt_capital_gains", capitalGainsArgs, { "payment-signature": b64(v2Payment(required.accepts[0])) });
    expect(r.res.status).toBe(402);
    expect(r.body).toMatchObject({ error: "payment_invalid", message: expect.stringContaining("insufficient_funds") });
    expect(r.body.disposals).toBeUndefined();
    expect(calls.map((c) => c.op)).toEqual(["verify"]);
    expect(await stores.listPayments("2026-12", 10)).toEqual([]);
  });

  it("a failed settlement withholds the result and records nothing", async () => {
    const { f } = fakeFacilitator({ settle: { success: false, errorReason: "invalid_transaction_state", transaction: "" } });
    const { app, stores, notices } = makeApp({ settings: { x402PayTo: PAY_TO }, facilitator: f });
    const { required } = await challenge(app);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await rest(app, "pt_capital_gains", capitalGainsArgs, { "payment-signature": b64(v2Payment(required.accepts[0])) });
    err.mockRestore();
    expect(r.res.status).toBe(402);
    expect(r.body.error).toBe("payment_failed");
    expect(r.body.disposals).toBeUndefined();
    expect(unb64(r.res.headers.get("payment-response"))).toMatchObject({ success: false, errorReason: "invalid_transaction_state" });
    expect(await stores.listPayments("2026-12", 10)).toEqual([]);
    expect(notices).toEqual([]);
  });

  it("a tool error is never settled, so the caller is not charged", async () => {
    const { f, calls } = fakeFacilitator();
    const { app } = makeApp({ settings: { x402PayTo: PAY_TO }, facilitator: f });
    const bad = { tax_year: 2025, trades: [{ date: "2025-09-01", side: "sell", asset: "AAPL", quantity: 10, price: 150, currency: "EUR" }] };
    const first = await rest(app, "pt_capital_gains", bad);
    const required = unb64(first.res.headers.get("payment-required"));
    const r = await rest(app, "pt_capital_gains", bad, { "payment-signature": b64(v2Payment(required.accepts[0])) });
    expect(r.res.status).toBe(400);
    expect(r.body.refund_note).toMatch(/not charged/i);
    expect(calls.map((c) => c.op)).toEqual(["verify"]);
  });

  it("v1: X-PAYMENT with v1 requirements, answered in X-PAYMENT-RESPONSE", async () => {
    const { f, calls } = fakeFacilitator();
    const { app } = makeApp({ settings: { x402PayTo: PAY_TO }, facilitator: f });
    const { first } = await challenge(app);
    const req = first.body.accepts[0];
    const payment = { x402Version: 1, scheme: "exact", network: "base", payload: { signature: "0xsig", authorization: auth(req) } };
    const r = await rest(app, "pt_capital_gains", capitalGainsArgs, { "x-payment": b64(payment) });
    expect(r.res.status).toBe(200);
    expect(unb64(r.res.headers.get("x-payment-response"))).toMatchObject({ success: true });
    expect(calls[0].body).toMatchObject({ x402Version: 1, paymentPayload: payment, paymentRequirements: req });
  });
});

describe("x402 over MCP", () => {
  it("returns PaymentRequired as structuredContent and accepts _meta x402/payment", async () => {
    const { f } = fakeFacilitator();
    const { app } = makeApp({ settings: { x402PayTo: PAY_TO }, facilitator: f });
    const first = await rpc(app, "/mcp", "tools/call", { name: "pt_capital_gains", arguments: capitalGainsArgs });
    expect(first.isError).toBe(true);
    expect(first.structuredContent).toMatchObject({ x402Version: 2, resource: { url: "mcp://tool/pt_capital_gains" }, accepts: [{ network: "eip155:8453", amount: "50000" }] });
    expect(JSON.parse(first.content[0].text)).toMatchObject({ x402Version: 2, invoice: expect.any(String) });
    const paid = await rpc(app, "/mcp", "tools/call", { name: "pt_capital_gains", arguments: capitalGainsArgs, _meta: { "x402/payment": v2Payment(first.structuredContent.accepts[0]) } });
    expect(paid.isError).toBeFalsy();
    expect(JSON.parse(paid.content[0].text).disposals).toHaveLength(1);
    expect(paid._meta["x402/payment-response"]).toMatchObject({ success: true, transaction: "0xtx1" });
  });
});

describe("x402 in pricing", () => {
  it("pricing.json lists USDC prices and how to pay only when a wallet is set", async () => {
    const off = await (await makeApp().app.request("/pricing.json")).json() as any;
    expect(off.payment_methods.x402).toBeUndefined();
    expect(off.tools[0].price_usdc).toBeUndefined();
    const on = await (await makeApp({ settings: { x402PayTo: PAY_TO } }).app.request("/pricing.json")).json() as any;
    expect(on.payment_methods.x402).toMatch(/USDC on Base/);
    expect(on.tools.find((t: any) => t.name === "pt_capital_gains").price_usdc).toBe("0.05");
    expect(on.tools.find((t: any) => t.name === "nl_box3").price_usdc).toBe("0.03");
  });
});
