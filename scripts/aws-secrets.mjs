#!/usr/bin/env node
// Loads the production secrets into SSM Parameter Store. Never prints a value.
// Usage: npm run aws:secrets -- --profile trefolio [--region eu-west-1] [--prefix /trefolio-mcp/prod/] [--dry-run]
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

export const PARAMS = [
  { name: "L402_ROOT_KEY", type: "SecureString", source: "generate", help: "HMAC key for L402 macaroons" },
  { name: "SESSION_SECRET", type: "SecureString", source: "generate", help: "backend session cookie key" },
  { name: "IP_HASH_SALT", type: "SecureString", source: "generate", help: "salt for hashed client IPs" },
  // Plain String: CloudFormation resolves it into the CloudFront origin header (SecureString is not allowed there).
  { name: "ORIGIN_VERIFY", type: "String", source: "generate", help: "secret header only CloudFront sends" },
  { name: "ADMIN_PASSWORD", type: "SecureString", source: "prompt", help: "backend.trefolio.com login password" },
  { name: "PHOENIXD_URL", type: "SecureString", source: "prompt", help: "phoenixd URL through the tunnel", default: "https://ln.trefolio.com" },
  { name: "PHOENIXD_PASSWORD", type: "SecureString", source: "prompt", help: "http-password-limited-access from ~/.phoenix/phoenix.conf (NOT http-password)" },
  { name: "CF_ACCESS_CLIENT_ID", type: "SecureString", source: "prompt", help: "Cloudflare Access service token Client ID" },
  { name: "CF_ACCESS_CLIENT_SECRET", type: "SecureString", source: "prompt", help: "Cloudflare Access service token Client Secret" },
];

/** What to do for each parameter, given the names that already exist in SSM. */
export function planSecrets(existing) {
  return PARAMS.map((p) => {
    const exists = existing.has(p.name);
    const action = p.source === "generate" ? (exists ? "keep" : "generate") : exists ? "prompt-optional" : "prompt";
    return { ...p, action };
  });
}

export function putInput(prefix, p, value) {
  return { Name: `${prefix}${p.name}`, Type: p.type, Value: value, Overwrite: true };
}

function args(argv) {
  const o = { region: "eu-west-1", prefix: "/trefolio-mcp/prod/", dryRun: false, profile: undefined };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--profile") o.profile = argv[++i];
    else if (argv[i] === "--region") o.region = argv[++i];
    else if (argv[i] === "--prefix") o.prefix = argv[++i];
    else if (argv[i] === "--dry-run") o.dryRun = true;
  }
  return o;
}

function aws(o, cmd) {
  const base = ["--region", o.region, "--output", "json", ...(o.profile ? ["--profile", o.profile] : [])];
  return execFileSync("aws", [...cmd, ...base], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function existingNames(o) {
  const out = JSON.parse(aws(o, ["ssm", "get-parameters-by-path", "--path", o.prefix, "--query", "Parameters[].Name"]) || "[]") ?? [];
  return new Set(out.map((n) => n.slice(o.prefix.length)));
}

export function ask(question, { hidden }, input = process.stdin, output = process.stdout) {
  if (!hidden || !input.isTTY) {
    return new Promise((resolve) => {
      const rl = createInterface({ input, output });
      rl.question(question, (a) => { rl.close(); resolve(a.trim()); });
    });
  }
  // Raw mode: characters are read one by one and never echoed.
  return new Promise((resolve) => {
    output.write(question);
    let value = "";
    input.setRawMode(true);
    input.resume();
    input.setEncoding("utf8");
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") { done(); return; }
        if (ch === "\u0003") { input.setRawMode(false); output.write("\n"); process.exit(130); }
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else value += ch;
      }
    };
    const done = () => {
      input.off("data", onData);
      input.setRawMode(false);
      input.pause();
      output.write("\n");
      resolve(value.trim());
    };
    input.on("data", onData);
  });
}

function put(o, p, value) {
  // Value goes through a 0600 temp file, never on the command line (visible in `ps`).
  const dir = mkdtempSync(join(tmpdir(), "tmcp-ssm-"));
  const file = join(dir, "input.json");
  try {
    writeFileSync(file, JSON.stringify(putInput(o.prefix, p, value)), { mode: 0o600 });
    aws(o, ["ssm", "put-parameter", "--cli-input-json", `file://${file}`]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  const o = args(process.argv.slice(2));
  const existing = existingNames(o);
  console.log(`SSM ${o.prefix} in ${o.region}${o.profile ? ` (profile ${o.profile})` : ""}${o.dryRun ? " — dry run" : ""}`);
  for (const step of planSecrets(existing)) {
    let value;
    if (step.action === "keep") { console.log(`  = ${step.name}: exists, kept`); continue; }
    if (step.action === "generate") value = randomBytes(32).toString("hex");
    else {
      const hint = step.action === "prompt-optional" ? " [Enter = keep current]" : step.default ? ` [Enter = ${step.default}]` : "";
      const a = o.dryRun ? "" : await ask(`  ${step.name} — ${step.help}${hint}: `, { hidden: !step.default });
      if (!a && step.action === "prompt-optional") { console.log(`  = ${step.name}: kept`); continue; }
      value = a || step.default;
      if (!value && !o.dryRun) { console.error(`  ! ${step.name} is required`); process.exitCode = 1; return; }
    }
    if (o.dryRun) { console.log(`  ~ ${step.name}: would ${step.action === "generate" ? "generate" : "set"} (${step.type})`); continue; }
    put(o, step, value);
    console.log(`  + ${step.name}: ${step.action === "generate" ? "generated" : "set"} (${step.type})`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(String(e.stderr ?? e.message ?? e).split("\n")[0]); process.exit(1); });
}
