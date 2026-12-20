import { Hono } from "hono";
import { originAllowed } from "@trefolio/platform";
import type { AppDeps } from "./deps.ts";
import { executeCall, parseAuthorization } from "./billing/gate.ts";
import { handleMcp } from "./mcp.ts";
import { trafficMiddleware } from "./traffic.ts";
import { robotsTxt, sitemapXml, toolPage, toolsIndexPage } from "./pages.ts";
import { enabledTools, INDEX402_VERIFY_HASH, llmsTxt, openApiDoc, pricingDoc, PRIVACY, serverJson, wellKnown } from "./discovery.ts";

const CACHE = { "Cache-Control": "public, max-age=60" };

export function createOrchestrator(deps: AppDeps) {
  const app = new Hono();
  const base = deps.config.publicBaseUrl;

  app.get("/healthz", (c) => c.json({ ok: true }));
  app.use("*", trafficMiddleware(deps));
  // Only CloudFront knows the origin secret; direct hits on the Function URL are refused before any work.
  app.use("*", async (c, next) => {
    if (!originAllowed(deps.config.originVerify, c.req.header("x-origin-verify"))) return c.json({ error: "forbidden" }, 403, { "x-trefolio-refused": "origin" });
    await next();
  });
  app.get("/pricing.json", async (c) => c.json(pricingDoc(deps.domains, await deps.settings.get(), base), 200, CACHE));
  app.get("/openapi.json", async (c) => c.json(openApiDoc(deps.domains, await deps.settings.get(), base), 200, CACHE));
  app.get("/server.json", (c) => c.json(serverJson(base), 200, CACHE));
  app.get("/.well-known/mcp.json", async (c) => c.json(wellKnown(deps.domains, await deps.settings.get(), base), 200, CACHE));
  app.get("/llms.txt", async (c) => c.text(llmsTxt(deps.domains, await deps.settings.get(), base), 200, CACHE));
  app.get("/privacy", (c) => c.text(PRIVACY, 200, CACHE));
  app.get("/robots.txt", (c) => c.text(robotsTxt(base), 200, CACHE));
  app.get("/sitemap.xml", async (c) => c.body(sitemapXml(deps.domains, await deps.settings.get(), base), 200, { ...CACHE, "Content-Type": "application/xml; charset=utf-8" }));
  app.get("/tools", async (c) => c.html(await toolsIndexPage(deps.domains, await deps.settings.get(), base), 200, CACHE));
  app.get("/tools/:name", async (c) => {
    const t = enabledTools(deps.domains, await deps.settings.get()).find(({ def }) => def.name === c.req.param("name"));
    if (!t) return c.json({ error: "not_found", message: "See /tools" }, 404);
    return c.html(await toolPage(t.def, t.price, base), 200, CACHE);
  });
  app.get("/.well-known/402index-verify.txt", (c) => c.text(INDEX402_VERIFY_HASH, 200, CACHE));
  app.get("/", async (c) => c.text(llmsTxt(deps.domains, await deps.settings.get(), base), 200, CACHE));

  app.all("/mcp", (c) => handleMcp(c.req.raw, deps, "all"));
  app.all("/mcp/:domain", (c) => {
    const d = deps.domains.find((x) => x.name === c.req.param("domain"));
    if (!d) return c.json({ error: "unknown_endpoint", message: "See /.well-known/mcp.json for endpoints." }, 404);
    return handleMcp(c.req.raw, deps, [d]);
  });

  app.post("/v1/:tool", async (c) => {
    let args: Record<string, unknown> = {};
    const raw = await c.req.text();
    if (raw.trim()) {
      try {
        args = JSON.parse(raw);
      } catch {
        return c.json({ error: "invalid_input", message: "Body must be JSON." }, 400);
      }
    }
    const auth = parseAuthorization(c.req.header("authorization") ?? null);
    const out = await executeCall({ tool: c.req.param("tool"), args, l402: auth.l402, creditsToken: auth.creditsToken, headers: c.req.raw.headers, transport: "rest" }, deps);
    return c.json(out.body, out.status as 200, out.headers);
  });

  app.notFound((c) => c.json({ error: "not_found", message: "See /llms.txt" }, 404));
  return app;
}
