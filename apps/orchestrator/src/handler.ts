import { handle } from "hono/aws-lambda";
import type { LambdaEvent, LambdaContext } from "hono/aws-lambda";
import { createEcbClient, MemoryCache } from "@trefolio/data";
import { createLightningNode, DynamoStores, loadConfig, SettingsCache, SnsPaymentNotifier } from "@trefolio/platform";
import { createOrchestrator } from "./app.ts";
import { domains } from "./registry.ts";

/** AWS Lambda (Function URL) entry. Cold start loads secrets once; instances are reused by Fluid-style reuse. */
let ready: Promise<ReturnType<typeof handle>> | undefined;

async function init() {
  const config = await loadConfig(process.env);
  const stores = new DynamoStores(config.dynamo);
  const lightning = await createLightningNode(config.lightning);
  const settings = new SettingsCache(stores, domains, { ttlMs: 15000 });
  const ecb = createEcbClient({ fetch: (u, i) => fetch(u, i), cache: new MemoryCache() });
  const app = createOrchestrator({ domains, stores, lightning, settings, config, services: { ecb }, now: () => new Date(),
    ...(process.env.PAYMENTS_TOPIC_ARN ? { notifier: new SnsPaymentNotifier(process.env.PAYMENTS_TOPIC_ARN) } : {}) });
  return handle(app);
}

export const handler = async (event: LambdaEvent, context: LambdaContext) => (await (ready ??= init().catch((e) => { ready = undefined; throw e; })))(event, context);
