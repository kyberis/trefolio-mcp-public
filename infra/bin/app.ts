import { App } from "aws-cdk-lib";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { buildApp } from "../lib/app.ts";

const app = new App();
const ctx = (k: string) => app.node.tryGetContext(k) as string | undefined;
const account = process.env.CDK_DEFAULT_ACCOUNT ?? ctx("account") ?? "000000000000";
buildApp(app, {
  account,
  region: ctx("region") ?? "eu-west-1",
  domain: ctx("domain") ?? "trefolio.com",
  ssmPrefix: ctx("ssmPrefix") ?? "/trefolio-mcp/prod/",
  alertEmail: ctx("alertEmail") ?? "",
  distDir: resolve(dirname(fileURLToPath(import.meta.url)), "../../dist"),
  reservedConcurrency: ctx("reservedConcurrency") ? Number(ctx("reservedConcurrency")) : undefined,
  originVersion: ctx("originVersion"),
  githubRepo: ctx("githubRepo"),
  githubSubject: ctx("githubSubject"),
});
