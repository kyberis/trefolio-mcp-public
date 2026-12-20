import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import type { DomainManifest } from "@trefolio/domain-sdk";
import type { AppDeps } from "./deps.ts";
import { describeWithPrice } from "./deps.ts";
import { enabledTools, VERSION } from "./discovery.ts";
import { executeCall, parseAuthorization } from "./billing/gate.ts";
import { systemTools } from "./system-tools.ts";

const PAYMENT_ARGS = {
  l402: z.string().optional().describe("After paying the invoice from a payment_required result: the macaroon (preimage optional, macaroon:preimage also accepted)"),
  credits_token: z.string().optional().describe("Prepaid credits token from buy_credits"),
};

/** Stateless MCP: a fresh server + transport per request (fits Lambda). */
export async function handleMcp(req: Request, deps: AppDeps, scope: DomainManifest[] | "all"): Promise<Response> {
  const settings = await deps.settings.get();
  const server = new McpServer({ name: "trefolio-finance-tools", version: VERSION });
  const domains = scope === "all" ? deps.domains : scope;
  const auth = parseAuthorization(req.headers.get("authorization"));

  const toResult = (out: { status: number; body: Record<string, unknown>; structured?: Record<string, unknown>; meta?: Record<string, unknown> }) => ({
    isError: out.status >= 400,
    content: [{ type: "text" as const, text: JSON.stringify(out.body) }],
    // x402 MCP transport: PaymentRequired as structuredContent (error results skip output validation), settlement in _meta.
    ...(out.structured ? { structuredContent: out.structured } : {}),
    ...(out.meta ? { _meta: out.meta } : {}),
  });

  for (const { def, price } of enabledTools(domains, settings)) {
    server.registerTool(
      def.name,
      {
        ...(def.title ? { title: def.title } : {}),
        description: describeWithPrice(def, settings.paymentsEnabled ? price : 0),
        inputSchema: { ...def.input.shape, ...PAYMENT_ARGS },
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async (args: Record<string, unknown>, extra: { _meta?: Record<string, unknown> }) => {
        const { l402, credits_token, ...rest } = args as { l402?: string; credits_token?: string };
        const x402Raw = extra?._meta?.["x402/payment"];
        return toResult(await executeCall({ tool: def.name, args: rest, l402: l402 ?? auth.l402, creditsToken: credits_token ?? auth.creditsToken, headers: req.headers, transport: "mcp", ...(x402Raw !== undefined ? { x402: { raw: x402Raw, via: "mcp" as const } } : {}) }, deps));
      },
    );
  }
  for (const [name, t] of Object.entries(systemTools)) {
    server.registerTool(
      name,
      { description: t.description, inputSchema: t.input.shape, annotations: { readOnlyHint: name !== "buy_credits", openWorldHint: false } },
      async (args: Record<string, unknown>) => toResult(await executeCall({ tool: name, args, headers: req.headers, transport: "mcp" }, deps)),
    );
  }

  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    await server.close();
  }
}
