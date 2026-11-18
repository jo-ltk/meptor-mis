import { defineConfig } from "drizzle-kit"

// `pnpm db:generate` creates SQL migrations from src/db/schema.ts into ./drizzle.
// Migrations are applied by `pnpm db:migrate` (scripts/migrate.ts), which works for both PGlite and PostgreSQL.
export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
})
