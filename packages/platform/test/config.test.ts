import { describe, it, expect } from "vitest";
import { loadConfig } from "../src/index.ts";

const env = {
  L402_ROOT_KEY: "k".repeat(32), ADMIN_PASSWORD: "pw", SESSION_SECRET: "s".repeat(32), IP_HASH_SALT: "salt",
  DYNAMODB_TABLE: "trefolio-mcp", LIGHTNING_BACKEND: "lnd", LND_REST_URL: "https://lnd:8080",
  LND_MACAROON_PATH: "/m", LND_TLS_CERT_PATH: "/c", PUBLIC_BASE_URL: "https://mcp.trefolio.localhost",
};

describe("loadConfig", () => {
  it("reads secrets and config from env", async () => {
    const c = await loadConfig(env);
    expect(c.l402RootKey).toBe("k".repeat(32));
    expect(c.lightning).toEqual({ backend: "lnd", url: "https://lnd:8080", macaroonPath: "/m", tlsCertPath: "/c" });
    expect(c.publicBaseUrl).toBe("https://mcp.trefolio.localhost");
  });
  it("fails fast when a required secret is missing", async () => {
    const { L402_ROOT_KEY: _drop, ...rest } = env;
    await expect(loadConfig(rest)).rejects.toThrow(/L402_ROOT_KEY/);
  });
  it("enables body capture only outside prod", async () => {
    expect((await loadConfig(env)).captureBodies).toBe(false);
    expect((await loadConfig({ ...env, CAPTURE_BODIES: "true" })).captureBodies).toBe(true);
    const ssm = async (names: string[]) => Object.fromEntries(names.map((n) => [n, `ssm-${n}`]));
    await expect(loadConfig({ ...env, CAPTURE_BODIES: "true", SECRETS_SOURCE: "ssm" }, ssm)).rejects.toThrow(/CAPTURE_BODIES/);
  });

  it("reads secrets from SSM when SECRETS_SOURCE=ssm", async () => {
    const { L402_ROOT_KEY: _a, ADMIN_PASSWORD: _b, SESSION_SECRET: _c, IP_HASH_SALT: _d, ...rest } = env;
    const ssm = async (names: string[]) => Object.fromEntries(names.map((n) => [n, `ssm-${n}`]));
    const c = await loadConfig({ ...rest, SECRETS_SOURCE: "ssm", SSM_PREFIX: "/trefolio-mcp/prod/" }, ssm);
    expect(c.adminPassword).toBe("ssm-ADMIN_PASSWORD");
  });
});
