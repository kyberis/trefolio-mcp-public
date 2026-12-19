import { Stack, type StackProps } from "aws-cdk-lib";
import * as acm from "aws-cdk-lib/aws-certificatemanager";
import type { Construct } from "constructs";

/** CloudFront only accepts certificates from us-east-1. DNS validation records are added by hand in Cloudflare. */
export class CertsStack extends Stack {
  readonly certificate: acm.ICertificate;
  constructor(scope: Construct, id: string, props: StackProps & { domain: string }) {
    super(scope, id, props);
    this.certificate = new acm.Certificate(this, "Cert", {
      domainName: `mcp.${props.domain}`,
      subjectAlternativeNames: [`backend.${props.domain}`],
      validation: acm.CertificateValidation.fromDns(),
    });
  }
}
