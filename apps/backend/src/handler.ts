import { handle } from "hono/aws-lambda";
import type { LambdaEvent, LambdaContext } from "hono/aws-lambda";
import { DynamoStores, loadConfig, SettingsCache } from "@trefolio/platform";
import { domains } from "../../orchestrator/src/registry.ts";
import { createBackend } from "./app.ts";

let ready: Promise<ReturnType<typeof handle>> | undefined;

async function init() {
  const config = await loadConfig(process.env);
  const stores = new DynamoStores(config.dynamo);
  const settings = new SettingsCache(stores, domains, { ttlMs: 0 });
  return handle(createBackend({ stores, settings, domains, config, now: () => new Date() }));
}

export const handler = async (event: LambdaEvent, context: LambdaContext) => (await (ready ??= init().catch((e) => { ready = undefined; throw e; })))(event, context);
