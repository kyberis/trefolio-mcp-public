import { usdcDecimal } from "./billing/x402.ts";
import { z } from "zod";
import type { DomainManifest } from "@trefolio/domain-sdk";
import type { Settings } from "@trefolio/platform";
import { describeWithPrice } from "./deps.ts";
import { CREDITS_BONUS, systemTools } from "./system-tools.ts";

const NAME = "com.trefolio/finance-tools";
const TITLE = "Trefolio finance tools for agents";
const SUMMARY = "Pay-per-call finance tools for AI agents, paid in sats over Lightning (L402). No signup, no API key.";
export const VERSION = "0.2.0";

export function enabledTools(domains: DomainManifest[], s: Settings) {
  return domains.flatMap((d) => d.tools.filter((t) => s.tools[t.name]?.enabled).map((t) => ({ domain: d, def: t, price: s.tools[t.name].priceSats, trial: s.tools[t.name].trialPerIpPerDay })));
}

export function pricingDoc(domains: DomainManifest[], s: Settings, base: string) {
  return {
    currency: "sat",
    payments_enabled: s.paymentsEnabled,
    payment_methods: {
      l402: "Call without credentials to receive an invoice + macaroon (HTTP 402 or MCP payment_required), pay it, retry with l402 = macaroon (preimage optional: macaroon:preimage also works) or Authorization: L402 <macaroon>[:<preimage>].",
      credits: `buy_credits (${s.credits.minSats}-${s.credits.maxSats} sats), then credits_token or Authorization: Bearer <token>.`,
      ...(s.x402PayTo ? { x402: "USDC on Base via x402 (v1 and v2, exact scheme): the 402 carries PAYMENT-REQUIRED (v2) and accepts (v1); retry with PAYMENT-SIGNATURE or X-PAYMENT (MCP: _meta[\"x402/payment\"]). Settled only if the tool succeeds." } : {}),
    },
    tools: enabledTools(domains, s).map(({ domain, def, price, trial }) => ({
      name: def.name, price_sats: s.paymentsEnabled ? price : 0,
      ...(s.x402PayTo && s.paymentsEnabled && price > 0 ? { price_usdc: usdcDecimal(price) } : {}),
      summary: describeWithPrice(def, price).split("\n")[0],
      mcp_endpoint: `${base}${domain.endpoint}`, rest_endpoint: `${base}/v1/${def.name}`, free_trial_per_day: trial,
    })),
    credits_bonus: CREDITS_BONUS,
    free_tools: Object.keys(systemTools),
  };
}

const errorSchema = { type: "object", properties: { error: { type: "string" }, message: { type: "string" }, hint: { type: "string" } }, required: ["error", "message"] };
const challengeSchema = {
  type: "object",
  properties: { error: { const: "payment_required" }, price_sats: { type: "integer" }, invoice: { type: "string" }, macaroon: { type: "string" }, expires_in: { type: "integer" }, how_to_pay: { type: "string" } },
};

export function openApiDoc(domains: DomainManifest[], s: Settings, base: string) {
  const paths: Record<string, unknown> = {};
  for (const { def, price } of enabledTools(domains, s)) {
    paths[`/v1/${def.name}`] = {
      post: {
        operationId: def.name,
        summary: describeWithPrice(def, price).split("\n")[0],
        description: describeWithPrice(def, price),
        "x-price-sats": price,
        security: [{ l402: [] }, { credits: [] }],
        requestBody: { required: true, content: { "application/json": { schema: z.toJSONSchema(def.input) } } },
        responses: {
          "200": { description: "Result with as_of, sources and disclaimer", content: { "application/json": { schema: { type: "object" } } } },
          "400": { description: "invalid_input or insufficient_lots (not charged)", content: { "application/json": { schema: errorSchema } } },
          "402": {
            description: "Payment required: pay the invoice and retry with Authorization: L402 <macaroon> (preimage optional)",
            headers: { "WWW-Authenticate": { schema: { type: "string" }, description: 'L402 macaroon="...", invoice="..."' } },
            content: { "application/json": { schema: challengeSchema } },
          },
          "403": { description: "client_blocked", content: { "application/json": { schema: errorSchema } } },
          "404": { description: "tool_disabled or not_covered (not charged)", content: { "application/json": { schema: errorSchema } } },
          "429": { description: "rate_limited", content: { "application/json": { schema: errorSchema } } },
          "503": { description: "payments_unavailable or upstream_unavailable (not charged)", content: { "application/json": { schema: errorSchema } } },
        },
      },
    };
  }
  for (const [name, t] of Object.entries(systemTools)) {
    paths[`/v1/${name}`] = {
      post: {
        operationId: name, summary: t.description.split("\n")[0], "x-price-sats": 0,
        requestBody: { content: { "application/json": { schema: z.toJSONSchema(t.input) } } },
        responses: { "200": { description: "OK" }, "400": { description: "invalid_input" } },
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: { title: TITLE, version: VERSION, description: SUMMARY },
    servers: [{ url: base }],
    components: {
      securitySchemes: {
        l402: { type: "http", scheme: "L402", description: "Authorization: L402 <macaroon>[:<preimage>] (the preimage is optional once the invoice is paid)" },
        credits: { type: "http", scheme: "bearer", description: "Prepaid credits token from buy_credits" },
      },
    },
    paths,
  };
}

export function serverJson(base: string) {
  return {
    $schema: "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json",
    name: NAME,
    title: TITLE,
    description: SUMMARY,
    version: VERSION,
    websiteUrl: base,
    repository: { url: "https://github.com/kyberis/trefolio-mcp-public", source: "github" },
    remotes: [{ type: "streamable-http", url: `${base}/mcp` }],
  };
}

export function wellKnown(domains: DomainManifest[], s: Settings, base: string) {
  const enabled = enabledTools(domains, s);
  const servers = [
    { id: "all", name: "All tools", url: `${base}/mcp`, tools: enabled.map((t) => t.def.name) },
    ...domains
      .filter((d) => enabled.some((t) => t.domain === d))
      .map((d) => ({ id: d.name, name: d.coverage, url: `${base}${d.endpoint}`, tools: enabled.filter((t) => t.domain === d).map((t) => t.def.name) })),
  ];
  return {
    name: NAME,
    description: SUMMARY,
    homepage: base,
    documentation: `${base}/llms.txt`,
    privacy: `${base}/privacy`,
    servers: servers.map((x) => ({ ...x, transport: "streamable-http", protocol: "modelcontextprotocol", version: "2025-06-18", authentication: { none: true }, capabilities: { tools: true, resources: false, prompts: false } })),
    payment: {
      l402: { header: "WWW-Authenticate", in_mcp: "payment_required error, then retry with the l402 argument", rest: `${base}/v1/<tool>` },
      credits: { tool: "buy_credits", header: "Authorization: Bearer <credits_token>" },
    },
    pricing: `${base}/pricing.json`,
    openapi: `${base}/openapi.json`,
  };
}

export function llmsTxt(domains: DomainManifest[], s: Settings, base: string) {
  const tools = enabledTools(domains, s);
  return [
    `# ${TITLE}`,
    "",
    `> ${SUMMARY}`,
    "",
    "## Tools",
    ...tools.map(({ def, price }) => `- ${def.name} (${s.paymentsEnabled ? `${price} sats` : "free"}): ${describeWithPrice(def, price).split("\n")[0]}`),
    "- get_pricing (free): current prices as JSON.",
    "- get_example (free): runs any paid tool on a fixed sample and returns the real output, so you can check it before paying.",
    "- parse_broker_csv (free): turns a Degiro, Interactive Brokers or Trading 212 CSV export into the trades array; unreadable rows are listed, never guessed.",
    "- validate_trades (free): checks your own input for a paid tool with the same engine (valid or the exact error), returns the price and your FIFO open positions. Paid calls also run this check before any invoice, so a bad input is never charged.",
    "- buy_credits (free): Lightning invoice + prepaid credits token.",
    "- get_balance (free): remaining credits.",
    "",
    "## Endpoints",
    `- MCP (Streamable HTTP, all tools): ${base}/mcp`,
    ...domains.filter((d) => tools.some((t) => t.domain === d)).map((d) => `- MCP (${d.name}): ${base}${d.endpoint}`),
    `- REST mirror: POST ${base}/v1/<tool> with a JSON body`,
    `- Prices: ${base}/pricing.json  OpenAPI: ${base}/openapi.json`,
    "",
    "## How to pay (no signup, no API key)",
    "1. Call a paid tool without credentials.",
    "2. REST returns HTTP 402 with WWW-Authenticate: L402 macaroon=\"...\", invoice=\"...\". MCP returns an error result {\"error\":\"payment_required\",\"invoice\":\"lnbc...\",\"macaroon\":\"...\"}.",
    "3. Pay the Lightning invoice with any wallet. No wallet? Show the invoice (or lightning_uri as a QR) to your user.",
    "4. Retry the same call with Authorization: L402 <macaroon> (REST or MCP) or the l402 argument (MCP). Adding :<preimage> is optional; without it the server checks the invoice was paid. The macaroon is bound to the tool and the exact arguments, expires in 10 minutes, and each payment works once.",
    "Prepaid alternative: buy_credits, pay the invoice, then send credits_token (MCP argument) or Authorization: Bearer <token>.",
    "If a call fails on our side after you paid, the response includes refund_credits_token with the same amount.",
    "",
    "## Rules",
    "- Information, not financial or tax advice. Tax results are orientative and versioned (rules_version).",
    "- Trades sent to tax tools are processed in memory and never stored.",
    `- Privacy: ${base}/privacy`,
    "",
  ].join("\n");
}

/** Public hash 402index.io asks for to prove we own mcp.trefolio.com (not a secret; the claim token is kept off the repo). */
export const INDEX402_VERIFY_HASH = "ee6a5d4e4cfe7a0eef9b434456c23b82ffe92218c0e401e9e63a05db01e7d516";

export const PRIVACY = [
  "Trefolio finance tools for agents - privacy notice",
  "",
  "- Tool arguments (including trades sent to tax tools) are processed in memory and never stored or logged.",
  "- We store: payment hashes, amounts, tool names, timestamps, a hashed client identifier (salted hash of IP or credits token), and the User-Agent string, to bill, prevent abuse and measure usage.",
  "- Raw IP addresses are not stored. Call records expire after 90 days; application logs after 7 days.",
  "- Prepaid credit balances do not expire and are not refundable in sats.",
  "- Payments are received on a self-custodied Lightning node; we never hold third-party funds.",
  "- Results are general information, not personalised financial or tax advice.",
  "",
].join("\n");
