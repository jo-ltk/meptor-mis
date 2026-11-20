import path from "node:path"
import { defineConfig } from "vitest/config"

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    exclude: ["tests/pg/**", "node_modules/**"],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    env: { BETTER_AUTH_SECRET: "test-secret-not-used-in-production-0123456789", TZ: "UTC" },
  },
})
