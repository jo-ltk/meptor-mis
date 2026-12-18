import { defineConfig, globalIgnores } from "eslint/config"
import nextVitals from "eslint-config-next/core-web-vitals"
import nextTs from "eslint-config-next/typescript"

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // shadcn/ui only: files already migrated off the beta @ui-sdk must not import it again.
  // Add files here as each remaining @ui-sdk usage migrates; once every file is listed, apply it to src/**.
  // src/components/sdk/link-tabs.tsx is the one sdk wrapper still on @ui-sdk (tabs), so it is excluded.
  {
    files: [
      "src/components/sdk/**",
      "src/components/data-freshness.tsx",
      "src/components/empty-state.tsx",
      "src/app/(app)/dashboard/weekly/**",
      "src/app/(app)/dashboard/follow-ups/**",
    ],
    ignores: ["src/components/sdk/link-tabs.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [{ regex: "^@ui-sdk/", message: "Use the shadcn/ui components in @/components/ui instead of the beta @ui-sdk." }] },
      ],
    },
  },
  // Public landing copy is design-owned markup that must stay byte-identical.
  { files: ["src/components/landing/**"], rules: { "react/no-unescaped-entities": "off" } },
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
  ]),
])

export default eslintConfig
