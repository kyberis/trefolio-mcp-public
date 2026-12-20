import { createHash } from "node:crypto";
import { viewerIp } from "@trefolio/platform";

/**
 * Prod: our CloudFront Function overwrites x-trefolio-viewer-ip with the real viewer IP, and only
 * CloudFront can reach the Lambda (x-origin-verify), so the header cannot be forged.
 */
export const clientIp = (headers: Headers): string => viewerIp(headers);

const h12 = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 12);
export const ipClientId = (salt: string, ip: string) => `ip:${h12(`${salt}|${ip}`)}`;
export const tokenClientId = (token: string) => `tok:${h12(token)}`;
