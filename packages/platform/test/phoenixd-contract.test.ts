import { describe, it, expect } from "vitest";
import { PhoenixdNode } from "../src/index.ts";

/**
 * Fake phoenixd that mirrors ACINQ/phoenixd@651a4bf Api.kt:
 * POST /createinvoice (form: amountSat, description<=128, expirySeconds) -> {amountSat, paymentHash, serialized}
 * GET /payments/incoming/{hash} -> IncomingPayment {isPaid,...} or 204 when unknown. Basic auth, username ignored.
 */
function fakePhoenixd(password: string, access?: { id: string; secret: string }) {
  const paid = new Set<string>();
  const invoices = new Set<string>();
  let n = 0;
  const fetch = async (url: string, init: RequestInit = {}) => {
    const h = new Headers(init.headers as HeadersInit);
    if (access && (h.get("cf-access-client-id") !== access.id || h.get("cf-access-client-secret") !== access.secret)) {
      return new Response("Forbidden", { status: 403 });
    }
    const auth = h.get("authorization") ?? "";
    const pw = Buffer.from(auth.replace(/^Basic /, ""), "base64").toString().split(":").slice(1).join(":");
    if (!auth.startsWith("Basic ") || pw !== password) return new Response("", { status: 401 });
    const u = new URL(url);
    if (init.method === "POST" && u.pathname === "/createinvoice") {
      if (!String(h.get("content-type")).startsWith("application/x-www-form-urlencoded")) return new Response("bad", { status: 400 });
      const f = new URLSearchParams(String(init.body));
      const description = f.get("description");
      if (description == null) return new Response("Must provide either a description or descriptionHash", { status: 400 });
      if (description.length > 128) return new Response("Request parameter description is too long (max 128 characters)", { status: 400 });
      const hash = (++n).toString(16).padStart(64, "0");
      invoices.add(hash);
      return Response.json({ amountSat: Number(f.get("amountSat")), paymentHash: hash, serialized: `lnbc${f.get("amountSat")}n1fake` });
    }
    const m = u.pathname.match(/^\/payments\/incoming\/([0-9a-f]{64})$/);
    if (!init.method || init.method === "GET") {
      if (!m) return new Response("Invalid parameter paymentHash", { status: 400 });
      if (!invoices.has(m[1])) return new Response(null, { status: 204 });
      return Response.json({ subType: "lightning", paymentHash: m[1], isPaid: paid.has(m[1]), isExpired: false, receivedSat: 0 });
    }
    return new Response("not found", { status: 404 });
  };
  return { fetch, pay: (hash: string) => paid.add(hash) };
}

describe("PhoenixdNode against the phoenixd API contract", () => {
  it("creates an invoice and sees it paid", async () => {
    const p = fakePhoenixd("limited");
    const n = new PhoenixdNode({ url: "https://ln.trefolio.com", password: "limited", fetch: p.fetch });
    const inv = await n.createInvoice(300, "trefolio pt_crypto_gains", 600);
    expect(inv.bolt11).toBe("lnbc300n1fake");
    expect(await n.isPaid(inv.paymentHash)).toBe(false);
    p.pay(inv.paymentHash);
    expect(await n.isPaid(inv.paymentHash)).toBe(true);
  });
  it("treats an unknown payment hash (HTTP 204) as not paid", async () => {
    const n = new PhoenixdNode({ url: "https://ln.trefolio.com", password: "limited", fetch: fakePhoenixd("limited").fetch });
    expect(await n.isPaid("ef".repeat(32))).toBe(false);
  });
  it("truncates memos to phoenixd's 128-character limit", async () => {
    const n = new PhoenixdNode({ url: "https://ln.trefolio.com", password: "limited", fetch: fakePhoenixd("limited").fetch });
    await expect(n.createInvoice(500, "x".repeat(300), 600)).resolves.toMatchObject({ bolt11: "lnbc500n1fake" });
  });
  it("sends the Cloudflare Access service token on every request", async () => {
    const access = { id: "cf-id.access", secret: "cf-secret" };
    const p = fakePhoenixd("limited", access);
    const n = new PhoenixdNode({ url: "https://ln.trefolio.com", password: "limited", fetch: p.fetch, cfAccess: { clientId: access.id, clientSecret: access.secret } });
    const inv = await n.createInvoice(300, "m", 600);
    expect(await n.isPaid(inv.paymentHash)).toBe(false);
  });
  it("fails loudly on a wrong password", async () => {
    const n = new PhoenixdNode({ url: "https://ln.trefolio.com", password: "nope", fetch: fakePhoenixd("limited").fetch });
    await expect(n.createInvoice(300, "m", 600)).rejects.toThrow(/401/);
  });
});
