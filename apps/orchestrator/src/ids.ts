import { createHash } from "node:crypto";

/** CloudFront appends the viewer IP as the last X-Forwarded-For hop; earlier hops are client-controlled. */
export function clientIp(headers: Headers): string {
  // Prod: CloudFront sets CloudFront-Viewer-Address ("ip:port"), which the viewer cannot forge.
  const viewer = headers.get("cloudfront-viewer-address");
  if (viewer) {
    const v = viewer.trim();
    if (v.startsWith("[")) return v.slice(1, v.indexOf("]"));
    const i = v.lastIndexOf(":");
    return i > 0 ? v.slice(0, i) : v;
  }
  const xff = headers.get("x-forwarded-for");
  if (!xff) return "unknown";
  const hops = xff.split(",").map((s) => s.trim()).filter(Boolean);
  return hops[hops.length - 1] ?? "unknown";
}

const h12 = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 12);
export const ipClientId = (salt: string, ip: string) => `ip:${h12(`${salt}|${ip}`)}`;
export const tokenClientId = (token: string) => `tok:${h12(token)}`;
