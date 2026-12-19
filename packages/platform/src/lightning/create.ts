import { readFile } from "node:fs/promises";
import { Agent, fetch as undiciFetch } from "undici";
import type { Config } from "../config.ts";
import type { FetchLike, LightningNode } from "./types.ts";
import { LndNode } from "./lnd.ts";
import { PhoenixdNode } from "./phoenixd.ts";
import { FakeLightningNode } from "./fake.ts";

export async function createLightningNode(c: Config["lightning"] & { phoenixdPassword?: string }): Promise<LightningNode> {
  if (c.backend === "fake") return new FakeLightningNode();
  if (c.backend === "phoenixd") {
    return new PhoenixdNode({ url: c.url, password: c.phoenixdPassword ?? "", fetch: globalThis.fetch as FetchLike });
  }
  const [macaroon, cert] = await Promise.all([readFile(c.macaroonPath!), readFile(c.tlsCertPath!)]);
  const dispatcher = new Agent({ connect: { ca: cert } });
  const fetch: FetchLike = (url, init) => undiciFetch(url, { ...(init as object), dispatcher }) as unknown as Promise<Response>;
  return new LndNode({ url: c.url, macaroonHex: macaroon.toString("hex"), fetch });
}
