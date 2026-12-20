import { html, raw } from "hono/html";
import type { HtmlEscapedString } from "hono/utils/html";

type H = HtmlEscapedString | Promise<HtmlEscapedString>;

export const layout = (title: string, body: H, nav = true) => html`<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · trefolio MCP backend</title>
<style>
  :root { color-scheme: light dark; --b: #8884; --a: #2b7a4b; }
  body { font: 14px/1.45 system-ui, sans-serif; margin: 0; }
  header { display: flex; gap: 1rem; align-items: center; padding: .75rem 1.25rem; border-bottom: 1px solid var(--b); }
  header b { margin-right: 1rem; } header a { text-decoration: none; } header form { margin-left: auto; }
  main { padding: 1.25rem; max-width: 1200px; }
  table { border-collapse: collapse; width: 100%; margin: .5rem 0 1.5rem; }
  th, td { text-align: left; padding: .35rem .5rem; border-bottom: 1px solid var(--b); white-space: nowrap; }
  td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: .75rem; margin-bottom: 1.5rem; }
  .card { border: 1px solid var(--b); border-radius: 8px; padding: .75rem; } .card div { font-size: 1.5rem; font-weight: 600; }
  fieldset { border: 1px solid var(--b); border-radius: 8px; margin: 0 0 1rem; } label { display: inline-block; margin: .25rem 1rem .25rem 0; }
  input[type=number] { width: 7rem; } button { padding: .4rem .9rem; } .err { color: #c33; } .muted { opacity: .7; }
  code { font-size: 12px; }
  pre { background: #8881; border: 1px solid var(--b); border-radius: 8px; padding: .75rem; overflow: auto; max-height: 60vh; font-size: 12px; }
</style></head><body>
${nav ? html`<header><b>trefolio MCP</b><a href="/">Resumen</a><a href="/status">Estado</a><a href="/settings">Configuración</a><a href="/clients">Clientes</a><a href="/traffic">Tráfico</a><a href="/calls">Llamadas</a><a href="/payments">Pagos</a>
<form method="post" action="/logout"><button>Salir</button></form></header>` : ""}
<main>${body}</main></body></html>`;

export const num = (n: number) => n.toLocaleString("es-ES");
export { html, raw };
