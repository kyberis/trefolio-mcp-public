import type { App } from "aws-cdk-lib";
import { CertsStack } from "./certs-stack.ts";
import { DeployStack } from "./deploy-stack.ts";
import { PlatformStack } from "./platform-stack.ts";

export interface AppOptions {
  account: string;
  region: string;
  domain: string;
  ssmPrefix: string;
  alertEmail: string;
  distDir: string;
  reservedConcurrency?: number;
  originVersion?: string;
  githubRepo?: string;
  githubSubject?: string;
}

export function buildApp(app: App, o: AppOptions) {
  if (!o.alertEmail) throw new Error("alertEmail is required: cdk deploy -c alertEmail=you@example.com (not committed)");
  const certs = new CertsStack(app, "TrefolioMcpCerts", {
    env: { account: o.account, region: "us-east-1" },
    crossRegionReferences: true,
    domain: o.domain,
  });
  const platform = new PlatformStack(app, "TrefolioMcp", {
    env: { account: o.account, region: o.region },
    crossRegionReferences: true,
    domain: o.domain,
    ssmPrefix: o.ssmPrefix,
    alertEmail: o.alertEmail,
    distDir: o.distDir,
    certificate: certs.certificate,
    restoreWwwAuth: certs.restoreWwwAuth,
    reservedConcurrency: o.reservedConcurrency,
    originVersion: o.originVersion,
  });
  platform.addDependency(certs);
  const deploy = new DeployStack(app, "TrefolioMcpDeploy", {
    env: { account: o.account, region: o.region },
    githubRepo: o.githubRepo ?? "kyberis/trefolio-mcp",
    // gh api repos/OWNER/REPO/actions/oidc/customization/sub -> sub_claim_prefix without "repo:"
    githubSubject: o.githubSubject ?? "kyberis@2781294/trefolio-mcp@1503716256",
    branch: "main",
  });
  return { certs, platform, deploy };
}
