import { defineConfig } from "vitest/config";
export default defineConfig({
  test: { include: ["{packages,domains,apps}/*/test/**/*.test.{ts,tsx}", "infra/test/**/*.test.ts", "scripts/test/**/*.test.ts"], testTimeout: 20000 },
});
