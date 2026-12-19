import { z } from "zod";
import { defineDomain, defineTool, withMeta } from "@trefolio/domain-sdk";

/** Copy this folder to domains/<name> to add an agent; then add one line to apps/orchestrator/src/registry.ts. */
export const templateManifest = defineDomain({
  name: "_template",
  version: "0.0.1",
  endpoint: "/mcp/_template",
  deployment: "inline",
  usesLlm: false,
  coverage: "any",
  tools: [
    defineTool({
      name: "template_echo",
      priceSats: 1,
      description: "Echoes input for contract tests. 1 sats via L402. Coverage: any.",
      input: z.object({ text: z.string().max(200) }),
      async handler(input, ctx) {
        return { ok: true, data: withMeta({ echo: input.text }, [{ name: "template", url: "https://mcp.trefolio.com" }], ctx.now()) };
      },
    }),
  ],
});
