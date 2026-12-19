import { createHash } from "node:crypto";

/** CloudFront appends the viewer IP as the last X-Forwarded-For hop; earlier hops are client-controlled. */
export function clientIp(headers: Headers): string {
  const xff = headers.get("x-forwarded-for");
  if (!xff) return "unknown";
  const hops = xff.split(",").map((s) => s.trim()).filter(Boolean);
  return hops[hops.length - 1] ?? "unknown";
}

const h12 = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 12);
export const ipClientId = (salt: string, ip: string) => `ip:${h12(`${salt}|${ip}`)}`;
export const tokenClientId = (token: string) => `tok:${h12(token)}`;
