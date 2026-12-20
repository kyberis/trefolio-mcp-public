import { describe, it, expect } from "vitest";
import { App } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { DeployStack } from "../lib/deploy-stack.ts";

const t = Template.fromStack(new DeployStack(new App(), "TrefolioMcpDeploy", {
  env: { account: "123456789012", region: "eu-west-1" },
  githubRepo: "kyberis/trefolio-mcp",
  githubSubject: "kyberis@2781294/trefolio-mcp@1503716256",
  branch: "main",
}));
const res = (type: string) => Object.values(t.toJSON().Resources as Record<string, any>).filter((r) => r.Type === type);

describe("GitHub Actions deploy role (OIDC)", () => {
  it("trusts only GitHub's OIDC issuer for sts.amazonaws.com", () => {
    const [p] = res("AWS::IAM::OIDCProvider");
    expect(p.Properties.Url).toBe("https://token.actions.githubusercontent.com");
    expect(p.Properties.ClientIdList).toEqual(["sts.amazonaws.com"]);
  });
  it("can only be assumed by workflows on main of this repo, for at most one hour", () => {
    const [role] = res("AWS::IAM::Role");
    expect(role.Properties.MaxSessionDuration).toBe(3600);
    const [stmt] = role.Properties.AssumeRolePolicyDocument.Statement;
    expect(stmt.Action).toBe("sts:AssumeRoleWithWebIdentity");
    expect(stmt.Condition).toEqual({
      StringEquals: {
        "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
        // The repo uses immutable OIDC subjects (owner@id/repo@id): a recreated repo with the same name gets no access.
        "token.actions.githubusercontent.com:sub": "repo:kyberis@2781294/trefolio-mcp@1503716256:ref:refs/heads/main",
      },
    });
  });
  it("may only assume the CDK bootstrap roles, nothing else", () => {
    const stmts = res("AWS::IAM::Policy").flatMap((p) => p.Properties.PolicyDocument.Statement);
    expect(stmts).toHaveLength(1);
    expect(stmts[0].Action).toBe("sts:AssumeRole");
    expect(JSON.stringify(stmts[0].Resource)).toContain(":role/cdk-hnb659fds-*");
    expect(res("AWS::IAM::Role")[0].Properties.ManagedPolicyArns).toBeUndefined();
  });
});
