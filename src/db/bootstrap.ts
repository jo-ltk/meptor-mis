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
import { assertRuntimeDbRole } from "./runtime-role"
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

/** Settings and the per-organisation configuration (stages, sources, lists, BD lists) are all organisation-scoped; this seeds the original organisation. */
export async function ensureDefaults(db: Db = getDb()) {
  await db.transaction(async (tx) => {
    // Settings: insert missing keys only, for the original organisation (others fall back to DEFAULT_SETTINGS until edited).
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
      await tx
        .insert(s.settings)
        .values({ organisationId: "00000000-0000-4000-8000-000000000001", key, value: value as never })
        .onConflictDoNothing()
    }
    await seedOrganisationDefaults(tx as never, "00000000-0000-4000-8000-000000000001")
  })
}

/**
 * Loads the default stages, sources, lookup lists and Business Development lists for ONE organisation.
 * Idempotent and per-organisation: a list that already has rows for that organisation is left alone (admin edits are kept).
 * Must run inside a transaction that can write the organisation's rows (owner role, or withUserContext for that org).
 */
export async function seedOrganisationDefaults(tx: Pick<Db, "select" | "insert">, orgId: string) {
  {
    // Stages: only for lead types that have none yet (so admin edits are preserved).
    for (const type of LEAD_TYPES) {
      const [stageCount] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(s.stageDefinitions)
        .where(and(eq(s.stageDefinitions.organisationId, orgId), eq(s.stageDefinitions.leadType, type)))
      if ((stageCount?.n ?? 0) > 0) continue
      let rank = 0
      let order = 0
      for (const st of DEFAULT_STAGES[type]) {
        const isPipeline = st.category === "open" || st.category === "won"
        const [row] = await tx
          .insert(s.stageDefinitions)
          .values({
            organisationId: orgId,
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
        if (!row) throw new Error("Stage insert returned no row.")
        for (const a of st.aliases ?? []) {
          await tx
            .insert(s.stageAliases)
            .values({ organisationId: orgId, leadType: type, alias: normaliseKey(a), stageId: row.id })
            .onConflictDoNothing()
        }
      }
    }

    // Sources
    const [sourceCount] = await tx
      .select({ ns: sql<number>`count(*)::int` })
      .from(s.leadSources)
      .where(eq(s.leadSources.organisationId, orgId))
    if ((sourceCount?.ns ?? 0) === 0) {
      let order = 0
      for (const src of DEFAULT_SOURCES) {
        const [row] = await tx
          .insert(s.leadSources)
          .values({ organisationId: orgId, name: src.name, platform: src.platform, sortOrder: ++order })
          .returning({ id: s.leadSources.id })
        if (!row) throw new Error("Lead source insert returned no row.")
        for (const a of src.aliases) {
          await tx
            .insert(s.sourceAliases)
            .values({ organisationId: orgId, alias: normaliseKey(a), sourceId: row.id })
            .onConflictDoNothing()
        }
      }
    }

    // Lookup lists
    for (const list of LOOKUP_LISTS) {
      const [lookupCount] = await tx
        .select({ nl: sql<number>`count(*)::int` })
        .from(s.lookupValues)
        .where(and(eq(s.lookupValues.organisationId, orgId), eq(s.lookupValues.list, list)))
      if ((lookupCount?.nl ?? 0) > 0) continue
      let order = 0
      for (const value of DEFAULT_LOOKUPS[list]) {
        await tx.insert(s.lookupValues).values({ organisationId: orgId, list, value, sortOrder: ++order }).onConflictDoNothing()
      }
    }

    // Business Development settings are rows so administrators can manage them without UI enums.
    const bdSources = ["Google", "Meta", "Referral", "Direct", "Existing Client", "Other"]
    for (const [i, name] of bdSources.entries())
      await tx
        .insert(s.bdLeadSources)
        .values({ organisationId: orgId, name, sortOrder: i + 1 })
        .onConflictDoNothing()
    const bdServices = ["HR Services", "Payroll", "Compliance", "Training", "HR Consultancy", "Other"]
    for (const [i, name] of bdServices.entries())
      await tx
        .insert(s.bdServiceTypes)
        .values({ organisationId: orgId, name, sortOrder: i + 1 })
        .onConflictDoNothing()
  }
}

/** Defaults as plain JSON for public.app_seed_organisation_defaults (the privileged path used when a user creates an organisation). */
export function organisationDefaultsPayload() {
  const stages = LEAD_TYPES.flatMap((type) => {
    let rank = 0
    let order = 0
    return DEFAULT_STAGES[type].map((st) => ({
      leadType: type,
      key: st.key,
      label: st.label,
      rank: st.category === "open" || st.category === "won" ? ++rank : null,
      category: st.category,
      reportLabel: st.reportLabel ?? null,
      dateField: st.dateField ?? null,
      sortOrder: ++order,
      aliases: (st.aliases ?? []).map(normaliseKey),
    }))
  })
  const sources = DEFAULT_SOURCES.map((src, i) => ({
    name: src.name,
    platform: src.platform,
    sortOrder: i + 1,
    aliases: src.aliases.map(normaliseKey),
  }))
  const lookups = LOOKUP_LISTS.flatMap((list) => DEFAULT_LOOKUPS[list].map((value, i) => ({ list, value, sortOrder: i + 1 })))
  const names = (xs: string[]) => xs.map((name, i) => ({ name, sortOrder: i + 1 }))
  return {
    stages,
    sources,
    lookups,
    bdSources: names(["Google", "Meta", "Referral", "Direct", "Existing Client", "Other"]),
    bdServices: names(["HR Services", "Payroll", "Compliance", "Training", "HR Consultancy", "Other"]),
  }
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
      // Fail closed before serving anything: a DATABASE_URL role that can bypass RLS (owner/postgres/BYPASSRLS)
      // would silently expose every organisation's data. No-op outside production PostgreSQL. See runtime-role.ts.
      await assertRuntimeDbRole(getDb())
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
