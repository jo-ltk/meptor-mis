/**
 * Applies SQL migrations and loads default configuration (stages, sources, lists, settings) into an
 * empty database. Idempotent: existing configuration is never overwritten.
 * Business data is never created here (production starts empty).
 */
import path from "node:path"
import { and, eq, sql } from "drizzle-orm"
import { DEFAULT_LOOKUPS, DEFAULT_SETTINGS, DEFAULT_SOURCES, DEFAULT_STAGES } from "@/lib/config/defaults"
import { LEAD_TYPES, LOOKUP_LISTS, normaliseKey } from "@/lib/domain"
import { databaseKind, getDb, type Db } from "./index"
import * as s from "./schema"

export function migrationsFolder() {
  return process.env.MIGRATIONS_DIR || path.resolve(/*turbopackIgnore: true*/ process.cwd(), "drizzle")
}

export async function runMigrations(db: Db = getDb(), kind: "pglite" | "postgres" = databaseKind()) {
  if (kind === "pglite") {
    const { migrate } = await import("drizzle-orm/pglite/migrator")
    await migrate(db as never, { migrationsFolder: migrationsFolder() })
  } else {
    const { migrate } = await import("drizzle-orm/postgres-js/migrator")
    await migrate(db as never, { migrationsFolder: migrationsFolder() })
  }
}

/**
 * With Row-Level Security the runtime role cannot migrate or seed (it owns nothing and has no context at startup).
 * When DATABASE_MIGRATION_URL is set (PostgreSQL only) migrations and default seeding use that owner role on a
 * short-lived connection; the app itself keeps using the restricted DATABASE_URL.
 */
export async function withOwnerDb<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  const url = process.env.DATABASE_MIGRATION_URL
  if (!url || databaseKind() !== "postgres") return fn(getDb())
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const postgres = require("postgres") as typeof import("postgres")
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { drizzle } = require("drizzle-orm/postgres-js") as typeof import("drizzle-orm/postgres-js")
  const client = postgres(url, { max: 1, prepare: process.env.DATABASE_PREPARE === "true" })
  try {
    return await fn(drizzle({ client, schema: s }) as unknown as Db)
  } finally {
    await client.end()
  }
}

export async function ensureDefaults(db: Db = getDb()) {
  await db.transaction(async (tx) => {
    // Settings: insert missing keys only.
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
      await tx.insert(s.settings).values({ key, value: value as never }).onConflictDoNothing()
    }

    // Stages: only for lead types that have none yet (so admin edits are preserved).
    for (const type of LEAD_TYPES) {
      const [{ n }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(s.stageDefinitions)
        .where(eq(s.stageDefinitions.leadType, type))
      if (n > 0) continue
      let rank = 0
      let order = 0
      for (const st of DEFAULT_STAGES[type]) {
        const isPipeline = st.category === "open" || st.category === "won"
        const [row] = await tx
          .insert(s.stageDefinitions)
          .values({
            organisationId: "00000000-0000-4000-8000-000000000001",
            leadType: type,
            key: st.key,
            label: st.label,
            rank: isPipeline ? ++rank : null,
            category: st.category,
            reportLabel: st.reportLabel ?? null,
            dateField: st.dateField ?? null,
            sortOrder: ++order,
          })
          .returning({ id: s.stageDefinitions.id })
        for (const a of st.aliases ?? []) {
          await tx
            .insert(s.stageAliases)
            .values({ organisationId: "00000000-0000-4000-8000-000000000001", leadType: type, alias: normaliseKey(a), stageId: row.id })
            .onConflictDoNothing()
        }
      }
    }

    // Sources
    const [{ ns }] = await tx.select({ ns: sql<number>`count(*)::int` }).from(s.leadSources)
    if (ns === 0) {
      let order = 0
      for (const src of DEFAULT_SOURCES) {
        const [row] = await tx
          .insert(s.leadSources)
          .values({ organisationId: "00000000-0000-4000-8000-000000000001", name: src.name, platform: src.platform, sortOrder: ++order })
          .returning({ id: s.leadSources.id })
        for (const a of src.aliases) {
          await tx.insert(s.sourceAliases).values({ organisationId: "00000000-0000-4000-8000-000000000001", alias: normaliseKey(a), sourceId: row.id }).onConflictDoNothing()
        }
      }
    }

    // Lookup lists
    for (const list of LOOKUP_LISTS) {
      const [{ nl }] = await tx
        .select({ nl: sql<number>`count(*)::int` })
        .from(s.lookupValues)
        .where(and(eq(s.lookupValues.list, list)))
      if (nl > 0) continue
      let order = 0
      for (const value of DEFAULT_LOOKUPS[list]) {
        await tx.insert(s.lookupValues).values({ organisationId: "00000000-0000-4000-8000-000000000001", list, value, sortOrder: ++order }).onConflictDoNothing()
      }
    }

    // Business Development settings are rows so administrators can manage them without UI enums.
    const bdSources = ["Google", "Meta", "Referral", "Direct", "Existing Client", "Other"]
    for (const [i, name] of bdSources.entries())
      await tx.insert(s.bdLeadSources).values({ organisationId: "00000000-0000-4000-8000-000000000001", name, sortOrder: i + 1 }).onConflictDoNothing()
    const bdServices = ["HR Services", "Payroll", "Compliance", "Training", "HR Consultancy", "Other"]
    for (const [i, name] of bdServices.entries())
      await tx.insert(s.bdServiceTypes).values({ organisationId: "00000000-0000-4000-8000-000000000001", name, sortOrder: i + 1 }).onConflictDoNothing()
  })
}

/** PGlite always bootstraps itself; PostgreSQL only with AUTO_MIGRATE=true or when an owner role (DATABASE_MIGRATION_URL) is configured. */
export function runtimeBootstrapEnabled(kind: "pglite" | "postgres", env: Record<string, string | undefined> = process.env) {
  return kind === "pglite" || env.AUTO_MIGRATE === "true" || !!env.DATABASE_MIGRATION_URL
}

const g = globalThis as unknown as { __misBootstrap?: Promise<void> }

/** Run once per process: migrations (PGlite / AUTO_MIGRATE=true) + default configuration. */
export function ensureDatabase(): Promise<void> {
  if (!g.__misBootstrap) {
    g.__misBootstrap = (async () => {
      const kind = databaseKind()
      // Production (restricted runtime role, no owner credential on the server): the schema and default configuration are
      // applied by `pnpm db:migrate` run as the owner role. The runtime role cannot seed (row-level security) and must not
      // be given the owner URL, so start-up does nothing here unless migrations/seeding are explicitly enabled.
      if (!runtimeBootstrapEnabled(kind)) return
      await withOwnerDb(async (db) => {
        if (kind === "pglite" || process.env.AUTO_MIGRATE === "true") await runMigrations(db)
        await ensureDefaults(db)
      })
    })().catch((e) => {
      g.__misBootstrap = undefined
      throw e
    })
  }
  return g.__misBootstrap
}
