import { SSMClient, GetParametersCommand } from "@aws-sdk/client-ssm";

export interface Config {
  l402RootKey: string;
  adminPassword: string;
  sessionSecret: string;
  ipHashSalt: string;
  resendApiKey?: string;
  dynamo: { table: string; endpoint?: string; region: string };
  lightning: { backend: "lnd" | "phoenixd" | "fake"; url: string; macaroonPath?: string; tlsCertPath?: string; phoenixdPassword?: string };
  publicBaseUrl: string;
  backendBaseUrl: string;
  /** Local debugging: store full request/response of each call for 24 h. Refused in prod. */
  captureBodies: boolean;
}

type Env = Record<string, string | undefined>;
export type SsmReader = (names: string[]) => Promise<Record<string, string>>;

const SECRETS = ["L402_ROOT_KEY", "ADMIN_PASSWORD", "SESSION_SECRET", "IP_HASH_SALT", "PHOENIXD_PASSWORD", "RESEND_API_KEY"] as const;
const REQUIRED = ["L402_ROOT_KEY", "ADMIN_PASSWORD", "SESSION_SECRET", "IP_HASH_SALT"] as const;

export function defaultSsmReader(prefix: string): SsmReader {
  const ssm = new SSMClient({});
  return async (names) => {
    const r = await ssm.send(new GetParametersCommand({ Names: names.map((n) => `${prefix}${n}`), WithDecryption: true }));
    return Object.fromEntries((r.Parameters ?? []).map((p) => [p.Name!.slice(prefix.length), p.Value ?? ""]));
  };
}

/** Secrets come from SSM (prod, SECRETS_SOURCE=ssm) or env (local). Fails fast if a required one is missing. */
export async function loadConfig(env: Env, ssm?: SsmReader): Promise<Config> {
  let secrets: Record<string, string | undefined> = env;
  if (env.SECRETS_SOURCE === "ssm") {
    const reader = ssm ?? defaultSsmReader(env.SSM_PREFIX ?? "/trefolio-mcp/prod/");
    secrets = { ...env, ...(await reader([...SECRETS])) };
  }
  const captureBodies = env.CAPTURE_BODIES === "true";
  if (captureBodies && env.SECRETS_SOURCE === "ssm") {
    throw new Error("CAPTURE_BODIES=true is only allowed in local development (privacy: tax inputs are never stored in prod)");
  }
  const missing = REQUIRED.filter((k) => !secrets[k]);
  if (missing.length) throw new Error(`Missing required secrets: ${missing.join(", ")}`);
  const backend = (env.LIGHTNING_BACKEND ?? "lnd") as Config["lightning"]["backend"];
  return {
    l402RootKey: secrets.L402_ROOT_KEY!,
    adminPassword: secrets.ADMIN_PASSWORD!,
    sessionSecret: secrets.SESSION_SECRET!,
    ipHashSalt: secrets.IP_HASH_SALT!,
    resendApiKey: secrets.RESEND_API_KEY || undefined,
    dynamo: { table: env.DYNAMODB_TABLE ?? "trefolio-mcp", endpoint: env.DYNAMODB_ENDPOINT || undefined, region: env.AWS_REGION ?? "eu-west-1" },
    lightning: backend === "phoenixd"
      ? { backend, url: env.PHOENIXD_URL ?? secrets.PHOENIXD_URL ?? "", phoenixdPassword: secrets.PHOENIXD_PASSWORD }
      : { backend, url: env.LND_REST_URL ?? "", macaroonPath: env.LND_MACAROON_PATH, tlsCertPath: env.LND_TLS_CERT_PATH },
    publicBaseUrl: env.PUBLIC_BASE_URL ?? "https://mcp.trefolio.com",
    backendBaseUrl: env.BACKEND_BASE_URL ?? "https://backend.trefolio.com",
    captureBodies,
  };
}
