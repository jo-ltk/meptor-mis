import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // UI SDK only: files already migrated to src/components/sdk must not import shadcn parts again.
  // Add files here as each redesign phase migrates them; once every file is listed, apply it to src/**.
  {
    files: [
      "src/components/sdk/**",
      "src/components/report-actions.tsx",
      "src/components/data-freshness.tsx",
      "src/components/empty-state.tsx",
      "src/components/business-development/mis-block.tsx",
      "src/app/(app)/dashboard/weekly/**",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [{ group: ["@/components/ui/*"], message: "Use the ui-sdk based components in @/components/sdk instead of shadcn/ui." }] },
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
    // Vendored liquid-glass engine (bilalgursen/liquid-glass, MIT): copied verbatim, never edited.
    "src/components/liquid-glass/**",
    ".next-demo/**",
    ".next-e2e/**",
    ".next-*/**",
    ".data/**",
    "drizzle/**",
    "coverage/**",
    "test-results/**",
    "playwright-report/**",
  ]),
]);

export default eslintConfig;
