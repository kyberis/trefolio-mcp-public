import { describe, it, expect } from "vitest";
// @ts-expect-error plain ESM script without types
import { PARAMS, planSecrets, putInput } from "../aws-secrets.mjs";

describe("aws-secrets plan", () => {
  it("covers every secret the prod config requires, with the right SSM types", () => {
    const byName = Object.fromEntries(PARAMS.map((p: any) => [p.name, p]));
    for (const n of ["L402_ROOT_KEY", "ADMIN_PASSWORD", "SESSION_SECRET", "IP_HASH_SALT", "ORIGIN_VERIFY", "PHOENIXD_URL", "PHOENIXD_PASSWORD", "CF_ACCESS_CLIENT_ID", "CF_ACCESS_CLIENT_SECRET"]) {
      expect(byName[n], n).toBeDefined();
    }
    // CloudFormation can only resolve plain String parameters into the CloudFront origin header.
    expect(byName.ORIGIN_VERIFY.type).toBe("String");
    expect(PARAMS.filter((p: any) => p.name !== "ORIGIN_VERIFY").every((p: any) => p.type === "SecureString")).toBe(true);
  });
  it("never regenerates an existing random secret, and asks for missing operator values", () => {
    const steps = planSecrets(new Set(["L402_ROOT_KEY", "ADMIN_PASSWORD"]));
    const step = (n: string) => steps.find((s: any) => s.name === n);
    expect(step("L402_ROOT_KEY").action).toBe("keep");
    expect(step("SESSION_SECRET").action).toBe("generate");
    expect(step("ADMIN_PASSWORD").action).toBe("prompt-optional");
    expect(step("PHOENIXD_PASSWORD").action).toBe("prompt");
  });
  it("builds put-parameter input under the prefix without putting the value on the command line", () => {
    const i = putInput("/trefolio-mcp/prod/", { name: "ORIGIN_VERIFY", type: "String" }, "v");
    expect(i).toEqual({ Name: "/trefolio-mcp/prod/ORIGIN_VERIFY", Type: "String", Value: "v", Overwrite: true });
  });
});
