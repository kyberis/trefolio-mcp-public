# AGENTS.md — map for agents working on this repo

Public MCP server of Trefolio for AI agents, paid in sats (L402 / prepaid credits).

## Layout

```
packages/domain-sdk/   manifest contract (defineDomain, defineTool, withMeta, validateManifests)
packages/data/         shared data connectors (ECB today; EDGAR/Kraken next)
packages/platform/     Stores (DynamoDB single table + memory), Settings, Lightning nodes, Config/SSM
domains/tax-pt/        domain agent: pt_capital_gains, pt_crypto_gains
domains/_template/     copy this to add a domain
apps/orchestrator/     mcp.trefolio.com — MCP, REST mirror, billing gate, discovery (Lambda handler)
apps/backend/          backend.trefolio.com — operator panel: settings, clients, calls, payments
tools/local-lambda.mjs runs the bundled Lambda handlers locally as Function URLs
docker/                local stack that simulates prod (DynamoDB Local, bitcoind + 2 LND regtest, Caddy)
infra/                 AWS CDK: Lambda + CloudFront + DynamoDB (eu-west-1), cert in us-east-1 — docs/deploy-aws.md
host/                  phoenixd + Cloudflare Tunnel on the operator's machine — docs/phoenixd-setup.md
```

## Rules

- Domains never know about HTTP, payments or MCP; they return `ToolResult` with `withMeta(...)`.
- Adding a domain: copy `domains/_template`, write manifest + handlers + tests, add **one line** to `apps/orchestrator/src/registry.ts`. Never name a domain in orchestrator code (a test enforces it).
- Tool descriptions in English; first line = what it solves + `N sats via L402` + coverage (`validateManifests`).
- No paid services, no LLM calls, no FMP/yfinance. Tax inputs are never stored or logged.
- Prices/enablement/trials/rate limits are runtime settings edited in the backend; manifests only give defaults.
- Every billing path is in `apps/orchestrator/src/billing/gate.ts` (`executeCall`).
- Prod Lambdas only answer requests carrying `x-origin-verify` (CloudFront); the client IP is `x-trefolio-viewer-ip` from the CloudFront Function. Cloudflare records for mcp/backend stay DNS only.

## Commands

`npm test` · `npm run typecheck` · `npm run build` · `npm run docker:up` · `npm run e2e` · `npm run test:dynamo` · `npm run infra:synth` · `npm run aws:secrets`

## Plans

