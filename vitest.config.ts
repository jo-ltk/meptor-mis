import path from "node:path"
import { defineConfig } from "vitest/config"

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src"), "server-only": path.resolve(__dirname, "node_modules/server-only/empty.js") } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    exclude: ["tests/pg/**", "node_modules/**"],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "json-summary"],
      include: ["src/**/*.ts", "src/**/*.tsx"],
      // Vendored/generated UI kits and type-only files are not unit-test targets.
      exclude: ["src/components/ui/**", "src/components/sdk/**", "src/**/*.d.ts"],
      // Measured 2026-12-18: statements 40.6 / branches 34.3 / functions 34.8 / lines 41.1.
      // Floor sits ~2 points below so normal refactors do not flake CI; raise it as coverage grows.
      thresholds: { statements: 38, branches: 32, functions: 32, lines: 38 },
    },
    env: {
      BETTER_AUTH_SECRET: "test-secret-not-used-in-production-0123456789",
      DATABASE_IDENTITY_HMAC_KEY: "79c6625a68e0230944f4e2d95eed936a7579091d66ee67cb66923e398baf09c1",
      DATABASE_IDENTITY_KEY_ID: "v1",
      TZ: "UTC",
    },
  },
})
