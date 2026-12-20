import { describe, it, expect } from "vitest";
import { loadConfig, readSsmInBatches } from "../src/index.ts";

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

  it("prod (ssm) requires ORIGIN_VERIFY, phoenixd with a Cloudflare Access token, and refuses the fake node", async () => {
    const all = async (names: string[]) => Object.fromEntries(names.map((n) => [n, `ssm-${n}`]));
    const prod = { ...env, SECRETS_SOURCE: "ssm", LIGHTNING_BACKEND: "phoenixd" };
    const c = await loadConfig(prod, all);
    expect(c.originVerify).toBe("ssm-ORIGIN_VERIFY");
    expect(c.lightning).toMatchObject({ backend: "phoenixd", url: "ssm-PHOENIXD_URL", phoenixdPassword: "ssm-PHOENIXD_PASSWORD", cfAccess: { clientId: "ssm-CF_ACCESS_CLIENT_ID", clientSecret: "ssm-CF_ACCESS_CLIENT_SECRET" } });
    const without = (drop: string) => async (names: string[]) => Object.fromEntries(names.filter((n) => n !== drop).map((n) => [n, `ssm-${n}`]));
    await expect(loadConfig(prod, without("ORIGIN_VERIFY"))).rejects.toThrow(/ORIGIN_VERIFY/);
    await expect(loadConfig(prod, without("CF_ACCESS_CLIENT_SECRET"))).rejects.toThrow(/CF_ACCESS_CLIENT_SECRET/);
    await expect(loadConfig({ ...prod, LIGHTNING_BACKEND: "fake" }, all)).rejects.toThrow(/fake/);
  });
  it("local: ORIGIN_VERIFY from env is optional", async () => {
    expect((await loadConfig(env)).originVerify).toBeUndefined();
    expect((await loadConfig({ ...env, ORIGIN_VERIFY: "abc" })).originVerify).toBe("abc");
  });

  it("reads secrets from SSM when SECRETS_SOURCE=ssm", async () => {
    const { L402_ROOT_KEY: _a, ADMIN_PASSWORD: _b, SESSION_SECRET: _c, IP_HASH_SALT: _d, ...rest } = env;
    const ssm = async (names: string[]) => Object.fromEntries(names.map((n) => [n, `ssm-${n}`]));
    const c = await loadConfig({ ...rest, SECRETS_SOURCE: "ssm", SSM_PREFIX: "/trefolio-mcp/prod/" }, ssm);
    expect(c.adminPassword).toBe("ssm-ADMIN_PASSWORD");
  });
});

describe("SSM reads", () => {
  it("asks SSM for at most 10 names per GetParameters call", async () => {
    const calls: string[][] = [];
    const names = Array.from({ length: 23 }, (_, i) => `N${i}`);
    const out = await readSsmInBatches(names, async (batch) => { calls.push(batch); return Object.fromEntries(batch.map((n) => [n, n.toLowerCase()])); });
    expect(calls.map((c) => c.length)).toEqual([10, 10, 3]);
    expect(out.N22).toBe("n22");
  });
});
