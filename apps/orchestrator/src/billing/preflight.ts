import type { ToolDef } from "@trefolio/domain-sdk";
import type { AppDeps } from "../deps.ts";

/** Domain errors that are the caller's input, not our failure: never worth paying for. */
export const CLIENT_ERRORS = new Set(["invalid_input", "insufficient_lots", "not_covered"]);
const PREFLIGHT_MS = 8000;

export type Preflight = { kind: "ok"; data: unknown } | { kind: "rejected"; error: string; message: string; hint?: string } | { kind: "unknown" };

/**
 * Runs the engine itself on the parsed input, so the check can never disagree with a paid call.
 * Timeouts and server-side failures are "unknown": the caller proceeds as before (they are refunded if they recur after payment).
 */
export async function preflight(def: ToolDef, data: unknown, deps: AppDeps): Promise<Preflight> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const r = await Promise.race([
      Promise.resolve().then(() => def.handler(data as never, { now: deps.now, services: deps.services })),
      new Promise<null>((res) => { timer = setTimeout(() => res(null), Math.min(PREFLIGHT_MS, deps.toolTimeoutMs ?? PREFLIGHT_MS)); }),
    ]);
    if (!r) return { kind: "unknown" };
    if (r.ok) return { kind: "ok", data: r.data };
    return CLIENT_ERRORS.has(r.error) ? { kind: "rejected", error: r.error, message: r.message, ...(r.hint ? { hint: r.hint } : {}) } : { kind: "unknown" };
  } catch {
    return { kind: "unknown" };
  } finally {
    clearTimeout(timer);
  }
}
