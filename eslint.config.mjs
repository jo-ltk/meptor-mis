import { defineConfig, globalIgnores } from "eslint/config"
import nextVitals from "eslint-config-next/core-web-vitals"
import nextTs from "eslint-config-next/typescript"

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // UI direction (Joel, 2026-12-19): @ui-sdk / src/components/sdk is the chosen UI system and stays.
  // shadcn/ui (src/components/ui) is being phased out gradually; do not add new shadcn usage.
  // Public landing copy is design-owned markup that must stay byte-identical.
  { files: ["src/components/landing/**"], rules: { "react/no-unescaped-entities": "off" } },
  // Environment variables are read in src/config only: server code imports serverEnv, browser code publicEnv.
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      "src/config/{public,server}.ts",
      // Next.js replaces NEXT_RUNTIME in this file at build time, which needs the full name.
      "src/instrumentation.ts",
      // Payment code keeps its own reading until payments are worked on.
      "src/lib/billing/{provider,razorpay-adapter,razorpay-keys}.ts",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "MemberExpression[object.name='process'][property.name='env']",
          message: "Read serverEnv from @/config/server (server) or publicEnv from @/config/public (browser).",
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Project additions: demo build output, local databases/uploads, generated migrations.
    ".next-demo/**",
    ".next-e2e/**",
    ".next-*/**",
    ".data/**",
    "drizzle/**",
    "coverage/**",
    "test-results/**",
    "playwright-report/**",
    "docs/archive/dead-code/**",
  ]),
])

export default eslintConfig
