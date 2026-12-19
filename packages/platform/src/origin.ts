import { timingSafeEqual, createHash } from "node:crypto";

/** True when no origin secret is configured (local) or the x-origin-verify header matches it. Constant time. */
export function originAllowed(expected: string | undefined, got: string | null | undefined): boolean {
  if (!expected) return true;
  if (!got) return false;
  const a = createHash("sha256").update(expected).digest();
  const b = createHash("sha256").update(got).digest();
  return timingSafeEqual(a, b);
}

/** Viewer IP: set by our CloudFront Function (or Caddy locally); then CloudFront-Viewer-Address; then the last XFF hop. */
export function viewerIp(headers: { get(name: string): string | null | undefined }): string {
  const own = headers.get("x-trefolio-viewer-ip")?.trim();
  if (own) return own;
  const viewer = headers.get("cloudfront-viewer-address");
  if (viewer) {
    const v = viewer.trim();
    if (v.startsWith("[")) return v.slice(1, v.indexOf("]"));
    const i = v.lastIndexOf(":");
    return i > 0 ? v.slice(0, i) : v;
  }
  const hops = (headers.get("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return hops[hops.length - 1] ?? "unknown";
}
