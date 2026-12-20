import { Duration, Stack, type StackProps } from "aws-cdk-lib";
import * as acm from "aws-cdk-lib/aws-certificatemanager";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import type { Construct } from "constructs";

/**
 * Lambda@Edge origin-response. Lambda Function URLs rename WWW-Authenticate to x-amzn-remapped-www-authenticate;
 * standard L402 clients need the original. A CloudFront Function cannot do this: CloudFront skips viewer-response
 * functions when the origin answers >= 400, and the L402 challenge is a 402.
 */
export const RESTORE_WWW_AUTH_EDGE = `exports.handler = async (event) => {
  const response = event.Records[0].cf.response;
  const remapped = response.headers["x-amzn-remapped-www-authenticate"];
  if (remapped) {
    response.headers["www-authenticate"] = remapped.map((h) => ({ key: "WWW-Authenticate", value: h.value }));
    delete response.headers["x-amzn-remapped-www-authenticate"];
  }
  return response;
};`;

/** us-east-1 only: CloudFront certificates and Lambda@Edge. DNS validation records are added by hand in Cloudflare. */
export class CertsStack extends Stack {
  readonly certificate: acm.ICertificate;
  readonly restoreWwwAuth: lambda.IVersion;
  constructor(scope: Construct, id: string, props: StackProps & { domain: string }) {
    super(scope, id, props);
    this.certificate = new acm.Certificate(this, "Cert", {
      domainName: `mcp.${props.domain}`,
      subjectAlternativeNames: [`backend.${props.domain}`],
      validation: acm.CertificateValidation.fromDns(),
    });
    // No permissions at all: the handler only edits headers, and without logs rights it leaves no log groups in edge regions.
    const role = new iam.Role(this, "RestoreWwwAuthRole", {
      assumedBy: new iam.CompositePrincipal(new iam.ServicePrincipal("lambda.amazonaws.com"), new iam.ServicePrincipal("edgelambda.amazonaws.com")),
      description: "Lambda@Edge restore WWW-Authenticate - no permissions",
    });
    const fn = new lambda.Function(this, "RestoreWwwAuth", {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "index.handler",
      code: lambda.Code.fromInline(RESTORE_WWW_AUTH_EDGE),
      memorySize: 128,
      timeout: Duration.seconds(3),
      role,
      description: "Origin-response: restore WWW-Authenticate for L402 clients",
    });
    this.restoreWwwAuth = fn.currentVersion;
  }
}
