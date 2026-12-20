import type { z } from "zod";

export const DISCLAIMER = "Information, not financial or tax advice.";

export type ToolErrorCode =
  | "not_covered"
  | "invalid_input"
  | "insufficient_lots"
  | "upstream_unavailable"
  | "internal_error";

export type Source = { name: string; url: string };
export type ResponseMeta = { as_of: string; sources: Source[]; disclaimer: string };

export type ToolResult<O = unknown> =
  | { ok: true; data: O }
  | { ok: false; error: ToolErrorCode; message: string; hint?: string };

/** Services a domain handler may use. Domains never see HTTP, payments or MCP. */
export interface DomainContext {
  now: () => Date;
  services: Record<string, unknown>;
}

export interface ToolDef<S extends z.ZodObject = z.ZodObject> {
  name: string;
  /** Short human title shown by MCP clients. */
  title?: string;
  priceSats: number;
  description: string;
  /** Fixed sample input served free by get_example (must pass `input`). */
  example?: z.input<S>;
  input: S;
  handler: (input: z.infer<S>, ctx: DomainContext) => Promise<ToolResult>;
}

export interface DomainManifest {
  name: string;
  version: string;
  endpoint: `/mcp/${string}`;
  deployment: "inline" | "lambda";
  usesLlm: boolean;
  coverage: string;
  tools: ToolDef<any>[];
}

export function defineDomain(m: DomainManifest): DomainManifest {
  return m;
}

export function defineTool<S extends z.ZodObject>(t: ToolDef<S>): ToolDef<S> {
  return t;
}

export function withMeta<O extends object>(data: O, sources: Source[], now: Date): O & ResponseMeta {
  return { ...data, as_of: now.toISOString().slice(0, 10), sources, disclaimer: DISCLAIMER };
}

const PRINTABLE_ASCII = /^[\x20-\x7E]*$/;

/** CI contract for manifests. Returns a list of errors; empty means valid. */
export function validateManifests(ms: DomainManifest[]): string[] {
  const errors: string[] = [];
  const toolNames = new Set<string>();
  const endpoints = new Set<string>();
  for (const m of ms) {
    if (m.endpoint !== `/mcp/${m.name}`) errors.push(`${m.name}: endpoint must be /mcp/${m.name}`);
    if (endpoints.has(m.endpoint)) errors.push(`${m.name}: duplicate endpoint ${m.endpoint}`);
    endpoints.add(m.endpoint);
    if (m.usesLlm) errors.push(`${m.name}: usesLlm requires explicit approval (zero paid services)`);
    for (const t of m.tools) {
      if (toolNames.has(t.name)) errors.push(`duplicate tool name: ${t.name}`);
      toolNames.add(t.name);
      if (!Number.isInteger(t.priceSats) || t.priceSats < 0) errors.push(`${t.name}: priceSats must be a non-negative integer`);
      const first = t.description.split("\n")[0];
      if (!PRINTABLE_ASCII.test(first)) errors.push(`${t.name}: description first line must be plain English (ASCII)`);
      const priceText = t.priceSats === 0 ? "Free" : `${t.priceSats} sats via L402`;
      if (!first.includes(priceText)) errors.push(`${t.name}: description first line must state the price ("${priceText}")`);
    }
  }
  return errors;
}
