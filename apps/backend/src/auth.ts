import { createHmac, timingSafeEqual } from "node:crypto";

const COOKIE = "tb_session";
const TTL_SEC = 12 * 3600;

const sig = (secret: string, payload: string) => createHmac("sha256", secret).update(payload).digest("base64url");

export function issueSession(secret: string, now: Date): string {
  const payload = Buffer.from(JSON.stringify({ exp: Math.floor(now.getTime() / 1000) + TTL_SEC })).toString("base64url");
  const value = `${payload}.${sig(secret, payload)}`;
  return `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${TTL_SEC}`;
}

export const clearSession = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;

export function validSession(secret: string, cookieHeader: string | undefined, now: Date): boolean {
  const m = cookieHeader?.split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`));
  if (!m) return false;
  const [payload, s] = m.slice(COOKIE.length + 1).split(".");
  if (!payload || !s) return false;
  const expected = Buffer.from(sig(secret, payload));
  const got = Buffer.from(s);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return false;
  try {
    return JSON.parse(Buffer.from(payload, "base64url").toString()).exp > now.getTime() / 1000;
  } catch {
    return false;
  }
}

export function passwordMatches(expected: string, given: string): boolean {
  const a = createHmac("sha256", "cmp").update(expected).digest();
  const b = createHmac("sha256", "cmp").update(given).digest();
  return timingSafeEqual(a, b);
}
