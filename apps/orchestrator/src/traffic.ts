import type { MiddlewareHandler } from "hono";
import type { AppDeps } from "./deps.ts";
import { toolIndex } from "./deps.ts";
import { systemTools } from "./system-tools.ts";
import { clientIp, ipClientId } from "./ids.ts";

const DOCS = new Set(["/", "/llms.txt", "/pricing.json", "/openapi.json", "/server.json", "/.well-known/mcp.json", "/.well-known/402index-verify.txt", "/privacy", "/robots.txt", "/sitemap.xml", "/tools"]);
const MCP_METHODS = new Set([
  "initialize", "notifications/initialized", "ping", "tools/list", "tools/call",
  "resources/list", "resources/templates/list", "prompts/list", "logging/setLevel",
]);

/** Reads only the JSON-RPC `method` of an MCP POST; params (tool inputs) are never looked at. */
async function mcpMethod(req: Request): Promise<string> {
  if (req.method !== "POST") return req.method.toLowerCase();
  try {
    const j = JSON.parse(await req.clone().text());
    const m = (Array.isArray(j) ? j[0] : j)?.method;
    return typeof m === "string" && MCP_METHODS.has(m) ? m : "other";
  } catch {
    return "invalid";
  }
}

/** Fixed vocabulary so stored keys stay bounded and never echo caller-controlled text. */
export async function routeOf(req: Request, path: string, known: Set<string>): Promise<string> {
  if (path === "/mcp" || /^\/mcp\/[a-z0-9-]+$/.test(path)) return `mcp:${await mcpMethod(req)}`;
  const rest = /^\/v1\/([A-Za-z0-9_]+)$/.exec(path);
  if (rest) return `rest:${known.has(rest[1]) ? rest[1] : "unknown"}`;
  const page = /^\/tools\/([a-z0-9_]+)$/.exec(path);
  if (page) return known.has(page[1]) ? `doc:tools/${page[1]}` : "other";
  if (DOCS.has(path)) return path === "/" ? "doc:root" : `doc:${path.slice(1)}`;
  return "other";
}

/** x402 payers send X-PAYMENT (v1) or PAYMENT-SIGNATURE (v2); x402 SDK clients name themselves in the user agent. */
export const isX402 = (h: Headers) => h.has("x-payment") || h.has("payment-signature") || /x402/i.test(h.get("user-agent") ?? "");

/** Counts each public request (route label, status, hashed IP, user agent). No inputs, no raw paths. */
export function trafficMiddleware(deps: AppDeps): MiddlewareHandler {
  const known = new Set([...toolIndex(deps.domains).keys(), ...Object.keys(systemTools)]);
  return async (c, next) => {
    if (c.req.path === "/healthz") return next();
    const route = routeOf(c.req.raw, c.req.path, known);
    await next();
    // Direct hits on the Function URL (no CloudFront secret) cost nothing to refuse; recording them would.
    if (c.res.headers.get("x-trefolio-refused") === "origin") return;
    const status = c.res.status;
    const label = await route;
    try {
      await deps.stores.recordHit({
        at: deps.now().toISOString(), route: label, status,
        client: ipClientId(deps.config.ipHashSalt, clientIp(c.req.raw.headers)),
        userAgent: (c.req.header("user-agent") ?? "").slice(0, 200),
        x402: isX402(c.req.raw.headers),
      });
    } catch (e) {
      console.error(JSON.stringify({ level: "error", where: "traffic", message: (e as Error).message }));
    }
  };
}
