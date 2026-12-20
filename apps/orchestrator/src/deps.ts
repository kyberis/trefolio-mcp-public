import type { DomainManifest, ToolDef } from "@trefolio/domain-sdk";
import type { Config, LightningNode, PaymentNotifier, SettingsCache, Stores } from "@trefolio/platform";

export interface AppDeps {
  domains: DomainManifest[];
  stores: Stores;
  lightning: LightningNode;
  settings: SettingsCache;
  config: Config;
  services: Record<string, unknown>;
  now: () => Date;
  /** Deadline for a domain handler; on timeout the caller is refunded. Lambda timeout is 30 s. */
  toolTimeoutMs?: number;
  /** x402 facilitator (tests inject a fake; prod uses PayAI over HTTP). */
  facilitator?: import("./billing/x402.ts").Facilitator;
  /** Emails the owner on each received payment (SNS in prod). */
  notifier?: PaymentNotifier;
}

export type PaidTool = { def: ToolDef<any>; domain: DomainManifest };

export function toolIndex(domains: DomainManifest[]): Map<string, PaidTool> {
  const m = new Map<string, PaidTool>();
  for (const d of domains) for (const t of d.tools) m.set(t.name, { def: t, domain: d });
  return m;
}

/** First line of the description carries the effective price set in the backend. */
export function describeWithPrice(def: ToolDef<any>, priceSats: number): string {
  const [first, ...rest] = def.description.split("\n");
  const line = first.replace(`${def.priceSats} sats via L402`, priceSats === 0 ? "Free" : `${priceSats} sats via L402`);
  return [line, ...rest].join("\n");
}
