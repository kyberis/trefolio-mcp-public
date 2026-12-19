import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("../fixtures/", import.meta.url));

/** Serves ECB CSV fixtures, honouring startPeriod/endPeriod like the real API. */
export function fixtureFetch() {
  const calls: string[] = [];
  const fetch = async (url: string): Promise<Response> => {
    calls.push(url);
    const u = new URL(url);
    const cur = u.pathname.split("/").pop()!.split(".")[1];
    const file = `${dir}ecb-${cur}.csv`;
    if (!existsSync(file)) return new Response("No results found.", { status: 404 });
    const [header, ...rows] = readFileSync(file, "utf8").trim().split("\n");
    const start = u.searchParams.get("startPeriod") ?? "0000";
    const end = u.searchParams.get("endPeriod") ?? "9999";
    const kept = rows.filter((r) => { const d = r.split(",")[6]; return d >= start && d <= end; });
    if (kept.length === 0) return new Response("No results found.", { status: 404 });
    return new Response([header, ...kept].join("\n"), { status: 200 });
  };
  return { fetch, calls };
}
