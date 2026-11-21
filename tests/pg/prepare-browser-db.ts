/**
 * Prepares the disposable database meptor_mis_test for real-PostgreSQL BROWSER tests (pnpm test:e2e:pg):
 * wipe, migrate as meptor_migrator, apply the role grants. Same safety guard as the pg suite (refuses any other database).
 */
import path from "node:path"
import { drizzle } from "drizzle-orm/postgres-js"
import { migrate } from "drizzle-orm/postgres-js/migrator"
import * as schema from "@/db/schema"
import { ensureVerified, ownerClient, part2Sql, resetSchema } from "./env"
import { PG_BROWSER_IDENTITY_KEY_HEX } from "./identity"

async function main() {
  await ensureVerified()
  const owner = ownerClient(2)
  try {
    await resetSchema(owner)
    await migrate(drizzle(owner, { schema }), { migrationsFolder: path.resolve(process.cwd(), "drizzle") })
    await owner.unsafe(part2Sql())
    await owner`insert into identity_verification_keys (key_id, secret) values ('v1', ${Buffer.from(PG_BROWSER_IDENTITY_KEY_HEX, "hex")})`
    const [{ n }] = await owner`select count(*)::int as n from pg_tables where schemaname = 'public'`
    console.log(`meptor_mis_test prepared: ${n} tables, grants applied.`)
  } finally {
    await owner.end()
  }
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
