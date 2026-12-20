import { describe, it, expect } from "vitest";
import { makeApp, rest, callTool, capitalGainsArgs } from "./helpers.ts";
import { clientIp } from "../src/ids.ts";
import { mintMacaroon, verifyMacaroon, canonicalArgsHash } from "../src/billing/macaroon.ts";
import { domains } from "../src/registry.ts";

const ROOT = "root-key-for-tests-0123456789abcdef";
function parseChallenge(res: Response) {
  const h = res.headers.get("www-authenticate")!;
  const m = /^L402 macaroon="([^"]+)", invoice="([^"]+)"$/.exec(h)!;
  return { macaroon: m[1], invoice: m[2] };
}
function hashOf(mac: string) { return verifyMacaroon(ROOT, mac)!.paymentHash; }

describe("macaroon", () => {
  const base = { paymentHash: "ab".repeat(32), tool: "t", argsHash: "x", expiresAt: 2000 };
  it("round-trips and rejects tampering", () => {
    const m = mintMacaroon(ROOT, base);
    expect(verifyMacaroon(ROOT, m)).toEqual(base);
    const decoded = JSON.parse(Buffer.from(m, "base64url").toString());
    decoded.c.tool = "other";
    expect(verifyMacaroon(ROOT, Buffer.from(JSON.stringify(decoded)).toString("base64url"))).toBeNull();
    expect(verifyMacaroon("other-root-key-0123456789abcdef0", m)).toBeNull();
    expect(verifyMacaroon(ROOT, "garbage")).toBeNull();
  });
  it("hashes arguments canonically", () => {
    expect(canonicalArgsHash({ b: 1, a: { d: 1, c: [2, { z: 1, y: 2 }] } })).toBe(canonicalArgsHash({ a: { c: [2, { y: 2, z: 1 }], d: 1 }, b: 1 }));
    expect(canonicalArgsHash({ a: 1 })).not.toBe(canonicalArgsHash({ a: 2 }));
  });
});

describe("L402 over REST", () => {
  it("402 → pay → 200; the same credential is rejected the second time", async () => {
    const { app, lightning, stores } = makeApp();
    const first = await rest(app, "pt_capital_gains", capitalGainsArgs);
    expect(first.res.status).toBe(402);
    expect(first.body).toMatchObject({ error: "payment_required", price_sats: 500, expires_in: 600 });
    const { macaroon, invoice } = parseChallenge(first.res);
    expect(first.body.invoice).toBe(invoice);
    const preimage = lightning.pay(hashOf(macaroon));
    const paid = await rest(app, "pt_capital_gains", capitalGainsArgs, { authorization: `L402 ${macaroon}:${preimage}` });
    expect(paid.res.status).toBe(200);
    expect(paid.body.totals.net_eur).toBe(500);
    const again = await rest(app, "pt_capital_gains", capitalGainsArgs, { authorization: `L402 ${macaroon}:${preimage}` });
    expect(again.res.status).toBe(402);
    expect(again.body.error).toBe("payment_invalid");
    expect(stores.payments).toHaveLength(1);
    expect(stores.payments[0]).toMatchObject({ method: "l402", sats: 500, tool: "pt_capital_gains" });
  });
  it("accepts the same arguments in another key order but rejects different arguments", async () => {
    const { app, lightning } = makeApp();
    const first = await rest(app, "pt_capital_gains", capitalGainsArgs);
    const { macaroon } = parseChallenge(first.res);
    const preimage = lightning.pay(hashOf(macaroon));
    const other = await rest(app, "pt_capital_gains", { ...capitalGainsArgs, tax_year: 2024 }, { authorization: `L402 ${macaroon}:${preimage}` });
    expect(other.body.error).toBe("payment_invalid");
    const reordered = { trades: capitalGainsArgs.trades.map((t) => Object.fromEntries(Object.entries(t).reverse())), tax_year: 2025 };
    const ok = await rest(app, "pt_capital_gains", reordered, { authorization: `L402 ${macaroon}:${preimage}` });
    expect(ok.res.status).toBe(200);
  });
  it("rejects a wrong preimage and an expired macaroon", async () => {
    let t = new Date("2026-12-19T10:00:00Z");
    const { app, lightning } = makeApp({ now: () => t });
    const first = await rest(app, "pt_capital_gains", capitalGainsArgs);
    const { macaroon } = parseChallenge(first.res);
    const preimage = lightning.pay(hashOf(macaroon));
    expect((await rest(app, "pt_capital_gains", capitalGainsArgs, { authorization: `L402 ${macaroon}:${"00".repeat(32)}` })).body.error).toBe("payment_invalid");
    t = new Date("2026-12-27T10:10:01Z");
    expect((await rest(app, "pt_capital_gains", capitalGainsArgs, { authorization: `L402 ${macaroon}:${preimage}` })).body).toMatchObject({ error: "payment_invalid", message: "macaroon expired more than 7 days ago" });
  });
  it("a server error after a valid payment returns the sats as credits and burns the preimage", async () => {
    const tool = domains[0].tools.find((t) => t.name === "pt_capital_gains")!;
    const handler = tool.handler;
    tool.handler = async () => { throw new Error("boom"); };
    try {
      const { app, lightning, stores } = makeApp();
      const c = await rest(app, "pt_capital_gains", capitalGainsArgs);
      const { macaroon } = parseChallenge(c.res);
      const preimage = lightning.pay(hashOf(macaroon));
      const r = await rest(app, "pt_capital_gains", capitalGainsArgs, { authorization: `L402 ${macaroon}:${preimage}` });
      expect(r.res.status).toBe(500);
      expect(r.body.error).toBe("internal_error");
      expect(await stores.balance(r.body.refund_credits_token)).toBe(500);
      const replay = await rest(app, "pt_capital_gains", capitalGainsArgs, { authorization: `L402 ${macaroon}:${preimage}` });
      expect(replay.body.error).toBe("payment_invalid");
    } finally {
      tool.handler = handler;
    }
  });
  it("a domain error after payment (insufficient_lots) is refunded as credits", async () => {
    const tool = domains[0].tools.find((t) => t.name === "pt_capital_gains")!;
    const handler = tool.handler;
    const { app, lightning, stores } = makeApp();
    const c = await rest(app, "pt_capital_gains", capitalGainsArgs);
    const { macaroon } = parseChallenge(c.res);
    // The pre-payment check passed; the engine only fails at paid time (e.g. an upstream change in between).
    tool.handler = async () => ({ ok: false, error: "insufficient_lots", message: "Sell of X on 2025-09-01 exceeds holdings" });
    try {
      const r = await rest(app, "pt_capital_gains", capitalGainsArgs, { authorization: `L402 ${macaroon}:${lightning.pay(hashOf(macaroon))}` });
      expect(r.res.status).toBe(400);
      expect(r.body.error).toBe("insufficient_lots");
      expect(await stores.balance(r.body.refund_credits_token)).toBe(500);
    } finally {
      tool.handler = handler;
    }
  });
  it("an input the engine rejects is refused before any invoice, free", async () => {
    const { app, stores } = makeApp();
    const args = { tax_year: 2025, trades: [{ date: "2025-09-01", side: "sell", asset: "X", quantity: 1, price: 1, currency: "EUR" }] };
    const r = await rest(app, "pt_capital_gains", args);
    expect(r.res.status).toBe(400);
    expect(r.body).toMatchObject({ error: "insufficient_lots", hint: expect.stringMatching(/not charged/) });
    expect(r.res.headers.get("www-authenticate")).toBeNull();
    const calls = await stores.listCalls("2026-12-19", 10);
    expect(calls[0]).toMatchObject({ outcome: "invalid", sats: 0 });
  });
  it("payments_unavailable when the node is down, free tools keep working", async () => {
    const { app, lightning } = makeApp();
    lightning.failing = true;
    const r = await rest(app, "pt_capital_gains", capitalGainsArgs);
    expect(r.res.status).toBe(503);
    expect(r.body.error).toBe("payments_unavailable");
    expect((await app.request("/pricing.json")).status).toBe(200);
  });
  it("payments disabled globally runs tools for free", async () => {
    const { app } = makeApp({ settings: { paymentsEnabled: false } });
    expect((await rest(app, "pt_capital_gains", capitalGainsArgs)).res.status).toBe(200);
  });
});

describe("L402 inside MCP", () => {
  it("payment_required, then the result with the l402 argument", async () => {
    const { app, lightning } = makeApp();
    const first = await callTool(app, "pt_crypto_gains", capitalGainsArgs);
    expect(first.isError).toBe(true);
    expect(first.json).toMatchObject({ error: "payment_required", price_sats: 300, });
    const pre = lightning.pay(hashOf(first.json.macaroon));
    const second = await callTool(app, "pt_crypto_gains", { ...capitalGainsArgs, l402: `${first.json.macaroon}:${pre}` });
    expect(second.isError).toBe(false);
    expect(second.json.rules_version).toBe("PT-2026.1");
  });
  it("accepts the Authorization: L402 header on the MCP transport", async () => {
    const { app, lightning } = makeApp();
    const first = await callTool(app, "pt_crypto_gains", capitalGainsArgs);
    const pre = lightning.pay(hashOf(first.json.macaroon));
    const second = await callTool(app, "pt_crypto_gains", capitalGainsArgs, "/mcp", { authorization: `L402 ${first.json.macaroon}:${pre}` });
    expect(second.isError).toBe(false);
  });
});

describe("prepaid credits", () => {
  it("buy → pay → balance → debit per call → insufficient_credits", async () => {
    const { app, lightning, stores } = makeApp();
    const buy = await callTool(app, "buy_credits", { amount_sats: 1000 });
    expect(buy.json.credits_token).toMatch(/^tfc_/);
    const hash = stores.credits.get(buy.json.credits_token)!.paymentHash;
    expect((await callTool(app, "get_balance", { credits_token: buy.json.credits_token })).json).toMatchObject({ status: "pending", balance_sats: 0 });
    lightning.pay(hash);
    expect((await callTool(app, "get_balance", { credits_token: buy.json.credits_token })).json).toMatchObject({ status: "active", balance_sats: 1000 });
    expect(stores.payments.find((p) => p.method === "credits_purchase")?.sats).toBe(1000);
    const a = await callTool(app, "pt_crypto_gains", { ...capitalGainsArgs, credits_token: buy.json.credits_token });
    expect(a.isError).toBe(false);
    const b = await rest(app, "pt_crypto_gains", capitalGainsArgs, { authorization: `Bearer ${buy.json.credits_token}` });
    expect(b.res.status).toBe(200);
    expect(await stores.balance(buy.json.credits_token)).toBe(400);
    const c = await rest(app, "pt_capital_gains", capitalGainsArgs, { authorization: `Bearer ${buy.json.credits_token}` });
    expect(c.res.status).toBe(402);
    expect(c.body).toMatchObject({ error: "insufficient_credits", balance_sats: 400, price_sats: 500 });
  });
  it("activates a paid token on first use without calling get_balance", async () => {
    const { app, lightning, stores } = makeApp();
    const buy = await callTool(app, "buy_credits", { amount_sats: 1000 });
    lightning.pay(stores.credits.get(buy.json.credits_token)!.paymentHash);
    expect((await rest(app, "pt_crypto_gains", capitalGainsArgs, { authorization: `Bearer ${buy.json.credits_token}` })).res.status).toBe(200);
  });
  it("enforces the configured credit range", async () => {
    const { app } = makeApp();
    const r = await callTool(app, "buy_credits", { amount_sats: 10 });
    expect(r.isError).toBe(true);
    expect(r.json.error).toBe("invalid_input");
  });
});

describe("client identity, trial, rate limit, blocking", () => {
  it("uses the last X-Forwarded-For hop (set by CloudFront), not a spoofed first hop", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "1.2.3.4, 9.9.9.9" }))).toBe("9.9.9.9");
    expect(clientIp(new Headers({ "x-forwarded-for": "9.9.9.9" }))).toBe("9.9.9.9");
    expect(clientIp(new Headers())).toBe("unknown");
  });
  it("spoofed first hops share the real client's trial quota", async () => {
    const { app } = makeApp({ settings: { tools: { pt_capital_gains: { enabled: true, priceSats: 500, trialPerIpPerDay: 2 } } } });
    const h = (spoof: string) => ({ "x-forwarded-for": `${spoof}, 9.9.9.9` });
    expect((await rest(app, "pt_capital_gains", capitalGainsArgs, h("1.1.1.1"))).body.trial_remaining_today).toBe(1);
    expect((await rest(app, "pt_capital_gains", capitalGainsArgs, h("2.2.2.2"))).body.trial_remaining_today).toBe(0);
    expect((await rest(app, "pt_capital_gains", capitalGainsArgs, h("3.3.3.3"))).res.status).toBe(402);
  });
  it("trial quota resets at 00:00 UTC", async () => {
    let t = new Date("2026-12-19T23:59:00Z");
    const { app } = makeApp({ now: () => t, settings: { tools: { pt_capital_gains: { enabled: true, priceSats: 500, trialPerIpPerDay: 1 } } } });
    expect((await rest(app, "pt_capital_gains", capitalGainsArgs)).res.status).toBe(200);
    expect((await rest(app, "pt_capital_gains", capitalGainsArgs)).res.status).toBe(402);
    t = new Date("2026-12-20T00:00:01Z");
    expect((await rest(app, "pt_capital_gains", capitalGainsArgs)).res.status).toBe(200);
  });
  it("rate limits per client per minute", async () => {
    const { app } = makeApp({ settings: { rateLimitPerMin: 3 } });
    for (let i = 0; i < 3; i++) expect((await app.request("/v1/get_pricing", { method: "POST", headers: { "x-forwarded-for": "7.7.7.7" }, body: "{}" })).status).toBe(200);
    const r = await rest(app, "get_pricing", {}, { "x-forwarded-for": "7.7.7.7" });
    expect(r.res.status).toBe(429);
    expect(r.body).toMatchObject({ error: "rate_limited" });
    expect(r.body.retry_after_s).toBeGreaterThan(0);
  });
  it("a blocked client gets 403 before any invoice is issued", async () => {
    const { app, stores, lightning } = makeApp();
    await rest(app, "get_pricing", {});
    const [client] = await stores.listClients();
    await stores.setClientMeta(client.id, { blocked: true });
    let invoices = 0;
    const orig = lightning.createInvoice.bind(lightning);
    lightning.createInvoice = async (...a) => { invoices++; return orig(...a); };
    const r = await rest(app, "pt_capital_gains", capitalGainsArgs);
    expect(r.res.status).toBe(403);
    expect(r.body.error).toBe("client_blocked");
    expect(invoices).toBe(0);
  });
  it("records every call with a hashed client id and no raw IP", async () => {
    const { app, stores } = makeApp();
    await rest(app, "pt_capital_gains", capitalGainsArgs, { "user-agent": "agent/1.0" });
    expect(stores.calls[0]).toMatchObject({ tool: "pt_capital_gains", outcome: "challenge", userAgent: "agent/1.0" });
    expect(stores.calls[0].client).toMatch(/^ip:[0-9a-f]{12}$/);
    expect(JSON.stringify(stores.calls)).not.toContain("10.0.0.1");
    expect(JSON.stringify(stores.calls)).not.toContain("AAPL");
  });
});


describe("payment alert log line", () => {
  const capture = () => {
    const lines: string[] = [];
    const orig = console.log;
    console.log = (...a: unknown[]) => { lines.push(a.map(String).join(" ")); };
    return { lines, restore: () => { console.log = orig; } };
  };
  const events = (lines: string[]) => lines.flatMap((l) => { try { const j = JSON.parse(l); return j.event === "payment" ? [j] : []; } catch { return []; } });

  it("logs one line per received payment with tool, sats and method only", async () => {
    const { app, lightning, stores } = makeApp();
    const cap = capture();
    try {
      const first = await rest(app, "pt_capital_gains", capitalGainsArgs);
      const { macaroon } = parseChallenge(first.res);
      const preimage = lightning.pay(hashOf(macaroon));
      await rest(app, "pt_capital_gains", capitalGainsArgs, { authorization: `L402 ${macaroon}:${preimage}` });
      const buy = await callTool(app, "buy_credits", { amount_sats: 1000 });
      lightning.pay(stores.credits.get(buy.json.credits_token)!.paymentHash);
      await callTool(app, "get_balance", { credits_token: buy.json.credits_token });
      await rest(app, "pt_crypto_gains", capitalGainsArgs, { authorization: `Bearer ${buy.json.credits_token}` });
    } finally { cap.restore(); }
    expect(events(cap.lines)).toEqual([
      { event: "payment", tool: "pt_capital_gains", sats: 500, usdc: 0, method: "l402" },
      { event: "payment", tool: "buy_credits", sats: 1000, usdc: 0, method: "credits_purchase" },
    ]);
    expect(cap.lines.join("\n")).not.toContain("AAPL");
  });
});

describe("pay without a preimage (phone wallets)", () => {
  it("accepts the macaroon alone once the node reports the invoice paid, exactly once", async () => {
    const { app, lightning } = makeApp();
    const first = await rest(app, "pt_capital_gains", capitalGainsArgs);
    const { macaroon } = parseChallenge(first.res);
    const early = await rest(app, "pt_capital_gains", capitalGainsArgs, { authorization: `L402 ${macaroon}` });
    expect(early.body).toMatchObject({ error: "payment_invalid", message: "invoice is not paid yet" });
    lightning.pay(hashOf(macaroon));
    const ok = await rest(app, "pt_capital_gains", capitalGainsArgs, { authorization: `L402 ${macaroon}` });
    expect(ok.res.status).toBe(200);
    const again = await rest(app, "pt_capital_gains", capitalGainsArgs, { authorization: `L402 ${macaroon}:` });
    expect(again.body.error).toBe("payment_invalid");
  });
  it("over MCP the l402 argument can be just the macaroon", async () => {
    const { app, lightning } = makeApp();
    const c = await callTool(app, "pt_crypto_gains", capitalGainsArgs);
    lightning.pay(hashOf(c.json.macaroon));
    const r = await callTool(app, "pt_crypto_gains", { ...capitalGainsArgs, l402: c.json.macaroon });
    expect(r.isError).toBe(false);
  });
  it("the invoice response tells a person how to pay from any wallet", async () => {
    const { app } = makeApp();
    const c = await callTool(app, "pt_crypto_gains", capitalGainsArgs);
    expect(c.isError).toBe(true);
    expect(c.json.lightning_uri).toBe(`lightning:${c.json.invoice}`);
    expect(c.json.how_to_pay).toMatch(/show (this|the) invoice to your user/i);
    expect(c.json.how_to_pay).toMatch(/l402 = macaroon/);
    expect(c.json.how_to_pay).toMatch(/preimage is optional/i);
  });
});

describe("payment email (SNS) per payment", () => {
  it("notifies every received payment with tool, amount and method only", async () => {
    const { app, lightning, stores, notices } = makeApp();
    const first = await rest(app, "pt_capital_gains", capitalGainsArgs);
    const { macaroon } = parseChallenge(first.res);
    lightning.pay(hashOf(macaroon));
    await rest(app, "pt_capital_gains", capitalGainsArgs, { authorization: `L402 ${macaroon}` });
    const buy = await callTool(app, "buy_credits", { amount_sats: 1000 });
    lightning.pay(stores.credits.get(buy.json.credits_token)!.paymentHash);
    await callTool(app, "get_balance", { credits_token: buy.json.credits_token });
    await rest(app, "pt_crypto_gains", capitalGainsArgs, { authorization: `Bearer ${buy.json.credits_token}` });
    expect(notices).toEqual([
      { at: "2026-12-19T10:00:00.000Z", tool: "pt_capital_gains", amount: 500, unit: "sats", method: "l402" },
      { at: "2026-12-19T10:00:00.000Z", tool: "buy_credits", amount: 1000, unit: "sats", method: "credits_purchase" },
    ]);
  });
  it("a failing notifier never breaks the paid call", async () => {
    const m = makeApp();
    const first = await rest(m.app, "pt_capital_gains", capitalGainsArgs);
    const { macaroon } = parseChallenge(first.res);
    m.lightning.pay(hashOf(macaroon));
    m.notices.push = () => { throw new Error("sns down"); };
    const r = await rest(m.app, "pt_capital_gains", capitalGainsArgs, { authorization: `L402 ${macaroon}` });
    expect(r.res.status).toBe(200);
  });
});
