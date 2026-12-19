// End-to-end against the Docker stack: a test agent discovers the server, pays real regtest
// Lightning invoices from its own LND node, and the operator changes settings in the backend.
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent, fetch } from "undici";

const MCP = process.env.MCP_URL ?? "https://mcp.trefolio.localhost";
const BACKEND = process.env.BACKEND_URL ?? "https://backend.trefolio.localhost";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "admin";

const dc = (...a) => execFileSync("docker", ["compose", "-f", "docker/compose.yml", ...a], { encoding: "utf8" }).trim();
const dir = mkdtempSync(join(tmpdir(), "tmcp-e2e-"));
dc("cp", "caddy:/data/caddy/pki/authorities/local/root.crt", join(dir, "root.crt"));
const dispatcher = new Agent({
  connect: {
    ca: readFileSync(join(dir, "root.crt")),
    lookup: (_h, opts, cb) => (opts?.all ? cb(null, [{ address: "127.0.0.1", family: 4 }]) : cb(null, "127.0.0.1", 4)),
  },
});
const http = (url, init = {}) => fetch(url, { ...init, dispatcher, redirect: "manual" });

let step = 0;
const ok = (msg) => console.log(`  ✓ ${++step}. ${msg}`);
const fail = (msg, extra) => { console.error(`  ✗ ${++step}. ${msg}`, extra ?? ""); process.exit(1); };
const expect = (cond, msg, extra) => (cond ? ok(msg) : fail(msg, extra));

const payInvoice = (bolt11) => {
  const out = execFileSync("docker", ["compose", "-f", "docker/compose.yml", "exec", "-T", "lnd-agent", "lncli", "--network=regtest", "--lnddir=/home/lnd/.lnd", "payinvoice", "--force", "--json", bolt11], { encoding: "utf8" });
  const m = /"payment_preimage":\s*"([0-9a-f]{64})"/.exec(out);
  if (!m) throw new Error(`payment failed: ${out.slice(0, 400)}`);
  return m[1];
};

let rpcId = 0;
async function mcp(method, params = {}, headers = {}) {
  const r = await http(`${MCP}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18", "user-agent": "trefolio-e2e-agent/1.0", ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  return (await r.json()).result;
}
async function callTool(name, args, headers) {
  const r = await mcp("tools/call", { name, arguments: args }, headers);
  return { isError: r.isError === true, json: JSON.parse(r.content[0].text) };
}
async function rest(tool, body, headers = {}) {
  const r = await http(`${MCP}/v1/${tool}`, { method: "POST", headers: { "content-type": "application/json", "user-agent": "trefolio-e2e-agent/1.0", ...headers }, body: JSON.stringify(body) });
  return { status: r.status, headers: r.headers, body: await r.json() };
}

const gains = {
  tax_year: 2025,
  trades: [
    { date: "2025-01-10", side: "buy", asset: "MSFT", quantity: 10, price: 400, currency: "USD" },
    { date: "2025-06-07", side: "sell", asset: "MSFT", quantity: 10, price: 450, currency: "USD" },
  ],
};
const crypto = {
  tax_year: 2025,
  trades: [
    { date: "2024-06-01", side: "buy", asset: "BTC", quantity: 1, price: 60000, currency: "EUR" },
    { date: "2025-05-31", side: "sell", asset: "BTC", quantity: 1, price: 90000, currency: "EUR" },
  ],
};

console.log(`e2e against ${MCP} and ${BACKEND}`);

// Discovery
const wk = await (await http(`${MCP}/.well-known/mcp.json`)).json();
expect(wk.servers?.[0]?.url === `${MCP}/mcp`, "discovers the MCP endpoint from /.well-known/mcp.json");
const init = await mcp("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "1" } });
expect(init.serverInfo?.name === "trefolio-finance-tools", "MCP initialize over Streamable HTTP");
const tools = (await mcp("tools/list")).tools.map((t) => t.name);
expect(tools.includes("pt_capital_gains") && tools.includes("pt_crypto_gains"), `tools/list → ${tools.join(", ")}`);
const llms = await (await http(`${MCP}/llms.txt`)).text();
expect(llms.includes("How to pay"), "llms.txt explains how to pay");

// L402 inside MCP with a real regtest payment
const t0 = Date.now();
const challenge = await callTool("pt_capital_gains", gains);
expect(challenge.isError && challenge.json.error === "payment_required" && challenge.json.invoice.startsWith("lnbcrt"), `payment_required with a real regtest invoice (${challenge.json.price_sats} sats)`);
const preimage = payInvoice(challenge.json.invoice);
ok(`test agent paid the invoice from its own LND (preimage ${preimage.slice(0, 12)}…)`);
const paid = await callTool("pt_capital_gains", { ...gains, l402: `${challenge.json.macaroon}:${preimage}` });
expect(!paid.isError && paid.json.totals?.net_eur === 61.58, `paid call returns the result (net ${paid.json.totals?.net_eur} EUR, ${Date.now() - t0} ms end-to-end)`, paid.json);
const replay = await callTool("pt_capital_gains", { ...gains, l402: `${challenge.json.macaroon}:${preimage}` });
expect(replay.isError && replay.json.error === "payment_invalid", "reused preimage is rejected");

// Standard L402 over REST
const r402 = await rest("pt_crypto_gains", crypto);
const www = r402.headers.get("www-authenticate") ?? "";
expect(r402.status === 402 && /^L402 macaroon="[^"]+", invoice="lnbcrt/.test(www), "REST mirror answers HTTP 402 with WWW-Authenticate: L402");
const m = /macaroon="([^"]+)", invoice="([^"]+)"/.exec(www);
const pre2 = payInvoice(m[2]);
const r200 = await rest("pt_crypto_gains", crypto, { authorization: `L402 ${m[1]}:${pre2}` });
expect(r200.status === 200 && r200.body.totals?.taxable_gain_eur === 30000, `paid REST call returns the result (taxable ${r200.body.totals?.taxable_gain_eur} EUR)`, r200.body);

// Prepaid credits
const buy = await callTool("buy_credits", { amount_sats: 1000 });
expect(!buy.isError && buy.json.credits_token?.startsWith("tfc_"), "buy_credits returns an invoice and a credits token");
payInvoice(buy.json.invoice);
const bal = await callTool("get_balance", { credits_token: buy.json.credits_token });
expect(bal.json.status === "active" && bal.json.balance_sats === 1000, "get_balance activates the paid token (1000 sats)");
const withCredits = await callTool("pt_crypto_gains", { ...crypto, credits_token: buy.json.credits_token });
expect(!withCredits.isError && withCredits.json.credits_remaining === 700, `call paid with credits (remaining ${withCredits.json.credits_remaining})`);

// Operator backend
const login = await http(`${BACKEND}/login`, { method: "POST", headers: { origin: BACKEND, "content-type": "application/x-www-form-urlencoded" }, body: `password=${encodeURIComponent(ADMIN_PASSWORD)}` });
const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
expect(login.status === 302 && cookie.startsWith("tb_session="), "operator logs into the backend");
const settingsHtml = await (await http(`${BACKEND}/settings`, { headers: { cookie } })).text();
const field = (name) => new RegExp(`name="${name.replace(".", "\\.")}" min="\\d+" value="(\\d+)"`).exec(settingsHtml)?.[1];
const original = { rate: /name="rateLimitPerMin" min="1" value="(\d+)"/.exec(settingsHtml)[1], exp: /name="invoiceExpirySec" min="60" max="3600" value="(\d+)"/.exec(settingsHtml)[1], cmin: /name="creditsMin" min="1" value="(\d+)"/.exec(settingsHtml)[1], cmax: /name="creditsMax" min="1" value="(\d+)"/.exec(settingsHtml)[1] };
const form = (cryptoPrice) => new URLSearchParams({
  paymentsEnabled: "on", rateLimitPerMin: original.rate, invoiceExpirySec: original.exp, creditsMin: original.cmin, creditsMax: original.cmax,
  "enabled.pt_capital_gains": "on", "price.pt_capital_gains": field("price.pt_capital_gains"), "trial.pt_capital_gains": field("trial.pt_capital_gains"),
  "enabled.pt_crypto_gains": "on", "price.pt_crypto_gains": String(cryptoPrice), "trial.pt_crypto_gains": field("trial.pt_crypto_gains"),
}).toString();
const originalCryptoPrice = field("price.pt_crypto_gains");
const save = await http(`${BACKEND}/settings`, { method: "POST", headers: { cookie, origin: BACKEND, "content-type": "application/x-www-form-urlencoded" }, body: form(123) });
expect(save.status === 302, "operator changes pt_crypto_gains price to 123 sats");
let seen;
for (let i = 0; i < 25; i++) {
  const p = await (await http(`${MCP}/pricing.json`)).json();
  seen = p.tools.find((t) => t.name === "pt_crypto_gains")?.price_sats;
  if (seen === 123) break;
  await new Promise((r) => setTimeout(r, 1000));
}
expect(seen === 123, "the MCP publishes the new price within 20 s");
const clients = await (await http(`${BACKEND}/clients`, { headers: { cookie } })).text();
expect(clients.includes("trefolio-e2e-agent/1.0"), "the backend shows the agent in /clients with its User-Agent");
const payments = await (await http(`${BACKEND}/payments.csv?month=${new Date().toISOString().slice(0, 7)}`, { headers: { cookie } })).text();
expect(payments.includes("pt_capital_gains") && payments.includes("credits_purchase"), "payments CSV lists the L402 and credits payments");
await http(`${BACKEND}/settings`, { method: "POST", headers: { cookie, origin: BACKEND, "content-type": "application/x-www-form-urlencoded" }, body: form(originalCryptoPrice) });
ok(`restored pt_crypto_gains price to ${originalCryptoPrice}`);

console.log(`\nall ${step} e2e checks passed`);
