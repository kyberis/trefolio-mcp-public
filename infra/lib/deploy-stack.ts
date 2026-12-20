import { CfnOutput, Duration, Stack, type StackProps } from "aws-cdk-lib";
import * as iam from "aws-cdk-lib/aws-iam";
import type { Construct } from "constructs";

export interface DeployProps extends StackProps {
  /** owner/name of the GitHub repo whose workflows may deploy. */
  githubRepo: string;
  /** OIDC subject of the repo: owner@ownerId/repo@repoId (the repo uses immutable subjects). */
  githubSubject: string;
  /** Only workflows running on this branch may assume the role. */
  branch: string;
}

/**
 * GitHub Actions deploys through OIDC (no stored AWS keys). The role can only assume the
 * CDK bootstrap roles; CloudFormation does the rest with the bootstrap execution role.
 * Deployed by hand once (it creates IAM); CI deploys only TrefolioMcpCerts and TrefolioMcp.
 */
export class DeployStack extends Stack {
  constructor(scope: Construct, id: string, p: DeployProps) {
    super(scope, id, p);
    const issuer = "token.actions.githubusercontent.com";
    const provider = new iam.OidcProviderNative(this, "GitHubOidc", { url: `https://${issuer}`, clientIds: ["sts.amazonaws.com"] });
    const role = new iam.Role(this, "GitHubDeployRole", {
      roleName: "trefolio-mcp-github-deploy",
      description: `GitHub Actions deploy for ${p.githubRepo} on ${p.branch}`,
      maxSessionDuration: Duration.hours(1),
      assumedBy: new iam.WebIdentityPrincipal(provider.oidcProviderArn, {
        StringEquals: {
          [`${issuer}:aud`]: "sts.amazonaws.com",
          [`${issuer}:sub`]: `repo:${p.githubSubject}:ref:refs/heads/${p.branch}`,
        },
      }),
    });
    role.addToPolicy(new iam.PolicyStatement({
      actions: ["sts:AssumeRole"],
      resources: [`arn:${this.partition}:iam::${this.account}:role/cdk-hnb659fds-*`],
    }));
    new CfnOutput(this, "DeployRoleArn", { value: role.roleArn, description: "GitHub secret AWS_DEPLOY_ROLE_ARN" });
  }
}
