import { describe, it, expect, beforeAll } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { App } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { buildApp } from "../lib/app.ts";
import { KILL_SWITCH_FN } from "../lib/platform-stack.ts";
import { RESTORE_WWW_AUTH_EDGE } from "../lib/certs-stack.ts";

const ENV = { account: "123456789012", region: "eu-west-1" };

function fakeDist() {
  const d = mkdtempSync(join(tmpdir(), "tmcp-dist-"));
  for (const app of ["orchestrator", "backend"]) {
    mkdirSync(join(d, app));
    writeFileSync(join(d, app, "index.mjs"), "export const handler = async () => ({ statusCode: 200 });");
  }
  return d;
}

let t: Template;
let certs: Template;
beforeAll(() => {
  const app = new App();
  const s = buildApp(app, { account: ENV.account, region: ENV.region, domain: "trefolio.com", ssmPrefix: "/trefolio-mcp/prod/", alertEmail: "ops@example.com", distDir: fakeDist() });
  t = Template.fromStack(s.platform);
  certs = Template.fromStack(s.certs);
});

const resources = (tpl: Template) => Object.entries(tpl.toJSON().Resources as Record<string, { Type: string; Properties?: any }>);
const ours = () => resources(t).filter(([, r]) => r.Type === "AWS::Lambda::Function" && r.Properties?.Handler === "index.handler" && r.Properties?.Runtime === "nodejs22.x" && !r.Properties?.Code?.ZipFile);

const budget = (name: string) => resources(t).find(([, r]) => r.Type === "AWS::Budgets::Budget" && r.Properties.Budget.BudgetName === name)![1].Properties;

describe("free-tier guardrails", () => {
  it("DynamoDB is provisioned 20/20 with TTL, retained and deletion-protected", () => {
    t.resourceCountIs("AWS::DynamoDB::Table", 1);
    t.hasResource("AWS::DynamoDB::Table", {
      DeletionPolicy: "Retain",
      Properties: {
        TableName: "trefolio-mcp",
        KeySchema: [{ AttributeName: "pk", KeyType: "HASH" }, { AttributeName: "sk", KeyType: "RANGE" }],
        ProvisionedThroughput: { ReadCapacityUnits: 20, WriteCapacityUnits: 20 },
        TimeToLiveSpecification: { AttributeName: "ttl", Enabled: true },
        DeletionProtectionEnabled: true,
      },
    });
    for (const [, r] of resources(t).filter(([, r]) => r.Type === "AWS::DynamoDB::Table")) {
      expect(r.Properties.BillingMode).not.toBe("PAY_PER_REQUEST");
      expect(r.Properties.PointInTimeRecoverySpecification?.PointInTimeRecoveryEnabled ?? false).toBe(false);
    }
  });
  it("has no paid-by-the-hour or forbidden resources", () => {
    const forbidden = /^AWS::(EC2::NatGateway|SecretsManager::Secret|ApiGateway::|ApiGatewayV2::|EC2::VPC$|ElasticLoadBalancingV2::)/;
    for (const tpl of [t, certs]) for (const [id, r] of resources(tpl)) expect(r.Type, id).not.toMatch(forbidden);
  });
  it("every declared log group keeps 7 days", () => {
    const groups = resources(t).filter(([, r]) => r.Type === "AWS::Logs::LogGroup");
    expect(groups.length).toBeGreaterThanOrEqual(2);
    for (const [, r] of groups) expect(r.Properties.RetentionInDays).toBe(7);
  });
  it("monthly budget alerts at 1 and 5 USD to the alert email", () => {
    const b = budget("trefolio-mcp-monthly");
    expect(b.Budget.BudgetType).toBe("COST");
    expect(b.Budget.BudgetName).toBe("trefolio-mcp-monthly");
    expect(b.NotificationsWithSubscribers.map((n: any) => n.Notification.Threshold).sort()).toEqual([1, 5]);
    for (const n of b.NotificationsWithSubscribers) {
      expect(n.Notification.ThresholdType).toBe("ABSOLUTE_VALUE");
      expect(n.Subscribers).toEqual([{ SubscriptionType: "EMAIL", Address: "ops@example.com" }]);
    }
  });
});

describe("payment alert", () => {
  it("turns the orchestrator's payment log line into a metric and emails on the first one", () => {
    const filters = resources(t).filter(([, r]) => r.Type === "AWS::Logs::MetricFilter");
    expect(filters).toHaveLength(1);
    const f = filters[0][1].Properties;
    expect(f.FilterPattern).toBe('{ $.event = "payment" }');
    expect(JSON.stringify(f.LogGroupName)).toContain("orchestratorLogs");
    expect(f.MetricTransformations[0]).toMatchObject({ MetricNamespace: "TrefolioMcp", MetricName: "PaymentsSats", MetricValue: "$.sats" });
    const alarm = resources(t).find(([, r]) => r.Type === "AWS::CloudWatch::Alarm" && r.Properties.MetricName === "PaymentsSats")![1].Properties;
    expect(alarm).toMatchObject({ Namespace: "TrefolioMcp", Statistic: "SampleCount", Threshold: 1, ComparisonOperator: "GreaterThanOrEqualToThreshold", Period: 300, TreatMissingData: "notBreaching" });
    expect(JSON.stringify(alarm.AlarmActions)).toContain("Alarms");
  });
});

describe("payment email per payment", () => {
  it("orchestrator gets the Alarms topic ARN and may publish only to it; backend may not", () => {
    const fns = resources(t).filter(([, r]) => r.Type === "AWS::Lambda::Function" && r.Properties?.Environment?.Variables?.DYNAMODB_TABLE);
    const orch = fns.find(([id]) => id.startsWith("orchestratorFn"))![1].Properties;
    const back = fns.find(([id]) => id.startsWith("backendFn"))![1].Properties;
    expect(JSON.stringify(orch.Environment.Variables.PAYMENTS_TOPIC_ARN)).toContain("Alarms");
    expect(back.Environment.Variables.PAYMENTS_TOPIC_ARN).toBeUndefined();
    const pubs = resources(t).filter(([, r]) => r.Type === "AWS::IAM::Policy").flatMap(([, r]) => r.Properties.PolicyDocument.Statement.map((st: any) => ({ roles: JSON.stringify(r.Properties.Roles), st })))
      .filter(({ st }) => [st.Action].flat().includes("sns:Publish"));
    expect(pubs).toHaveLength(1);
    expect(pubs[0].roles).toContain("orchestratorFn");
    expect(JSON.stringify(pubs[0].st.Resource)).toContain("Alarms");
  });
});

describe("backend status page permissions", () => {
  it("backend may only read concurrency, alarm states and the alerts topic subscriptions, scoped to this stack", () => {
    const back = resources(t).find(([id, r]) => r.Type === "AWS::Lambda::Function" && id.startsWith("backendFn"))![1].Properties;
    expect(back.Environment.Variables.ORCHESTRATOR_FN).toBeDefined();
    expect(back.Environment.Variables.ALARMS_TOPIC_ARN).toBeDefined();
    const sts = resources(t).filter(([id, r]) => r.Type === "AWS::IAM::Policy" && id.startsWith("backendFn")).flatMap(([, r]) => r.Properties.PolicyDocument.Statement);
    const by = (a: string) => sts.find((st: any) => [st.Action].flat().includes(a));
    expect(JSON.stringify(by("lambda:GetFunctionConcurrency").Resource)).toContain("orchestratorFn");
    expect(JSON.stringify(by("cloudwatch:DescribeAlarms").Resource)).toContain(":alarm:TrefolioMcp-*");
    expect(JSON.stringify(by("sns:ListSubscriptionsByTopic").Resource)).toContain("Alarms");
    for (const st of sts) expect(st.Resource).not.toBe("*");
  });
});

describe("cost kill switch", () => {
  const killFn = () => resources(t).find(([, r]) => r.Type === "AWS::Lambda::Function" && r.Properties?.Code?.ZipFile?.includes("PutFunctionConcurrency"));
  it("at 10 USD of actual monthly spend the budget emails and publishes to the kill-switch topic", () => {
    // A separate budget: changing the notifications of an existing one makes CloudFormation replace it,
    // and the replacement fails on the duplicate name.
    const b = budget("trefolio-mcp-kill-switch");
    expect(b.NotificationsWithSubscribers).toHaveLength(1);
    const kill = b.NotificationsWithSubscribers[0];
    expect(kill.Notification.Threshold).toBe(10);
    expect(kill.Notification).toMatchObject({ NotificationType: "ACTUAL", ComparisonOperator: "GREATER_THAN" });
    expect(kill.Subscribers.map((x: any) => x.SubscriptionType).sort()).toEqual(["EMAIL", "SNS"]);
    const topics = resources(t).filter(([, r]) => r.Type === "AWS::SNS::TopicPolicy");
    const doc = JSON.stringify(topics.map(([, r]) => r.Properties.PolicyDocument));
    expect(doc).toContain("budgets.amazonaws.com");
    expect(doc).toContain("aws:SourceAccount");
  });
  it("the kill-switch Lambda may only set concurrency on our two functions", () => {
    const [id] = killFn()!;
    const role = resources(t).find(([, r]) => r.Type === "AWS::Lambda::Function" && r === killFn()![1])![1].Properties.Role["Fn::GetAtt"][0];
    const pols = resources(t).filter(([, r]) => r.Type === "AWS::IAM::Policy" && r.Properties.Roles.some((x: any) => x.Ref === role));
    const stmts = pols.flatMap(([, r]) => r.Properties.PolicyDocument.Statement);
    expect(stmts.map((s: any) => s.Action)).toEqual(["lambda:PutFunctionConcurrency"]);
    const targets = JSON.stringify(stmts[0].Resource);
    for (const [fid] of ours()) expect(targets).toContain(fid);
    expect(id).toBeTruthy();
    const subs = resources(t).filter(([, r]) => r.Type === "AWS::SNS::Subscription" && r.Properties.Protocol === "lambda");
    expect(subs.length).toBe(1);
  });
  it("the kill-switch handler sets reserved concurrency 0 on every configured function", async () => {
    const sent: any[] = [];
    class PutFunctionConcurrencyCommand { constructor(public input: any) {} }
    class LambdaClient { async send(c: any) { sent.push(c.input); } }
    const fakeRequire = (m: string) => { expect(m).toBe("@aws-sdk/client-lambda"); return { LambdaClient, PutFunctionConcurrencyCommand }; };
    const mod: any = { exports: {} };
    new Function("require", "module", "exports", "process", KILL_SWITCH_FN)(fakeRequire, mod, mod.exports, { env: { FUNCTION_NAMES: "a,b" } });
    await mod.exports.handler({});
    expect(sent).toEqual([{ FunctionName: "a", ReservedConcurrentExecutions: 0 }, { FunctionName: "b", ReservedConcurrentExecutions: 0 }]);
  });
  it("invocation spikes alarm by email within minutes", () => {
    const alarms = resources(t).filter(([, r]) => r.Type === "AWS::CloudWatch::Alarm" && r.Properties.MetricName === "Invocations");
    expect(alarms.length).toBe(2);
    for (const [, a] of alarms) { expect(a.Properties.Period).toBe(300); expect(a.Properties.AlarmActions.length).toBe(1); }
  });
});

describe("lambdas", () => {
  it("two arm64 Node 22 functions, 512 MB, 30 s, prod config from SSM, no capture", () => {
    expect(ours().length).toBe(2);
    for (const [, r] of ours()) {
      const p = r.Properties;
      expect(p.Architectures).toEqual(["arm64"]);
      expect(p.MemorySize).toBe(512);
      expect(p.Timeout).toBe(30);
      const env = p.Environment.Variables;
      expect(env).toMatchObject({ SECRETS_SOURCE: "ssm", SSM_PREFIX: "/trefolio-mcp/prod/", LIGHTNING_BACKEND: "phoenixd", PUBLIC_BASE_URL: "https://mcp.trefolio.com", BACKEND_BASE_URL: "https://backend.trefolio.com" });
      expect(Object.keys(env)).not.toContain("CAPTURE_BODIES");
      expect(Object.keys(env)).not.toContain("ORIGIN_VERIFY");
      expect(p.LoggingConfig?.LogGroup).toBeDefined();
    }
  });
  it("function URLs are public (origin secret checked in code) and BUFFERED", () => {
    const urls = resources(t).filter(([, r]) => r.Type === "AWS::Lambda::Url");
    expect(urls.length).toBe(2);
    for (const [, r] of urls) {
      expect(r.Properties.AuthType).toBe("NONE");
      expect(r.Properties.InvokeMode).toBe("BUFFERED");
    }
  });
  it("may only read SSM under the prefix", () => {
    const json = JSON.stringify(resources(t).filter(([, r]) => r.Type === "AWS::IAM::Policy"));
    expect(json).toContain("ssm:GetParameters");
    expect(json).toContain("parameter/trefolio-mcp/prod/*");
    expect(json).not.toMatch(/"Action":"ssm:\*"|"Resource":"\*"[^}]*ssm/);
  });
});

describe("cloudfront", () => {
  it("two distributions with our domains, the origin secret header and the viewer-IP function", () => {
    const dists = resources(t).filter(([, r]) => r.Type === "AWS::CloudFront::Distribution");
    expect(dists.length).toBe(2);
    const aliases = dists.flatMap(([, r]) => r.Properties.DistributionConfig.Aliases).sort();
    expect(aliases).toEqual(["backend.trefolio.com", "mcp.trefolio.com"]);
    for (const [, r] of dists) {
      const c = r.Properties.DistributionConfig;
      expect(c.Origins[0].OriginCustomHeaders.map((h: any) => h.HeaderName)).toContain("x-origin-verify");
      expect(c.DefaultCacheBehavior.FunctionAssociations[0].EventType).toBe("viewer-request");
      expect(c.DefaultCacheBehavior.AllowedMethods).toContain("POST");
      expect(c.DefaultCacheBehavior.ViewerProtocolPolicy).toBe("redirect-to-https");
      expect(c.PriceClass).toBe("PriceClass_100");
    }
  });
  it("orchestrator forwards Authorization (L402 / Bearer) by keying the cache on it; backend never caches", () => {
    const policies = resources(t).filter(([, r]) => r.Type === "AWS::CloudFront::CachePolicy");
    expect(policies.length).toBe(1);
    const c = policies[0][1].Properties.CachePolicyConfig;
    expect(c.ParametersInCacheKeyAndForwardedToOrigin.HeadersConfig).toEqual({ HeaderBehavior: "whitelist", Headers: ["authorization"] });
    expect([c.MinTTL, c.DefaultTTL, c.MaxTTL]).toEqual([0, 0, 1]);
    const dists = resources(t).filter(([, r]) => r.Type === "AWS::CloudFront::Distribution").map(([, r]) => r.Properties.DistributionConfig);
    const mcp = dists.find((d) => d.Aliases[0] === "mcp.trefolio.com")!;
    const backend = dists.find((d) => d.Aliases[0] === "backend.trefolio.com")!;
    expect(mcp.DefaultCacheBehavior.CachePolicyId).toEqual({ Ref: policies[0][0] });
    expect(backend.DefaultCacheBehavior.CachePolicyId).toBe("4135ea2d-6df8-44a3-9df3-4b5a84be39ad"); // CachingDisabled
  });
  it("the viewer function overwrites x-trefolio-viewer-ip with the real viewer IP", () => {
    const fn = resources(t).find(([, r]) => r.Type === "AWS::CloudFront::Function" && r.Properties.FunctionCode.includes("event.viewer.ip"))![1].Properties;
    expect(fn.FunctionCode).toContain("event.viewer.ip");
    expect(fn.FunctionCode).toContain("x-trefolio-viewer-ip");
    expect(fn.FunctionConfig.Runtime).toBe("cloudfront-js-2.0");
  });
  // CloudFront never runs viewer-response functions when the origin answers >= 400 (our 402), so this must be Lambda@Edge origin-response.
  it("orchestrator restores WWW-Authenticate with a Lambda@Edge origin-response function", () => {
    const dists = resources(t).filter(([, r]) => r.Type === "AWS::CloudFront::Distribution").map(([, r]) => r.Properties.DistributionConfig);
    const mcp = dists.find((d) => d.Aliases[0] === "mcp.trefolio.com")!;
    const backend = dists.find((d) => d.Aliases[0] === "backend.trefolio.com")!;
    expect(mcp.DefaultCacheBehavior.FunctionAssociations.map((a: any) => a.EventType)).toEqual(["viewer-request"]);
    expect(mcp.DefaultCacheBehavior.LambdaFunctionAssociations.map((a: any) => a.EventType)).toEqual(["origin-response"]);
    expect(backend.DefaultCacheBehavior.LambdaFunctionAssociations).toBeUndefined();
    expect(resources(t).some(([, r]) => r.Type === "AWS::CloudFront::Function" && String(r.Properties?.FunctionCode).includes("remapped"))).toBe(false);
  });
  it("the edge function lives in us-east-1, cannot write logs, and trusts only Lambda and Lambda@Edge", () => {
    const fns = resources(certs).filter(([, r]) => r.Type === "AWS::Lambda::Function" && r.Properties?.Code?.ZipFile === RESTORE_WWW_AUTH_EDGE);
    expect(fns).toHaveLength(1);
    const fn = fns[0][1].Properties;
    expect(fn.MemorySize).toBe(128);
    certs.resourceCountIs("AWS::Lambda::Version", 1);
    const [roleId, roleRes] = resources(certs).find(([id]) => id === fn.Role["Fn::GetAtt"][0])!;
    const role = roleRes.Properties;
    expect(role.AssumeRolePolicyDocument.Statement.flatMap((s: any) => [s.Principal.Service].flat()).sort()).toEqual(["edgelambda.amazonaws.com", "lambda.amazonaws.com"]);
    expect(role.ManagedPolicyArns ?? []).toEqual([]);
    expect(role.Policies ?? []).toEqual([]);
    const attached = resources(certs).filter(([, r]) => r.Type === "AWS::IAM::Policy" && JSON.stringify(r.Properties.Roles).includes(roleId));
    expect(attached).toEqual([]);
  });
  it("the edge handler copies the remapped header back and drops the remapped one", async () => {
    const mod = { exports: {} as any };
    new Function("exports", "module", RESTORE_WWW_AUTH_EDGE)(mod.exports, mod);
    const ev = (headers: any) => ({ Records: [{ cf: { response: { status: "402", headers } } }] });
    const res = await mod.exports.handler(ev({ "x-amzn-remapped-www-authenticate": [{ key: "x-amzn-Remapped-WWW-Authenticate", value: 'L402 macaroon="m", invoice="lnbc1"' }] }));
    expect(res.headers["www-authenticate"]).toEqual([{ key: "WWW-Authenticate", value: 'L402 macaroon="m", invoice="lnbc1"' }]);
    expect(res.headers["x-amzn-remapped-www-authenticate"]).toBeUndefined();
    const plain = await mod.exports.handler(ev({ "content-type": [{ key: "Content-Type", value: "application/json" }] }));
    expect(plain.headers).toEqual({ "content-type": [{ key: "Content-Type", value: "application/json" }] });
  });
  it("one DNS-validated certificate in us-east-1 for both hosts", () => {
    certs.hasResourceProperties("AWS::CertificateManager::Certificate", {
      DomainName: "mcp.trefolio.com",
      SubjectAlternativeNames: ["backend.trefolio.com"],
      ValidationMethod: "DNS",
    });
  });
  it("outputs the CNAME targets with the DNS-only warning", () => {
    const outs = JSON.stringify(t.toJSON().Outputs);
    expect(outs).toContain("DNS only");
  });
});

describe("app wiring", () => {
  it("refuses to synth without an alert email", () => {
    expect(() => buildApp(new App(), { account: ENV.account, region: ENV.region, domain: "trefolio.com", ssmPrefix: "/trefolio-mcp/prod/", alertEmail: "", distDir: fakeDist() })).toThrow(/alertEmail/);
  });
});
