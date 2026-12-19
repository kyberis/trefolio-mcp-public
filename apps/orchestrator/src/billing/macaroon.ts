import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export interface Caveats { paymentHash: string; tool: string; argsHash: string; expiresAt: number }

/** JSON with sorted keys at every level, so argument order never changes the hash. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}
export const canonicalArgsHash = (args: unknown) => createHash("sha256").update(canonicalJson(args)).digest("hex");

function sign(rootKey: string, c: Caveats): string {
  // Macaroon-style chained HMAC: identifier first, then each caveat.
  let sig = createHmac("sha256", rootKey).update(c.paymentHash).digest();
  for (const cav of [`tool=${c.tool}`, `args_hash=${c.argsHash}`, `expires_at=${c.expiresAt}`]) {
    sig = createHmac("sha256", sig).update(cav).digest();
  }
  return sig.toString("hex");
}

/** Opaque bearer token for the L402 flow (clients echo it back as-is). */
export function mintMacaroon(rootKey: string, c: Caveats): string {
  return Buffer.from(JSON.stringify({ v: 1, id: c.paymentHash, c: { tool: c.tool, args_hash: c.argsHash, expires_at: c.expiresAt }, s: sign(rootKey, c) })).toString("base64url");
}

export function verifyMacaroon(rootKey: string, mac: string): Caveats | null {
  try {
    const j = JSON.parse(Buffer.from(mac, "base64url").toString("utf8"));
    const c: Caveats = { paymentHash: String(j.id), tool: String(j.c.tool), argsHash: String(j.c.args_hash), expiresAt: Number(j.c.expires_at) };
    const expected = Buffer.from(sign(rootKey, c), "hex");
    const got = Buffer.from(String(j.s), "hex");
    if (got.length !== expected.length || !timingSafeEqual(got, expected)) return null;
    return c;
  } catch {
    return null;
  }
}

export function preimageMatches(preimageHex: string, paymentHash: string): boolean {
  if (!/^[0-9a-f]{64}$/i.test(preimageHex)) return false;
  return createHash("sha256").update(Buffer.from(preimageHex, "hex")).digest("hex") === paymentHash.toLowerCase();
}
