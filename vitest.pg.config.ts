import path from "node:path"
import { defineConfig } from "vitest/config"

// Real PostgreSQL suites only (pnpm test:pg). Kept out of the default `pnpm test` so the normal run never needs a server.
export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src"), "server-only": path.resolve(__dirname, "node_modules/server-only/empty.js") } },
  test: {
    environment: "node",
    include: ["tests/pg/**/*.pg.test.ts"],
    setupFiles: ["tests/pg/setup-env.ts"],
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 120_000,
    env: { BETTER_AUTH_SECRET: "test-secret-not-used-in-production-0123456789", TZ: "UTC" },
  },
})
