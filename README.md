# Trefolio finance tools for agents

Pay-per-call MCP server for AI agents, paid in **sats over Lightning (L402)** or prepaid credits. No signup, no API key.

- MCP (Streamable HTTP): `https://mcp.trefolio.com/mcp` (all tools) · `https://mcp.trefolio.com/mcp/tax-pt`
- REST mirror: `POST https://mcp.trefolio.com/v1/<tool>`
- Machine-readable: [`/.well-known/mcp.json`](https://mcp.trefolio.com/.well-known/mcp.json) · [`/llms.txt`](https://mcp.trefolio.com/llms.txt) · [`/pricing.json`](https://mcp.trefolio.com/pricing.json) · [`/openapi.json`](https://mcp.trefolio.com/openapi.json) · [`/server.json`](https://mcp.trefolio.com/server.json)

## Tools

| Tool | Price | What it does |
| --- | --- | --- |
| `pt_capital_gains` | 500 sats | Portuguese capital gains on stocks/ETFs: FIFO, ECB rates per leg, totals for IRS annexes G and J |
| `pt_crypto_gains` | 300 sats | Portuguese crypto gains: 365+ day holdings excluded, shorter holdings taxed at 28% |
| `get_pricing` · `buy_credits` · `get_balance` | free | Prices, prepaid credits |

Prices are live in `/pricing.json`. Every result carries `as_of`, `sources`, `rules_version` and a disclaimer: *information, not financial or tax advice*. Trades are processed in memory and never stored.

## Paying

**L402 over REST**

```bash
curl -i -X POST https://mcp.trefolio.com/v1/pt_crypto_gains -H 'content-type: application/json' -d @trades.json
# HTTP/1.1 402  WWW-Authenticate: L402 macaroon="…", invoice="lnbc…"
# pay the invoice with any Lightning wallet (the preimage is optional), then:
curl -X POST https://mcp.trefolio.com/v1/pt_crypto_gains -H "Authorization: L402 $MACAROON:$PREIMAGE" -H 'content-type: application/json' -d @trades.json
```

L402 clients such as `lnget` do the 402 → pay → retry loop for you.

**L402 inside MCP**: the first `tools/call` returns an error result `{"error":"payment_required","invoice":"lnbc…","macaroon":"…","how_to_pay":"…"}`; pay and call again with the `l402` argument set to the macaroon (`macaroon:preimage` also works; phone wallets that hide the preimage are fine).

**Prepaid credits**: `buy_credits {amount_sats}` → pay the invoice → pass `credits_token` (MCP argument) or `Authorization: Bearer <token>`.

The macaroon is bound to the tool and the exact arguments, expires in 10 minutes, and each payment works once. If a paid call fails, the response includes `refund_credits_token` with the same amount.

## Development

See [`docs/local-dev.md`](docs/local-dev.md) (Docker environment that simulates prod, with Lightning regtest) and [`AGENTS.md`](AGENTS.md).

```bash
npm install && npm test        # unit + contract tests
npm run docker:up && npm run e2e
```
