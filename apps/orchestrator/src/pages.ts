import { html, raw } from "hono/html";
import type { DomainManifest, ToolDef } from "@trefolio/domain-sdk";
import type { Settings } from "@trefolio/platform";
import { enabledTools } from "./discovery.ts";

const AI_CRAWLERS = ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-User", "PerplexityBot", "Googlebot", "Bingbot"];

export function robotsTxt(base: string): string {
  return [...AI_CRAWLERS.flatMap((ua) => [`User-agent: ${ua}`, "Allow: /", ""]), "User-agent: *", "Allow: /", "", `Sitemap: ${base}/sitemap.xml`, ""].join("\n");
}

export function sitemapXml(domains: DomainManifest[], s: Settings, base: string): string {
  const locs = ["/tools", ...enabledTools(domains, s).map(({ def }) => `/tools/${def.name}`), "/llms.txt", "/openapi.json", "/pricing.json", "/privacy"];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${locs.map((l) => `  <url><loc>${base}${l}</loc></url>`).join("\n")}\n</urlset>\n`;
}

/** JSON inside <script>: escape "<" so no value can close the tag. */
const ldJson = (o: unknown) => raw(JSON.stringify(o).replace(/</g, "\\u003c"));

const page = (title: string, description: string, body: unknown, ld?: unknown) => html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · trefolio MCP</title><meta name="description" content="${description}">
${ld ? html`<script type="application/ld+json">${ldJson(ld)}</script>` : ""}
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:820px;margin:2rem auto;padding:0 1rem}pre{background:#8881;padding:.75rem;border-radius:8px;overflow:auto;font-size:13px}code{font-size:13px}</style>
</head><body>${body}
<footer><p><a href="/tools">All tools</a> · <a href="/llms.txt">llms.txt</a> · <a href="/openapi.json">OpenAPI</a> · <a href="/privacy">Privacy</a></p></footer></body></html>`;

const firstLine = (d: string) => d.split("\n")[0].replace(/\s*\d+ sats via L402\.?/, "").trim();

export function toolsIndexPage(domains: DomainManifest[], s: Settings, base: string) {
  const tools = enabledTools(domains, s);
  return page("Tax calculators for AI agents (Portugal, Spain, Netherlands, Germany)", "Remote MCP server and REST API with paid tax calculators, payable in sats over Lightning (L402).", html`
<h1>Tax calculators for AI agents</h1>
<p>Remote MCP server: <code>${base}/mcp</code> (streamable HTTP, no sign-up). Each call is paid in sats over Lightning (L402) or with prepaid credits. Inputs are processed in memory and never stored.</p>
<ul>${tools.map(({ def, price }) => html`<li><a href="/tools/${def.name}">${def.title ?? def.name}</a> · ${price} sats</li>`)}</ul>`);
}

export function toolPage(def: ToolDef<any>, price: number, base: string) {
  const title = def.title ?? def.name;
  const summary = firstLine(def.description);
  const ld = {
    "@context": "https://schema.org", "@type": "WebAPI", name: title, description: summary,
    url: `${base}/tools/${def.name}`, documentation: `${base}/openapi.json`,
    provider: { "@type": "Organization", name: "trefolio", url: "https://trefolio.com" },
    offers: { "@type": "Offer", price: String(price), priceCurrency: "SAT", description: "Per call, paid over Lightning (L402) or prepaid credits" },
  };
  const example = JSON.stringify(def.example ?? {}, null, 2);
  return page(title, summary, html`
<h1>${title}</h1>
<p>${def.description}</p>
<p><b>Price:</b> ${price} sats per call (Lightning, L402) or prepaid credits. Free preview: call <code>get_example</code> with <code>tool=${def.name}</code>.</p>
<h2>Use it from an MCP client</h2>
<pre>{ "mcpServers": { "trefolio": { "type": "http", "url": "${base}/mcp" } } }</pre>
<p>Then ask your agent, for example: “Calculate my ${title.toLowerCase()} for 2025 with these trades”. The tool is <code>${def.name}</code>.</p>
<h2>Use it over HTTP</h2>
<pre>curl -i -X POST ${base}/v1/${def.name} -H 'content-type: application/json' -d @input.json
# 402 Payment Required + invoice → pay with any Lightning wallet → repeat with
# -H "Authorization: L402 &lt;macaroon&gt;"</pre>
<h2>Example input</h2>
<pre>${example}</pre>`, ld);
}
