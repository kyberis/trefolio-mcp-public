import type { Stores } from "./stores/types.ts";

export interface ToolSettings { enabled: boolean; priceSats: number; trialPerIpPerDay: number }
export interface Settings {
  paymentsEnabled: boolean;
  rateLimitPerMin: number;
  invoiceExpirySec: number;
  credits: { minSats: number; maxSats: number };
  tools: Record<string, ToolSettings>;
  /** Base (EVM) address that receives USDC via x402. Empty = x402 off. Editable in the backend, applied within the cache TTL. */
  x402PayTo: string;
}

export const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

export const DEFAULT_SETTINGS: Settings = {
  paymentsEnabled: true,
  rateLimitPerMin: 60,
  invoiceExpirySec: 600,
  credits: { minSats: 1000, maxSats: 1000000 },
  tools: {},
  x402PayTo: "",
};

type ManifestLike = { tools: { name: string; priceSats: number }[] };

/** Stored settings win; anything missing (including new tools) falls back to defaults/manifests. */
export function resolveSettings(stored: Settings | null, manifests: ManifestLike[]): Settings {
  const s = stored ?? DEFAULT_SETTINGS;
  const tools: Record<string, ToolSettings> = {};
  for (const m of manifests) {
    for (const t of m.tools) {
      const defaults: ToolSettings = { enabled: true, priceSats: t.priceSats, trialPerIpPerDay: 0 };
      tools[t.name] = Object.assign(defaults, s.tools?.[t.name] ?? {});
    }
  }
  return {
    paymentsEnabled: s.paymentsEnabled ?? DEFAULT_SETTINGS.paymentsEnabled,
    rateLimitPerMin: s.rateLimitPerMin ?? DEFAULT_SETTINGS.rateLimitPerMin,
    invoiceExpirySec: s.invoiceExpirySec ?? DEFAULT_SETTINGS.invoiceExpirySec,
    credits: { ...DEFAULT_SETTINGS.credits, ...(s.credits ?? {}) },
    tools,
    x402PayTo: s.x402PayTo ?? DEFAULT_SETTINGS.x402PayTo,
  };
}

/** Per-instance cache so the orchestrator reads settings at most every ttlMs (admin changes apply within it). */
export class SettingsCache {
  private value?: Settings;
  private at = -Infinity;
  constructor(private stores: Stores, private manifests: ManifestLike[], private opts: { ttlMs: number; now?: () => number } = { ttlMs: 15000 }) {}
  async get(): Promise<Settings> {
    const now = (this.opts.now ?? Date.now)();
    if (!this.value || now - this.at >= this.opts.ttlMs) {
      this.value = resolveSettings(await this.stores.getSettings(), this.manifests);
      this.at = now;
    }
    return this.value;
  }
}
