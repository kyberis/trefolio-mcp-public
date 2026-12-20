import { Hono } from "hono";
import { createHash } from "node:crypto";
import type { DomainManifest } from "@trefolio/domain-sdk";
import { EVM_ADDRESS_RE, originAllowed, viewerIp, type Config, type Settings, type SettingsCache, type Stores, type DayStats, type TrafficAgent, type CallEvent } from "@trefolio/platform";
import { clearSession, issueSession, passwordMatches, validSession } from "./auth.ts";
import { html, layout, num } from "./views.ts";
import { runChecks, type StatusCheck } from "./status.ts";

export interface BackendDeps {
  stores: Stores;
  settings: SettingsCache;
  domains: DomainManifest[];
  config: Config;
  now: () => Date;
  /** Health checks for /status (built in the Lambda handler with real clients). */
  status?: StatusCheck[];
}

const dayOf = (d: Date) => d.toISOString().slice(0, 10);
const minusDays = (d: Date, n: number) => dayOf(new Date(d.getTime() - n * 86400000));

function sum(stats: DayStats[]) {
  return stats.reduce((a, d) => ({ calls: a.calls + d.calls, paidCalls: a.paidCalls + d.paidCalls, sats: a.sats + d.sats, challenges: a.challenges + (d.outcomes.challenge ?? 0), errors: a.errors + (d.outcomes.error ?? 0) }), { calls: 0, paidCalls: 0, sats: 0, challenges: 0, errors: 0 });
}
function p95(values: number[]) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(0.95 * s.length) - 1)];
}

export function createBackend(deps: BackendDeps) {
  const app = new Hono();
  const origin = new URL(deps.config.backendBaseUrl).origin;
  const ipHash = (ip: string) => createHash("sha256").update(`${deps.config.ipHashSalt}|${ip}`).digest("hex").slice(0, 12);

  app.get("/healthz", (c) => c.json({ ok: true }));
  app.use("*", async (c, next) => {
    if (!originAllowed(deps.config.originVerify, c.req.header("x-origin-verify"))) return c.text("Forbidden", 403);
    await next();
  });

  // CSRF: every POST must come from our own origin (SameSite=Strict cookie is the second layer).
  app.use("*", async (c, next) => {
    if (c.req.method === "POST" && c.req.header("origin") !== origin) return c.text("Forbidden: bad origin", 403);
    await next();
  });

  app.get("/login", (c) => c.html(layout("Entrar", loginForm(), false)));
  app.post("/login", async (c) => {
    const ip = viewerIp(c.req.raw.headers);
    const n = await deps.stores.incrCounter(`login:${ipHash(ip)}:${deps.now().toISOString().slice(0, 16)}`, 120);
    if (n > 5) return c.html(layout("Entrar", loginForm("Demasiados intentos; espera un minuto."), false), 429);
    const form = await c.req.parseBody();
    if (!passwordMatches(deps.config.adminPassword, String(form.password ?? ""))) {
      return c.html(layout("Entrar", loginForm("Contraseña incorrecta."), false), 401);
    }
    c.header("Set-Cookie", issueSession(deps.config.sessionSecret, deps.now()));
    return c.redirect("/", 302);
  });

  app.use("*", async (c, next) => {
    if (c.req.path === "/login" || c.req.path === "/healthz") return next();
    if (!validSession(deps.config.sessionSecret, c.req.header("cookie"), deps.now())) return c.redirect("/login", 302);
    await next();
  });

  app.post("/logout", (c) => {
    c.header("Set-Cookie", clearSession());
    return c.redirect("/login", 302);
  });

  app.get("/", async (c) => {
    const now = deps.now();
    const stats = await deps.stores.stats(minusDays(now, 29), dayOf(now));
    const today = await deps.stores.listCalls(dayOf(now), 1000);
    const clients = await deps.stores.listClients();
    const t = sum(stats);
    const traffic = await deps.stores.traffic(minusDays(now, 29), dayOf(now));
    const visits = traffic.reduce((a, d) => a + d.requests, 0);
    const since = minusDays(now, 29);
    const active = clients.filter((x) => x.lastSeen.slice(0, 10) >= since);
    const payers = active.filter((x) => x.paidCalls > 0);
    const conv = t.challenges ? Math.round((t.paidCalls / t.challenges) * 100) : 0;
    const byTool = new Map<string, { calls: number; paidCalls: number; sats: number }>();
    for (const d of stats) for (const [k, v] of Object.entries(d.byTool)) {
      const x = byTool.get(k) ?? { calls: 0, paidCalls: 0, sats: 0 };
      byTool.set(k, { calls: x.calls + v.calls, paidCalls: x.paidCalls + v.paidCalls, sats: x.sats + v.sats });
    }
    const outcomes = new Map<string, number>();
    for (const d of stats) for (const [k, v] of Object.entries(d.outcomes)) outcomes.set(k, (outcomes.get(k) ?? 0) + (v ?? 0));
    return c.html(layout("Resumen", html`
      <h2>Últimos 30 días</h2>
      <div class="cards">
        <div class="card"><a href="/traffic">Visitas al MCP</a><div>${num(visits)}</div></div>
        <div class="card">Llamadas<div>${num(t.calls)}</div></div>
        <div class="card">Llamadas pagas<div>${num(t.paidCalls)}</div></div>
        <div class="card">Sats cobrados<div>${num(t.sats)}</div></div>
        <div class="card">Clientes activos<div>${num(active.length)}</div></div>
        <div class="card">Clientes que pagan<div>${num(payers.length)}</div></div>
        <div class="card">Pagos / desafíos<div>${conv}%</div></div>
        <div class="card">p95 hoy (ms)<div>${num(p95(today.map((x) => x.latencyMs)))}</div></div>
        <div class="card">Errores<div>${num(t.errors)}</div></div>
      </div>
      <h3>Por herramienta</h3>
      <table><tr><th>Herramienta</th><th class="num">Llamadas</th><th class="num">Pagas</th><th class="num">Sats</th></tr>
      ${[...byTool.entries()].map(([k, v]) => html`<tr><td>${k}</td><td class="num">${num(v.calls)}</td><td class="num">${num(v.paidCalls)}</td><td class="num">${num(v.sats)}</td></tr>`)}</table>
      <h3>Resultados</h3>
      <table><tr><th>Resultado</th><th class="num">Cantidad</th></tr>
      ${[...outcomes.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => html`<tr><td>${k}</td><td class="num">${num(v)}</td></tr>`)}</table>
      <h3>Por día</h3>
      <table><tr><th>Día</th><th class="num">Llamadas</th><th class="num">Pagas</th><th class="num">Sats</th><th class="num">Latencia media (ms)</th></tr>
      ${[...stats].reverse().map((d) => html`<tr><td><a href="/calls?day=${d.day}">${d.day}</a></td><td class="num">${num(d.calls)}</td><td class="num">${num(d.paidCalls)}</td><td class="num">${num(d.sats)}</td><td class="num">${num(d.calls ? Math.round(d.latencyMsSum / d.calls) : 0)}</td></tr>`)}</table>
    `));
  });

  app.get("/traffic", async (c) => {
    const now = deps.now();
    const day = /^\d{4}-\d{2}-\d{2}$/.test(c.req.query("day") ?? "") ? c.req.query("day")! : dayOf(now);
    const days = [...(await deps.stores.traffic(minusDays(now, 29), dayOf(now)))].reverse();
    const agents = await deps.stores.trafficAgents(day);
    const funnel = funnelOf(agents, await deps.stores.listCalls(day, 5000));
    const routes = new Map<string, number>();
    for (const d of days) for (const [k, v] of Object.entries(d.routes)) routes.set(k, (routes.get(k) ?? 0) + v);
    const mcp = (d: { routes: Record<string, number> }, m: string) => d.routes[`mcp:${m}`] ?? 0;
    const restCalls = (d: { routes: Record<string, number> }) => Object.entries(d.routes).filter(([k]) => k.startsWith("rest:")).reduce((a, [, v]) => a + v, 0);
    return c.html(layout("Tráfico", html`
      <h2>Tráfico al MCP (30 días)</h2>
      <p class="muted">Cada pedido a mcp.trefolio.com, también los que no llaman herramientas (descubrimiento, <code>initialize</code>, <code>tools/list</code>). Se guarda solo una etiqueta de ruta fija, el estado HTTP, el hash de la IP y el User-Agent; nunca los datos enviados. Se borra a los 90 días.</p>
      <table><tr><th>Día</th><th class="num">Pedidos</th><th class="num">Clientes únicos</th><th class="num">initialize</th><th class="num">tools/list</th><th class="num">tools/call</th><th class="num">REST /v1</th><th class="num">4xx</th><th class="num">5xx</th><th class="num">x402</th></tr>
      ${days.map((d) => html`<tr><td><a href="/traffic?day=${d.day}">${d.day}</a></td><td class="num">${num(d.requests)}</td><td class="num">${num(d.uniqueClients)}</td><td class="num">${num(mcp(d, "initialize"))}</td><td class="num">${num(mcp(d, "tools/list"))}</td><td class="num">${num(mcp(d, "tools/call"))}</td><td class="num">${num(restCalls(d))}</td><td class="num">${num(d.statuses["4xx"] ?? 0)}</td><td class="num">${num(d.statuses["5xx"] ?? 0)}</td><td class="num">${num(d.x402)}</td></tr>`)}</table>
      <p class="muted">x402 = pedidos con cabeceras de pago x402 (USDC) o de clientes x402. Hoy no se aceptan; ver docs/x402.md.</p>
      <h3>Por ruta</h3>
      <table><tr><th>Ruta</th><th class="num">Pedidos</th></tr>
      ${[...routes.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => html`<tr><td><code>${k}</code></td><td class="num">${num(v)}</td></tr>`)}</table>
      <h3>Embudo del ${day}</h3>
      <p class="muted">Agentes (por User-Agent) que llegaron a cada paso. Calculado al leer, sin escrituras extra.</p>
      <table><tr><th>Grupo</th><th class="num">initialize</th><th class="num">tools/list</th><th class="num">llamó herramienta</th><th class="num">recibió factura</th><th class="num">pagó</th></tr>
      ${(["human", "bot"] as const).map((g) => html`<tr><td>${g === "human" ? "Clientes (no bots)" : "Bots"}</td>${STAGES.map((st) => html`<td class="num">${num(funnel.filter((f) => f.group === g && f.stages[st]).length)}</td>`)}</tr>`)}</table>
      <table><tr><th>User-Agent</th><th>Grupo</th>${STAGES.map((st) => html`<th>${st}</th>`)}</tr>
      ${funnel.filter((f) => f.group === "human" || f.stages.call).map((f) => html`<tr><td>${f.userAgent || "(vacío)"}</td><td>${f.group === "bot" ? "bot" : "cliente"}</td>${STAGES.map((st) => html`<td>${f.stages[st] ? "✓" : ""}</td>`)}</tr>`)}</table>
      <h3>Agentes del ${day}</h3>
      <form><input type="date" name="day" value="${day}"> <button>Ver</button></form>
      <table><tr><th>User-Agent</th><th class="num">Pedidos</th><th>Primero</th><th>Último</th><th>Rutas</th></tr>
      ${agents.map((a) => html`<tr><td>${a.userAgent || "(vacío)"}</td><td class="num">${num(a.requests)}</td><td>${a.firstSeen.slice(11, 19)}</td><td>${a.lastSeen.slice(11, 19)}</td><td><code>${[...a.routes].sort().join(", ")}</code></td></tr>`)}</table>
    `));
  });

  app.get("/status", async (c) => {
    const rows = await runChecks(deps.status ?? []);
    const bad = rows.filter((r) => r.state !== "ok").length;
    const icon = { ok: "✅", warn: "⚠️", fail: "❌" } as const;
    return c.html(layout("Estado", html`
      <h2>Estado del servicio · ${bad ? html`<span class="err">${bad} con problemas</span>` : "todo funcionando"}</h2>
      <p class="muted">Chequeos en vivo al abrir esta página (${deps.now().toISOString().slice(0, 19)} UTC).</p>
      <table><tr><th></th><th>Componente</th><th>Detalle</th><th class="num">ms</th></tr>
      ${rows.map((r) => html`<tr><td>${icon[r.state]}</td><td>${r.name}</td><td>${r.detail}</td><td class="num">${num(r.ms)}</td></tr>`)}</table>
      <p class="muted">La prueba gratis por IP y día se ajusta en Configuración (hoy en 0).</p>`));
  });

  app.get("/settings", async (c) => c.html(layout("Configuración", settingsForm(await deps.settings.get(), deps.domains, c.req.query("saved") === "1"))));
  app.post("/settings", async (c) => {
    const form = await c.req.parseBody();
    const current = await deps.settings.get();
    const int = (k: string) => { const v = Number(form[k]); return Number.isInteger(v) && v >= 0 ? v : NaN; };
    const next: Settings = {
      paymentsEnabled: form.paymentsEnabled === "on",
      rateLimitPerMin: int("rateLimitPerMin"),
      invoiceExpirySec: int("invoiceExpirySec"),
      credits: { minSats: int("creditsMin"), maxSats: int("creditsMax") },
      tools: {},
      x402PayTo: String(form.x402PayTo ?? "").trim(),
    };
    const errors: string[] = [];
    if (next.x402PayTo && !EVM_ADDRESS_RE.test(next.x402PayTo)) errors.push("Wallet USDC: tiene que ser una dirección 0x… de 40 caracteres hexadecimales (red Base), o vacío para apagar USDC.");
    if (!(next.rateLimitPerMin >= 1)) errors.push("Rate limit debe ser un entero ≥ 1.");
    if (!(next.invoiceExpirySec >= 60 && next.invoiceExpirySec <= 3600)) errors.push("Expiración de factura entre 60 y 3600 s.");
    if (!(next.credits.minSats >= 1 && next.credits.maxSats >= next.credits.minSats)) errors.push("Créditos: mínimo ≥ 1 y máximo ≥ mínimo.");
    for (const name of Object.keys(current.tools)) {
      const price = int(`price.${name}`), trial = int(`trial.${name}`);
      if (Number.isNaN(price) || Number.isNaN(trial)) errors.push(`${name}: precio y prueba gratis deben ser enteros ≥ 0.`);
      next.tools[name] = { enabled: form[`enabled.${name}`] === "on", priceSats: price, trialPerIpPerDay: trial };
    }
    if (errors.length) return c.html(layout("Configuración", settingsForm(current, deps.domains, false, errors)), 400);
    await deps.stores.putSettings(next);
    return c.redirect("/settings?saved=1", 302);
  });

  app.get("/clients", async (c) => {
    const clients = await deps.stores.listClients();
    return c.html(layout("Clientes", html`
      <h2>Clientes (${clients.length})</h2>
      <p class="muted">Id = hash con sal de la IP (<code>ip:</code>) o del token de créditos (<code>tok:</code>). No se guardan IPs.</p>
      <table><tr><th>Cliente</th><th>Etiqueta</th><th>Primer uso</th><th>Último uso</th><th class="num">Llamadas</th><th class="num">Pagas</th><th class="num">Sats</th><th>Última herramienta</th><th>User-Agent</th><th>Estado</th></tr>
      ${clients.map((x) => html`<tr><td><a href="/clients/${encodeURIComponent(x.id)}"><code>${x.id}</code></a></td><td>${x.label ?? ""}</td><td>${x.firstSeen.slice(0, 16)}</td><td>${x.lastSeen.slice(0, 16)}</td><td class="num">${num(x.calls)}</td><td class="num">${num(x.paidCalls)}</td><td class="num">${num(x.sats)}</td><td>${x.lastTool}</td><td>${x.lastUserAgent}</td><td>${x.blocked ? html`<b class="err">bloqueado</b>` : "activo"}</td></tr>`)}
      </table>`));
  });

  app.get("/clients/:id", async (c) => {
    const id = c.req.param("id");
    const client = await deps.stores.getClient(id);
    if (!client) return c.html(layout("Cliente", html`<p>No existe.</p>`), 404);
    const calls = await deps.stores.listClientCalls(id, 200);
    return c.html(layout("Cliente", html`
      <h2><code>${client.id}</code> ${client.label ? html`· ${client.label}` : ""}</h2>
      <form method="post" action="/clients/${encodeURIComponent(id)}">
        <label>Etiqueta <input name="label" value="${client.label ?? ""}" maxlength="80"></label>
        <label><input type="checkbox" name="blocked" ${client.blocked ? "checked" : ""}> Bloqueado</label>
        <button>Guardar</button>
      </form>
      <p>Llamadas ${num(client.calls)} · pagas ${num(client.paidCalls)} · ${num(client.sats)} sats · UA <code>${client.lastUserAgent}</code></p>
      ${callsTable(calls)}`));
  });
  app.post("/clients/:id", async (c) => {
    const form = await c.req.parseBody();
    await deps.stores.setClientMeta(c.req.param("id"), { label: String(form.label ?? "").slice(0, 80), blocked: form.blocked === "on" });
    return c.redirect(`/clients/${encodeURIComponent(c.req.param("id"))}`, 302);
  });

  app.get("/calls", async (c) => {
    const day = c.req.query("day") ?? dayOf(deps.now());
    const calls = await deps.stores.listCalls(day, 500);
    return c.html(layout("Llamadas", html`<h2>Llamadas del ${day}</h2>
      <form><input type="date" name="day" value="${day}"> <button>Ver</button></form>${callsTable(calls)}`));
  });

  app.get("/calls/:id", async (c) => {
    const body = await deps.stores.getCallBody(c.req.param("id"));
    if (!body) {
      return c.html(layout("Llamada", html`<h2>Sin detalle</h2><p>Esta llamada no tiene pedido/respuesta guardados. Solo se capturan en local con <code>CAPTURE_BODIES=true</code>, y se borran a las 24 h.</p>`), 404);
    }
    return c.html(layout("Llamada", html`<h2>Llamada <code>${c.req.param("id")}</code></h2>
      <p class="muted">Captura local (CAPTURE_BODIES). Se borra a las 24 h. En producción nunca se guarda.</p>
      <h3>Pedido</h3><pre>${JSON.stringify(body.request, null, 2)}</pre>
      <h3>Respuesta</h3><pre>${JSON.stringify(body.response, null, 2)}</pre>`));
  });

  app.get("/payments", async (c) => {
    const month = c.req.query("month") ?? deps.now().toISOString().slice(0, 7);
    const pays = await deps.stores.listPayments(month, 1000);
    const total = pays.reduce((s, p) => s + p.sats, 0);
    const usdc = pays.reduce((s, p) => s + (p.usdc ?? 0), 0);
    return c.html(layout("Pagos", html`<h2>Pagos de ${month} · ${num(total)} sats · ${usdc.toFixed(2)} USDC</h2>
      <form><input type="month" name="month" value="${month}"> <button>Ver</button> <a href="/payments.csv?month=${month}">Exportar CSV</a></form>
      <table><tr><th>Fecha</th><th>Método</th><th>Herramienta</th><th class="num">Sats</th><th class="num">USDC</th><th>Cliente</th><th>Payment hash</th></tr>
      ${pays.map((p) => html`<tr><td>${p.at.slice(0, 19)}</td><td>${p.method}</td><td>${p.tool}</td><td class="num">${num(p.sats)}</td><td class="num">${p.usdc ? p.usdc.toFixed(2) : ""}</td><td><code>${p.client}</code></td><td><code>${p.paymentHash}</code></td></tr>`)}</table>`));
  });
  app.get("/payments.csv", async (c) => {
    const month = c.req.query("month") ?? deps.now().toISOString().slice(0, 7);
    const pays = await deps.stores.listPayments(month, 100000);
    const csv = ["at,payment_hash,tool,sats,usdc,method", ...pays.map((p) => [p.at, p.paymentHash, p.tool, p.sats, p.usdc ?? 0, p.method].join(","))].join("\n");
    return c.body(csv, 200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="trefolio-mcp-payments-${month}.csv"` });
  });

  return app;
}

const STAGES = ["initialize", "list", "call", "challenge", "paid"] as const;
type Stage = (typeof STAGES)[number];
/** Directory crawlers, probes and scripts: none of them will pay. */
const BOT_UA = /bot|crawl|spider|probe|scanner|verif|census|liveness|index|scout|check|monitor|curl|wget|python-requests|undici|^node$|^$/i;

function funnelOf(agents: TrafficAgent[], calls: CallEvent[]) {
  const byUa = new Map<string, { userAgent: string; group: "bot" | "human"; stages: Record<Stage, boolean> }>();
  const get = (ua: string) => {
    let f = byUa.get(ua);
    if (!f) byUa.set(ua, (f = { userAgent: ua, group: BOT_UA.test(ua) ? "bot" : "human", stages: { initialize: false, list: false, call: false, challenge: false, paid: false } }));
    return f;
  };
  for (const a of agents) {
    const f = get(a.userAgent);
    f.stages.initialize ||= a.routes.includes("mcp:initialize");
    f.stages.list ||= a.routes.includes("mcp:tools/list");
    f.stages.call ||= a.routes.some((r) => r === "mcp:tools/call" || r.startsWith("rest:"));
  }
  for (const c of calls) {
    const f = get(c.userAgent);
    if (!["get_pricing", "get_balance", "get_example", "buy_credits"].includes(c.tool)) f.stages.call = true;
    if (c.outcome === "challenge") f.stages.challenge = true;
    if (c.outcome === "paid" || c.outcome === "credits") f.stages.paid = true;
  }
  return [...byUa.values()].sort((a, b) => STAGES.filter((s) => b.stages[s]).length - STAGES.filter((s) => a.stages[s]).length);
}

function loginForm(error?: string) {
  return html`<h2>trefolio MCP · backend</h2>
    ${error ? html`<p class="err">${error}</p>` : ""}
    <form method="post" action="/login"><label>Contraseña <input type="password" name="password" autofocus required></label> <button>Entrar</button></form>`;
}

function callsTable(calls: { id?: string; at: string; tool: string; client: string; outcome: string; sats: number; latencyMs: number; userAgent: string }[]) {
  return html`<table><tr><th>Hora</th><th>Herramienta</th><th>Cliente</th><th>Resultado</th><th class="num">Sats</th><th class="num">ms</th><th>User-Agent</th><th>Detalle</th></tr>
    ${calls.map((x) => html`<tr><td>${x.at.slice(0, 19)}</td><td>${x.tool}</td><td><a href="/clients/${encodeURIComponent(x.client)}"><code>${x.client}</code></a></td><td>${x.outcome}</td><td class="num">${num(x.sats)}</td><td class="num">${num(x.latencyMs)}</td><td>${x.userAgent}</td><td>${x.id ? html`<a href="/calls/${x.id}">ver</a>` : ""}</td></tr>`)}</table>`;
}

function settingsForm(s: Settings, domains: DomainManifest[], saved: boolean, errors: string[] = []) {
  const domainOf = (tool: string) => domains.find((d) => d.tools.some((t) => t.name === tool))?.name ?? "";
  return html`<h2>Configuración</h2>
    ${saved ? html`<p>Guardado. El MCP lo aplica en ≤ 15 s.</p>` : ""}
    ${errors.map((e) => html`<p class="err">${e}</p>`)}
    <form method="post" action="/settings">
      <fieldset><legend>Global</legend>
        <label><input type="checkbox" name="paymentsEnabled" ${s.paymentsEnabled ? "checked" : ""}> Cobro activado (si se apaga, todas las herramientas son gratis)</label><br>
        <label>Rate limit por cliente (llamadas/min) <input type="number" name="rateLimitPerMin" min="1" value="${s.rateLimitPerMin}"></label>
        <label>Expiración de factura (s) <input type="number" name="invoiceExpirySec" min="60" max="3600" value="${s.invoiceExpirySec}"></label><br>
        <label>Créditos mínimo (sats) <input type="number" name="creditsMin" min="1" value="${s.credits.minSats}"></label>
        <label>Créditos máximo (sats) <input type="number" name="creditsMax" min="1" value="${s.credits.maxSats}"></label>
      </fieldset>
      <fieldset><legend>Cobro en USDC (x402, red Base)</legend>
        <label>Dirección que recibe los pagos <input name="x402PayTo" size="46" placeholder="0x… (vacío = USDC apagado)" value="${s.x402PayTo}"></label>
        <p class="muted">Copiala desde Trezor Suite (cuenta Ethereum; en Base es la misma dirección). Verificá los primeros y últimos 6 caracteres. Se aplica en ≤ 15 s. Precio en USDC = sats × 0,0001 (500 sats → 0,05 USDC).</p>
      </fieldset>
      <fieldset><legend>Herramientas</legend>
        <table><tr><th>Herramienta</th><th>Dominio</th><th>Activa</th><th>Precio (sats)</th><th>Prueba gratis por IP y día</th></tr>
        ${Object.entries(s.tools).map(([name, t]) => html`<tr><td><code>${name}</code></td><td>${domainOf(name)}</td>
          <td><input type="checkbox" name="enabled.${name}" ${t.enabled ? "checked" : ""}></td>
          <td><input type="number" name="price.${name}" min="0" value="${t.priceSats}"></td>
          <td><input type="number" name="trial.${name}" min="0" value="${t.trialPerIpPerDay}"></td></tr>`)}
        </table>
      </fieldset>
      <button>Guardar</button>
    </form>`;
}
