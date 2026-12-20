import { ArnFormat, CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from "aws-cdk-lib";
import * as acm from "aws-cdk-lib/aws-certificatemanager";
import * as budgets from "aws-cdk-lib/aws-budgets";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as cw from "aws-cdk-lib/aws-cloudwatch";
import * as cwActions from "aws-cdk-lib/aws-cloudwatch-actions";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as logs from "aws-cdk-lib/aws-logs";
import * as sns from "aws-cdk-lib/aws-sns";
import * as subs from "aws-cdk-lib/aws-sns-subscriptions";
import * as ssm from "aws-cdk-lib/aws-ssm";
import type { Construct } from "constructs";
import { join } from "node:path";

export interface PlatformProps extends StackProps {
  domain: string;
  ssmPrefix: string;
  alertEmail: string;
  distDir: string;
  certificate: acm.ICertificate;
  /** Lambda@Edge version (us-east-1) that restores WWW-Authenticate on the orchestrator's responses. */
  restoreWwwAuth: lambda.IVersion;
  reservedConcurrency?: number;
  originVersion?: string;
}

/** Our viewer-request function: the only trusted source of the viewer IP (overwrites anything the client sent). */
const VIEWER_IP_FN = `function handler(event) {
  var request = event.request;
  request.headers["x-trefolio-viewer-ip"] = { value: event.viewer.ip };
  return request;
}`;

/** Cost kill switch: throttles our Lambdas to zero. Undo with `aws lambda delete-function-concurrency --function-name <fn>`. */
export const KILL_SWITCH_FN = `const { LambdaClient, PutFunctionConcurrencyCommand } = require("@aws-sdk/client-lambda");
const names = (process.env.FUNCTION_NAMES || "").split(",").filter(Boolean);
exports.handler = async () => {
  const client = new LambdaClient({});
  for (const name of names) await client.send(new PutFunctionConcurrencyCommand({ FunctionName: name, ReservedConcurrentExecutions: 0 }));
  console.log(JSON.stringify({ killSwitch: "fired", functions: names }));
  return { killed: names };
};`;

/** Monthly actual spend (USD) at which the kill switch takes the service down. */
const KILL_AT_USD = 10;

export class PlatformStack extends Stack {
  constructor(scope: Construct, id: string, p: PlatformProps) {
    super(scope, id, p);
    const mcpHost = `mcp.${p.domain}`;
    const backendHost = `backend.${p.domain}`;

    const table = new dynamodb.Table(this, "Table", {
      tableName: "trefolio-mcp",
      partitionKey: { name: "pk", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "sk", type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PROVISIONED,
      readCapacity: 20,
      writeCapacity: 20,
      timeToLiveAttribute: "ttl",
      removalPolicy: RemovalPolicy.RETAIN,
      deletionProtection: true,
    });

    const alarms = new sns.Topic(this, "Alarms");
    alarms.addSubscription(new subs.EmailSubscription(p.alertEmail));

    // String (not SecureString) so CloudFormation can resolve it into the CloudFront origin header.
    const originVerify = ssm.StringParameter.valueForStringParameter(this, `${p.ssmPrefix}ORIGIN_VERIFY`);
    const ssmArn = this.formatArn({ service: "ssm", resource: "parameter", resourceName: `${p.ssmPrefix.replace(/^\/|\/$/g, "")}/*` });
    const viewerIp = new cloudfront.Function(this, "ViewerIp", {
      code: cloudfront.FunctionCode.fromInline(VIEWER_IP_FN),
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      comment: "Sets x-trefolio-viewer-ip from the real viewer IP",
    });

    // CloudFront only forwards Authorization (L402 / Bearer credits) if it is part of the cache key.
    // TTLs 0/0/1: nothing is effectively cached; POST responses are never cached anyway.
    const withAuthorization = new cloudfront.CachePolicy(this, "AuthorizationPassThrough", {
      comment: "Forward Authorization to the origin; effectively no caching",
      minTtl: Duration.seconds(0),
      defaultTtl: Duration.seconds(0),
      maxTtl: Duration.seconds(1),
      headerBehavior: cloudfront.CacheHeaderBehavior.allowList("authorization"),
      queryStringBehavior: cloudfront.CacheQueryStringBehavior.none(),
      cookieBehavior: cloudfront.CacheCookieBehavior.none(),
    });

    const site = (name: "orchestrator" | "backend", host: string) => {
      const logGroup = new logs.LogGroup(this, `${name}Logs`, { retention: logs.RetentionDays.ONE_WEEK, removalPolicy: RemovalPolicy.DESTROY });
      const fn = new lambda.Function(this, `${name}Fn`, {
        runtime: lambda.Runtime.NODEJS_22_X,
        architecture: lambda.Architecture.ARM_64,
        handler: "index.handler",
        code: lambda.Code.fromAsset(join(p.distDir, name)),
        memorySize: 512,
        timeout: Duration.seconds(30),
        logGroup,
        ...(p.reservedConcurrency ? { reservedConcurrentExecutions: p.reservedConcurrency } : {}),
        environment: {
          SECRETS_SOURCE: "ssm",
          SSM_PREFIX: p.ssmPrefix,
          DYNAMODB_TABLE: table.tableName,
          LIGHTNING_BACKEND: "phoenixd",
          PUBLIC_BASE_URL: `https://${mcpHost}`,
          BACKEND_BASE_URL: `https://${backendHost}`,
          NODE_OPTIONS: "--enable-source-maps",
          // Bump with -c originVersion=N after rotating ORIGIN_VERIFY: forces fresh Lambda environments.
          ...(p.originVersion ? { ORIGIN_VERSION: p.originVersion } : {}),
          // One email per received payment (tool, amount, method only).
          ...(name === "orchestrator" ? { PAYMENTS_TOPIC_ARN: alarms.topicArn } : {}),
        },
      });
      if (name === "orchestrator") alarms.grantPublish(fn);
      table.grantReadWriteData(fn);
      fn.addToRolePolicy(new iam.PolicyStatement({ actions: ["ssm:GetParameters"], resources: [ssmArn] }));
      new cw.Alarm(this, `${name}Errors`, {
        metric: fn.metricErrors({ period: Duration.minutes(5) }),
        threshold: 5,
        evaluationPeriods: 1,
        treatMissingData: cw.TreatMissingData.NOT_BREACHING,
        alarmDescription: `${name}: 5+ Lambda errors in 5 minutes`,
      }).addAlarmAction(new cwActions.SnsAction(alarms));
      const spike = name === "orchestrator" ? 3000 : 600;
      new cw.Alarm(this, `${name}InvocationSpike`, {
        metric: fn.metricInvocations({ period: Duration.minutes(5), statistic: "Sum" }),
        threshold: spike,
        evaluationPeriods: 1,
        treatMissingData: cw.TreatMissingData.NOT_BREACHING,
        alarmDescription: `${name}: more than ${spike} invocations in 5 minutes (traffic spike, check costs)`,
      }).addAlarmAction(new cwActions.SnsAction(alarms));

      if (name === "orchestrator") {
        // The orchestrator logs {"event":"payment","tool","sats","method"} per received payment (never inputs).
        const payments = new logs.MetricFilter(this, "PaymentsFilter", {
          logGroup,
          filterPattern: logs.FilterPattern.stringValue("$.event", "=", "payment"),
          metricNamespace: "TrefolioMcp",
          metricName: "PaymentsSats",
          metricValue: "$.sats",
        });
        new cw.Alarm(this, "PaymentReceived", {
          metric: payments.metric({ period: Duration.minutes(5), statistic: "SampleCount" }),
          threshold: 1,
          comparisonOperator: cw.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
          evaluationPeriods: 1,
          treatMissingData: cw.TreatMissingData.NOT_BREACHING,
          alarmDescription: "Payment received (L402 or credits purchase). See backend Pagos.",
        }).addAlarmAction(new cwActions.SnsAction(alarms));
      }

      const url = fn.addFunctionUrl({ authType: lambda.FunctionUrlAuthType.NONE, invokeMode: lambda.InvokeMode.BUFFERED });
      const dist = new cloudfront.Distribution(this, `${name}Cdn`, {
        domainNames: [host],
        certificate: p.certificate,
        priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
        httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
        comment: host,
        defaultBehavior: {
          origin: new origins.FunctionUrlOrigin(url, { customHeaders: { "x-origin-verify": originVerify } }),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          // The backend never needs Authorization (cookie session) and must never be cached.
          cachePolicy: name === "orchestrator" ? withAuthorization : cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          functionAssociations: [{ function: viewerIp, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST }],
          // Only the orchestrator answers 402 with an L402 challenge.
          ...(name === "orchestrator" ? { edgeLambdas: [{ functionVersion: p.restoreWwwAuth, eventType: cloudfront.LambdaEdgeEventType.ORIGIN_RESPONSE }] } : {}),
        },
      });
      new CfnOutput(this, `${name}Cname`, {
        value: dist.distributionDomainName,
        description: `Cloudflare: CNAME ${host} -> this value, DNS only (grey cloud), never proxied`,
      });
      new CfnOutput(this, `${name}FunctionUrl`, { value: url.url, description: `Direct ${name} URL: must answer 403 (only CloudFront has the origin secret)` });
      return fn;
    };
    const fns = [site("orchestrator", mcpHost), site("backend", backendHost)];
    // Backend /status page: read-only checks, scoped to this stack (own function name comes from AWS_LAMBDA_FUNCTION_NAME).
    const [orchFn, backFn] = fns;
    backFn.addEnvironment("ORCHESTRATOR_FN", orchFn.functionName);
    backFn.addEnvironment("ALARMS_TOPIC_ARN", alarms.topicArn);
    backFn.addToRolePolicy(new iam.PolicyStatement({ actions: ["lambda:GetFunctionConcurrency"], resources: [
      // Own ARN by name pattern: referencing backFn.functionArn in its own policy is a dependency cycle.
      orchFn.functionArn, this.formatArn({ service: "lambda", resource: "function", resourceName: `${this.stackName}-backendFn*`, arnFormat: ArnFormat.COLON_RESOURCE_NAME }),
    ] }));
    backFn.addToRolePolicy(new iam.PolicyStatement({ actions: ["cloudwatch:DescribeAlarms"], resources: [this.formatArn({ service: "cloudwatch", resource: "alarm", resourceName: `${this.stackName}-*`, arnFormat: ArnFormat.COLON_RESOURCE_NAME })] }));
    backFn.addToRolePolicy(new iam.PolicyStatement({ actions: ["sns:ListSubscriptionsByTopic"], resources: [alarms.topicArn] }));

    // Budgets are evaluated about once a day: this caps a runaway month, it is not real-time.
    const killTopic = new sns.Topic(this, "CostKillSwitch");
    killTopic.addToResourcePolicy(new iam.PolicyStatement({
      principals: [new iam.ServicePrincipal("budgets.amazonaws.com")],
      actions: ["sns:Publish"],
      resources: [killTopic.topicArn],
      conditions: { StringEquals: { "aws:SourceAccount": this.account } },
    }));
    const killLogs = new logs.LogGroup(this, "killSwitchLogs", { retention: logs.RetentionDays.ONE_WEEK, removalPolicy: RemovalPolicy.DESTROY });
    const killFn = new lambda.Function(this, "killSwitchFn", {
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      handler: "index.handler",
      code: lambda.Code.fromInline(KILL_SWITCH_FN),
      memorySize: 128,
      timeout: Duration.seconds(30),
      logGroup: killLogs,
      environment: { FUNCTION_NAMES: fns.map((f) => f.functionName).join(",") },
    });
    killFn.addToRolePolicy(new iam.PolicyStatement({ actions: ["lambda:PutFunctionConcurrency"], resources: fns.map((f) => f.functionArn) }));
    killTopic.addSubscription(new subs.LambdaSubscription(killFn));

    new budgets.CfnBudget(this, "Budget", {
      budget: { budgetName: "trefolio-mcp-monthly", budgetType: "COST", timeUnit: "MONTHLY", budgetLimit: { amount: 5, unit: "USD" } },
      notificationsWithSubscribers: [1, 5].map((threshold) => ({
        notification: { notificationType: "ACTUAL", comparisonOperator: "GREATER_THAN", threshold, thresholdType: "ABSOLUTE_VALUE" },
        subscribers: [{ subscriptionType: "EMAIL", address: p.alertEmail }],
      })),
    });
    // Separate budget: editing the notifications of the one above would make CloudFormation replace it,
    // and the replacement fails on the duplicate name.
    const budget = new budgets.CfnBudget(this, "KillSwitchBudget", {
      budget: { budgetName: "trefolio-mcp-kill-switch", budgetType: "COST", timeUnit: "MONTHLY", budgetLimit: { amount: KILL_AT_USD, unit: "USD" } },
      notificationsWithSubscribers: [{
        notification: { notificationType: "ACTUAL", comparisonOperator: "GREATER_THAN", threshold: KILL_AT_USD, thresholdType: "ABSOLUTE_VALUE" },
        subscribers: [{ subscriptionType: "EMAIL", address: p.alertEmail }, { subscriptionType: "SNS", address: killTopic.topicArn }],
      }],
    });
    // Budgets validates the SNS topic policy at creation time.
    budget.node.addDependency(killTopic);
  }
}
