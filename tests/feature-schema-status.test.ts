/**
 * Per-feature schema detection at journal 0052-0055 (0056 absent): vacancies (0052) and team
 * (0053) are ready, only BD archive (0056) is pending. Also proves "applied but ungranted"
 * (no_access) is distinguished from "not applied" (missing), and APPLY-0056.sql restores BD
 * archiving on its own, idempotently.
 */
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { classifyProbeError, featureSchemaStatus, hasProcedure, hasRelation } from "@/db/schema-requirements"
import { vacanciesPageData } from "@/lib/recruitment/service"
import { listTeam } from "@/lib/team/service"
import { ensureTestOrganisation, ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

const BD_TABLES = ["bd_companies", "bd_enquiries", "bd_quotations", "bd_work_orders", "bd_invoices", "bd_payments"]

let client: PGlite
let db: Db

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: "feat-admin", name: "Feat Admin", email: "feat-admin@example.com", role: "admin" })
  await ensureTestOrganisation(db, [])

  // Simulate production with 0052-0055 applied (journal count 4 in that range) and 0056 absent:
  // drop the archive columns and the 0056 journal row, keep everything else.
  for (const t of BD_TABLES) {
    await client.exec(
      `ALTER TABLE public.${t} DROP COLUMN IF EXISTS archived_at CASCADE, DROP COLUMN IF EXISTS archived_by CASCADE, DROP COLUMN IF EXISTS archive_reason CASCADE;`,
    )
  }
  await client.exec(`DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1796400000023;`)
})

afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

describe("per-feature schema status (0052-0055 applied, 0056 absent)", () => {
  it("vacancies and team are ready; only BD archive is pending", async () => {
    const journal = await client.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations WHERE created_at IN (1796400000019, 1796400000020, 1796400000021, 1796400000022)`,
    )
    expect(journal.rows[0].n).toBe(4)
    expect(await featureSchemaStatus(db)).toMatchObject({ vacancies: "ready", team: "ready", bdArchive: "missing" })

    const data = await db.transaction((tx) => vacanciesPageData(tx, TEST_ORG_ID))
    expect(data.schemaMissing).toBe(false)
    expect(data.schemaStatus).toBe("ready")
    const team = await db.transaction((tx) => listTeam(tx, TEST_ORG_ID))
    expect(team.schemaMissing).toBe(false)
    expect(team.schemaStatus).toBe("ready")
    // Member rows come from the 0053 function, which needs a verified actor context this bare
    // transaction does not carry; readiness (not row content) is what this test proves.
    expect(Array.isArray(team.members)).toBe(true)
  })

  it("existence is grant-independent; ungranted runtime role reports no_access, not missing", async () => {
    await client.exec(`
      CREATE ROLE feat_app NOLOGIN;
      REVOKE ALL ON TABLE public.vacancies, public.candidate_submissions FROM PUBLIC;
      REVOKE ALL ON FUNCTION public.app_list_organisation_members(uuid, text) FROM PUBLIC;
      REVOKE ALL ON FUNCTION public.app_manage_organisation_member(uuid, text, text) FROM PUBLIC;
      SET ROLE feat_app;
    `)
    try {
      // Objects exist (pg_catalog), even though this role cannot use them.
      expect(await hasRelation(db, "public.vacancies")).toBe(true)
      expect(await hasProcedure(db, "public.app_list_organisation_members(uuid, text)")).toBe(true)
      expect(await hasProcedure(db, "public.app_manage_organisation_member(uuid, text, text)")).toBe(true)
      const status = await featureSchemaStatus(db)
      expect(status.vacancies).toBe("no_access")
      expect(status.team).toBe("no_access")
      expect(status.bdArchive).toBe("missing")
    } finally {
      await client.exec(`RESET ROLE;`)
    }
  })

  it("APPLY-0056.sql alone restores BD archive, is idempotent, and records the journal", async () => {
    const apply = fs.readFileSync(path.join(process.cwd(), "docs/production/APPLY-0056.sql"), "utf8")
    const hash = createHash("sha256")
      .update(fs.readFileSync(path.join(process.cwd(), "drizzle", "0056_bd_archive.sql"), "utf8").replace(/\r\n/g, "\n"))
      .digest("hex")
    expect(apply).toContain(hash)
    // The 0052-0055 file must no longer claim 0056 is required for vacancies/team.
    const apply5255 = fs.readFileSync(path.join(process.cwd(), "docs/production/APPLY-0052-0055.sql"), "utf8")
    expect(apply5255).not.toContain("journal_rows_0052_0056")
    expect(apply5255).toContain("journal_rows_0052_0055")

    await client.exec(apply)
    await client.exec(apply) // second run: no error, no change
    expect((await featureSchemaStatus(db)).bdArchive).toBe("ready")
    const journal = await client.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations WHERE created_at = 1796400000023`,
    )
    expect(journal.rows[0].n).toBe(1)
  })
})

describe("direct probe classification", () => {
  it("maps SQLSTATE to missing vs no_access", () => {
    expect(classifyProbeError({ code: "42501" })).toBe("no_access")
    expect(classifyProbeError({ code: "42P01" })).toBe("missing")
    expect(classifyProbeError({ cause: { code: "42883" } })).toBe("missing")
  })
  it("probe inside a transaction does not poison it when objects are ready", async () => {
    const status = await db.transaction(async (tx) => {
      const s = await featureSchemaStatus(tx)
      await tx.execute((await import("drizzle-orm")).sql`SELECT 1`)
      return s
    })
    expect(status.vacancies).toBe("ready")
    expect(status.team).toBe("ready")
  })
})
