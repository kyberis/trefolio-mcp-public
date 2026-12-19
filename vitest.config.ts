import { defineConfig } from "vitest/config";
export default defineConfig({
  test: { include: ["{packages,domains,apps}/*/test/**/*.test.{ts,tsx}"], testTimeout: 20000 },
});
