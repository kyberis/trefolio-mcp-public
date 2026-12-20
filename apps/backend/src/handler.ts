import { handle } from "hono/aws-lambda";
import type { LambdaEvent, LambdaContext } from "hono/aws-lambda";
import { CloudWatchClient, DescribeAlarmsCommand } from "@aws-sdk/client-cloudwatch";
import { GetFunctionConcurrencyCommand, LambdaClient } from "@aws-sdk/client-lambda";
import { ListSubscriptionsByTopicCommand, SNSClient } from "@aws-sdk/client-sns";
import { createLightningNode, DynamoStores, loadConfig, SettingsCache } from "@trefolio/platform";
import { domains } from "../../orchestrator/src/registry.ts";
import { createBackend } from "./app.ts";
import { x402Check, alarmsCheck, dynamoCheck, httpCheck, killSwitchCheck, lastPaymentCheck, lightningCheck, registryCheck, snsCheck, type StatusCheck } from "./status.ts";

let ready: Promise<ReturnType<typeof handle>> | undefined;

async function init() {
  const config = await loadConfig(process.env);
  const stores = new DynamoStores(config.dynamo);
  const settings = new SettingsCache(stores, domains, { ttlMs: 0 });
  const now = () => new Date();
  return handle(createBackend({ stores, settings, domains, config, now, status: await statusChecks(config, stores, settings, now) }));
}

/** Live checks for /status: phoenixd through the tunnel, public endpoints, AWS state. All read-only. */
async function statusChecks(config: Awaited<ReturnType<typeof loadConfig>>, stores: DynamoStores, settings: SettingsCache, now: () => Date): Promise<StatusCheck[]> {
  const env = process.env;
  const pub = env.PUBLIC_BASE_URL ?? "https://mcp.trefolio.com";
  const lambda = new LambdaClient({});
  const fnNames = [env.ORCHESTRATOR_FN, env.AWS_LAMBDA_FUNCTION_NAME].filter((x): x is string => !!x);
  const checks: StatusCheck[] = [
    lightningCheck(await createLightningNode(config.lightning)),
    httpCheck("MCP público (CloudFront → Lambda)", `${pub}/healthz`),
    {
      name: "Cobro L402 (header WWW-Authenticate)",
      async run() {
        const r = await fetch(`${pub}/v1/nl_box3`, { method: "POST", headers: { "content-type": "application/json", "user-agent": "trefolio-status/1 (owner health check)" }, body: JSON.stringify({ tax_year: 2025, bank_eur: 1, other_assets_eur: 0, debts_eur: 0 }) });
        const h = r.headers.get("www-authenticate") ?? "";
        return r.status === 402 && h.startsWith("L402") ? { state: "ok", detail: "402 con factura Lightning" } : { state: "fail", detail: `HTTP ${r.status}, header "${h.slice(0, 20)}"` };
      },
    },
    dynamoCheck(stores),
    lastPaymentCheck(stores, now),
    killSwitchCheck({
      async concurrency() {
        const out: Record<string, number | null> = {};
        for (const n of fnNames) out[n] = (await lambda.send(new GetFunctionConcurrencyCommand({ FunctionName: n }))).ReservedConcurrentExecutions ?? null;
        return out;
      },
    }),
    alarmsCheck({
      async alarms() {
        const r = await new CloudWatchClient({}).send(new DescribeAlarmsCommand({ AlarmNamePrefix: "TrefolioMcp-" }));
        return (r.MetricAlarms ?? []).map((a) => ({ name: a.AlarmName ?? "", state: a.StateValue ?? "" }));
      },
    }),
    registryCheck(pub),
    x402Check(async () => (await settings.get()).x402PayTo),
  ];
  if (env.ALARMS_TOPIC_ARN) {
    checks.push(snsCheck({
      async subscriptions() {
        const r = await new SNSClient({}).send(new ListSubscriptionsByTopicCommand({ TopicArn: env.ALARMS_TOPIC_ARN }));
        return (r.Subscriptions ?? []).filter((x) => x.Protocol === "email").map((x) => x.SubscriptionArn ?? "");
      },
    }));
  }
  return checks;
}

export const handler = async (event: LambdaEvent, context: LambdaContext) => (await (ready ??= init().catch((e) => { ready = undefined; throw e; })))(event, context);
