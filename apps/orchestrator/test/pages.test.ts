import { describe, it, expect } from "vitest";
import { makeApp, IP } from "./helpers.ts";

const PAID = ["pt_capital_gains", "pt_crypto_gains", "es_savings_gains", "nl_box3", "de_capital_gains"];

describe("search and LLM discovery pages", () => {
  it("robots.txt allows AI crawlers and points to the sitemap", async () => {
    const { app } = makeApp();
    const r = await app.request("/robots.txt");
    expect(r.headers.get("content-type")).toMatch(/^text\/plain/);
    const t = await r.text();
    for (const ua of ["GPTBot", "ClaudeBot", "PerplexityBot", "Googlebot"]) expect(t).toContain(`User-agent: ${ua}`);
    expect(t).toContain("Allow: /");
    expect(t).toContain("Sitemap: https://mcp.trefolio.localhost/sitemap.xml");
  });

  it("sitemap.xml lists the tool pages and docs", async () => {
    const { app } = makeApp();
    const r = await app.request("/sitemap.xml");
    expect(r.headers.get("content-type")).toMatch(/xml/);
    const x = await r.text();
    for (const t of PAID) expect(x).toContain(`<loc>https://mcp.trefolio.localhost/tools/${t}</loc>`);
    expect(x).toContain("<loc>https://mcp.trefolio.localhost/tools</loc>");
    expect(x).toContain("<loc>https://mcp.trefolio.localhost/llms.txt</loc>");
  });

  it("each tool has an HTML page with price, example and JSON-LD offer", async () => {
    const { app } = makeApp();
    const r = await app.request("/tools/nl_box3");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toMatch(/^text\/html/);
    const h = await r.text();
    expect(h).toContain("<title>Netherlands Box 3 wealth tax");
    expect(h).toContain("300 sats");
    expect(h).toContain("bank_eur");
    expect(h).toContain("https://mcp.trefolio.localhost/mcp");
    const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(h)![1]);
    expect(ld).toMatchObject({ "@context": "https://schema.org", "@type": "WebAPI", name: "Netherlands Box 3 wealth tax", offers: { "@type": "Offer", price: "300", priceCurrency: "SAT" } });
    const idx = await (await app.request("/tools")).text();
    for (const t of PAID) expect(idx).toContain(`href="/tools/${t}"`);
  });

  it("unknown tool page is 404 and pages are labelled in traffic metrics", async () => {
    const { app, stores } = makeApp();
    expect((await app.request("/tools/nope", { headers: IP })).status).toBe(404);
    await app.request("/tools/pt_crypto_gains", { headers: IP });
    await app.request("/robots.txt", { headers: IP });
    await app.request("/sitemap.xml", { headers: IP });
    await app.request("/tools", { headers: IP });
    const [d] = await stores.traffic("2026-12-19", "2026-12-19");
    expect(d.routes).toEqual({ other: 1, "doc:tools/pt_crypto_gains": 1, "doc:robots.txt": 1, "doc:sitemap.xml": 1, "doc:tools": 1 });
  });
});
