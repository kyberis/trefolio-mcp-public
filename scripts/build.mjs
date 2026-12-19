import { build } from "esbuild";
import { mkdir, writeFile, rm } from "node:fs/promises";
import { z } from "zod";

const banner = { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" };
const common = { bundle: true, platform: "node", target: "node22", format: "esm", sourcemap: true, banner, logLevel: "warning" };

await rm("dist", { recursive: true, force: true });
await Promise.all([
  build({ ...common, entryPoints: ["apps/orchestrator/src/handler.ts"], outfile: "dist/orchestrator/index.mjs" }),
  build({ ...common, entryPoints: ["apps/backend/src/handler.ts"], outfile: "dist/backend/index.mjs" }),
  build({ ...common, entryPoints: ["scripts/init-dynamo.ts"], outfile: "dist/init/index.mjs" }),
]);

// domains.json: the manifests the blueprint reads (no handlers).
const { domains } = await import("../apps/orchestrator/src/registry.ts").catch(async () => {
  const { build: b } = await import("esbuild");
  await b({ ...common, entryPoints: ["apps/orchestrator/src/registry.ts"], outfile: "dist/.registry.mjs" });
  return import("../dist/.registry.mjs");
});
const manifest = domains.map((d) => ({
  name: d.name, version: d.version, endpoint: d.endpoint, deployment: d.deployment, usesLlm: d.usesLlm, coverage: d.coverage,
  tools: d.tools.map((t) => ({ name: t.name, priceSats: t.priceSats, description: t.description, input: z.toJSONSchema(t.input) })),
}));
await mkdir("dist", { recursive: true });
await writeFile("dist/domains.json", JSON.stringify(manifest, null, 2));
await rm("dist/.registry.mjs", { force: true });
await rm("dist/.registry.mjs.map", { force: true });
console.log("built dist/{orchestrator,backend,init}/index.mjs and dist/domains.json");
