import { randomBytes } from "node:crypto";
import type { LightningNode, Stores } from "@trefolio/platform";

export type CheckState = "ok" | "warn" | "fail";
export interface CheckResult { state: CheckState; detail: string }
export interface StatusCheck { name: string; run(): Promise<CheckResult> }
export interface StatusRow extends CheckResult { name: string; ms: number }

const msg = (e: unknown) => (e as Error)?.message ?? String(e);

/** Runs every check in parallel; a throwing or hanging check becomes a failed row instead of breaking the page. */
export async function runChecks(checks: StatusCheck[], timeoutMs = 4000): Promise<StatusRow[]> {
  return Promise.all(checks.map(async (c) => {
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const r = await Promise.race([
      c.run().catch((e): CheckResult => ({ state: "fail", detail: msg(e) })),
      new Promise<CheckResult>((res) => { timer = setTimeout(() => res({ state: "fail", detail: `timeout after ${timeoutMs} ms` }), timeoutMs); }),
    ]);
    clearTimeout(timer);
    return { name: c.name, ms: Date.now() - started, ...r };
  }));
}

/** Looks up a random payment hash: an answer (unknown = not paid) proves tunnel, Access token, phoenixd and auth all work. */
export const lightningCheck = (node: LightningNode): StatusCheck => ({
  name: "phoenixd (vía túnel Cloudflare)",
  async run() {
    try {
      await node.isPaid(randomBytes(32).toString("hex"));
      return { state: "ok", detail: "responde y autentica" };
    } catch (e) {
      return { state: "fail", detail: `no responde: ${msg(e)} (¿Mac apagada, Docker o túnel caído?)` };
    }
  },
});

export const httpCheck = (name: string, url: string, fetchFn: (u: string) => Promise<Response> = (u) => fetch(u)): StatusCheck => ({
  name,
  async run() {
    const r = await fetchFn(url);
    return r.ok ? { state: "ok", detail: `HTTP ${r.status}` } : { state: "fail", detail: `HTTP ${r.status} en ${url}` };
  },
});

export const dynamoCheck = (stores: Stores): StatusCheck => ({
  name: "DynamoDB",
  async run() {
    await stores.getSettings();
    return { state: "ok", detail: "lectura OK" };
  },
});

export const killSwitchCheck = (src: { concurrency(): Promise<Record<string, number | null>> }): StatusCheck => ({
  name: "Corte por costo (kill switch)",
  async run() {
    const zero = Object.entries(await src.concurrency()).filter(([, v]) => v === 0).map(([k]) => k);
    return zero.length
      ? { state: "fail", detail: `activado: ${zero.join(", ")} en concurrencia 0 (ver docs/deploy-aws.md para reactivar)` }
      : { state: "ok", detail: "no activado" };
  },
});

export const alarmsCheck = (src: { alarms(): Promise<{ name: string; state: string }[]> }): StatusCheck => ({
  name: "Alarmas CloudWatch",
  async run() {
    const all = await src.alarms();
    // PaymentReceived sits in ALARM for a few minutes after each payment: good news, not a problem.
    const isPayment = (n: string) => /PaymentReceived/.test(n);
    const firing = all.filter((a) => a.state === "ALARM" && !isPayment(a.name)).map((a) => a.name);
    const paid = all.some((a) => a.state === "ALARM" && isPayment(a.name));
    if (firing.length) return { state: "fail", detail: `en alarma: ${firing.join(", ")}` };
    return { state: "ok", detail: `${all.length} alarmas, ninguna activa${paid ? " (pago reciente)" : ""}` };
  },
});

export const snsCheck = (src: { subscriptions(): Promise<string[]> }): StatusCheck => ({
  name: "Email de alertas y pagos (SNS)",
  async run() {
    const subs = await src.subscriptions();
    if (!subs.length) return { state: "fail", detail: "sin suscriptores" };
    const pending = subs.filter((s) => s === "PendingConfirmation").length;
    return pending ? { state: "warn", detail: `${pending} suscripción sin confirmar: hacé clic en el email de AWS` } : { state: "ok", detail: `${subs.length} confirmada(s)` };
  },
});

export const lastPaymentCheck = (stores: Stores, now: () => Date): StatusCheck => ({
  name: "Último pago",
  async run() {
    const d = now();
    const months = [d.toISOString().slice(0, 7), new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 7)];
    for (const m of months) {
      const [p] = await stores.listPayments(m, 1);
      if (p) return { state: "ok", detail: `${p.at.slice(0, 16)} · ${p.tool} · ${p.sats} sats (${p.method})` };
    }
    return { state: "ok", detail: "ninguno todavía" };
  },
});

/** The official MCP registry should list the version the live server.json announces (publishing is manual). */
export const registryCheck = (publicBase: string, fetchFn: (u: string) => Promise<Response> = (u) => fetch(u)): StatusCheck => ({
  name: "Registro oficial MCP",
  async run() {
    const live = (await (await fetchFn(`${publicBase}/server.json`)).json()) as { name: string; version: string };
    const reg = (await (await fetchFn(`https://registry.modelcontextprotocol.io/v0/servers?search=${encodeURIComponent(live.name)}`)).json()) as { servers?: { server: { name: string; version: string } }[] };
    const versions = (reg.servers ?? []).filter((x) => x.server.name === live.name).map((x) => x.server.version);
    return versions.includes(live.version)
      ? { state: "ok", detail: `${live.name} ${live.version} publicado` }
      : { state: "warn", detail: `en vivo ${live.version}, registro tiene ${versions.join(", ") || "nada"}: correr mcp-publisher publish` };
  },
});

/** USDC via x402: wallet configured in settings and the facilitator still supports exact payments on Base. */
export const x402Check = (payTo: () => Promise<string>, fetchFn: (u: string) => Promise<Response> = (u) => fetch(u), facilitator = "https://facilitator.payai.network"): StatusCheck => ({
  name: "Cobro USDC (x402, PayAI)",
  async run() {
    const addr = await payTo();
    if (!addr) return { state: "warn", detail: "apagado: cargá tu dirección de Base en Configuración" };
    const r = (await (await fetchFn(`${facilitator}/supported`)).json()) as { kinds?: { x402Version: number; scheme: string; network: string }[] };
    const ok = (r.kinds ?? []).some((k) => k.x402Version === 2 && k.scheme === "exact" && k.network === "eip155:8453");
    const short = `${addr.slice(0, 6)}…${addr.slice(-4)}`;
    return ok ? { state: "ok", detail: `cobrando a ${short}; facilitador soporta Base` } : { state: "fail", detail: `el facilitador ya no lista exact en Base (wallet ${short})` };
  },
});
