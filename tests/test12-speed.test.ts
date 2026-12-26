/**
 * TEST12 speed: income >55s, BD dashboard/employer 20-50s, dashboard enquiry-trend chart loading
 * >15s on a fresh (empty) database with pool max 1 per instance (session pooler). With no data to
 * scan, the cost is statement count serialised on the one socket: every layout lookup used to open
 * its own RLS transaction (BEGIN, set_config, query, COMMIT), the income page added settings/dataMode
 * re-reads, a lastImports statement and a second transaction for BD-paid, and a BD dashboard cache
 * miss ran 7 selects. These tests pin the reductions: one shared render bundle statement, one BD
 * dashboard aggregate statement, freshness imports inside the engine batch, and equivalence with the
 * single-purpose readers they replace. PGlite in-memory; no production data.
 */
import { readFileSync } from "node:fs"
import { PGlite } from "@electric-sql/pglite"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const { request, authState } = vi.hoisted(() => ({
  /** The page request being served; no id (the default) is a save or a script. */
  request: { headers: new Headers() },
  authState: { currentUser: { id: "speed-admin", name: "Admin", email: "speed-admin@example.com", role: "admin" } },
}))
vi.mock("@/lib/session", async () => {
  const { can } = await import("@/lib/permissions")
  class PermissionError extends Error {}
  class SessionEndedError extends PermissionError {}
  return {
    PermissionError,
    SessionEndedError,
    getCurrentUser: async () => authState.currentUser,
    getRequestUser: () => undefined,
    withRequestUser: async (_u: unknown, fn: () => Promise<unknown>) => fn(),
    requirePermission: async (permission: Parameters<typeof can>[1]) => {
      if (!can(authState.currentUser.role, permission)) throw new PermissionError("Forbidden")
      return authState.currentUser
    },
  }
})
vi.mock("next/headers", () => ({ headers: async () => request.headers }))
vi.mock("server-only", () => ({}))

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import { withUserContext } from "@/db/rls"
import * as s from "@/db/schema"
import { ensureTestOrganisation, ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"
import { orgRenderContext } from "@/lib/org-render-context"
import { readModules } from "@/lib/modules/service"
import { readOnboarding } from "@/lib/onboarding/service"
import { readLicence } from "@/lib/licence/service"
import { getBranding } from "@/lib/branding/service"
import { getSettings, setSetting } from "@/lib/settings"
import { REQUEST_ID_HEADER } from "@/lib/request-id"
import { listUserOrganisations } from "@/lib/organisation-context"
import { readUserDashboard } from "@/lib/dashboard/service"
import { loadEngine } from "@/lib/reporting/load"
import { createCompany, createEnquiry, dashboardData } from "@/lib/business-development/service"

const read = (p: string) => readFileSync(p, "utf8")
const ORG_B = "00000000-0000-4000-8000-0000000000b2"
let client: PGlite
let db: Db
const queries: string[] = []

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s, logger: { logQuery: (q: string) => queries.push(q) } }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: "speed-admin", name: "Admin", email: "speed-admin@example.com", role: "admin" })
  await ensureTestOrganisation(db, [{ userId: "speed-admin", role: "manager", isDefault: false }], {
    id: ORG_B,
    name: "Second Org",
    slug: "second-org",
  })
  const set = (key: string, value: unknown) =>
    db
      .insert(s.settings)
      .values({ organisationId: TEST_ORG_ID, key, value: value as never })
      .onConflictDoUpdate({ target: [s.settings.organisationId, s.settings.key], set: { value: value as never } })
  await set("modules", { enabled: { recruitment: true, "hr-services": false, "business-development": true }, parts: {} })
  await set("onboarding", { status: "in_progress", step: 2, startedAt: "2026-12-01T00:00:00.000Z" })
  await set("dataMode", "demo")
  await db.insert(s.organisationLicences).values({
    organisationId: TEST_ORG_ID,
    licenceRef: "MEP-SPEE-DTES-T12X",
    source: "platform",
    customerName: "Speed Test",
    edition: "starter",
    status: "active",
    expiresAt: new Date("2027-12-31T00:00:00.000Z"),
  })
  await db.insert(s.dashboardPreferences).values({
    organisationId: TEST_ORG_ID,
    userId: "speed-admin",
    config: { layout: "standard", order: null, hidden: ["glance"], density: "compact" },
  })
})

afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

describe("TEST12 speed: one render bundle statement replaces the per-lookup transactions", () => {
  it("bundle facts equal the single-purpose readers, in one statement inside the caller's transaction", async () => {
    const bundle = await withUserContext("speed-admin", TEST_ORG_ID, async (tx) => {
      queries.length = 0
      const b = await orgRenderContext("speed-admin", TEST_ORG_ID)
      // Exactly one statement for settings+modules+licence+onboarding+branding+orgs+prefs
      // (BEGIN/set_config/COMMIT are the transaction's, counted separately by the driver).
      const bundleQueries = queries.filter((q) => q.includes("organisation_licences"))
      expect(bundleQueries).toHaveLength(1)
      expect(b.modules).toEqual(await readModules(tx, TEST_ORG_ID))
      expect(b.modules.enabled["hr-services"]).toBe(false)
      expect(b.onboarding).toEqual(await readOnboarding(tx, TEST_ORG_ID))
      expect(b.licence).toEqual(await readLicence(tx, TEST_ORG_ID))
      expect(b.licence?.expiresAt).toBeInstanceOf(Date)
      expect(b.branding).toEqual(await getBranding(tx))
      expect(b.settings).toEqual(await getSettings(tx))
      expect(b.dataMode).toBe("demo")
      expect(b.dashboardPrefs).toEqual(await readUserDashboard(tx, TEST_ORG_ID, "speed-admin"))
      expect(b.bdArchiveColumnsReady).toBe(true)
      return b
    })
    expect(bundle.organisations).toEqual(await listUserOrganisations("speed-admin"))
    expect(bundle.organisations.map((o) => o.organisationId)).toContain(ORG_B)
  })

  it("is read once per page request, also inside a transaction, and never kept for the next request", async () => {
    const licence = async () => (await orgRenderContext("speed-admin", TEST_ORG_ID)).licence?.status
    const inTransaction = () => withUserContext("speed-admin", TEST_ORG_ID, licence)
    const reads = () => queries.filter((q) => q.includes("organisation_licences") && q.includes("json_agg")).length
    const setStatus = (status: "active" | "suspended") => db.update(s.organisationLicences).set({ status }).where(eq(s.organisationLicences.organisationId, TEST_ORG_ID))
    try {
      request.headers = new Headers({ [REQUEST_ID_HEADER]: "page-1", cookie: "a" })
      queries.length = 0
      expect([await licence(), await inTransaction(), await inTransaction(), await licence()]).toEqual(["active", "active", "active", "active"])
      expect(reads()).toBe(1)

      await setStatus("suspended")
      request.headers = new Headers({ [REQUEST_ID_HEADER]: "page-2", cookie: "a" })
      expect(await licence()).toBe("suspended")
      // Read inside a transaction first: the rest of the request has it too.
      request.headers = new Headers({ [REQUEST_ID_HEADER]: "page-3", cookie: "a" })
      queries.length = 0
      expect([await inTransaction(), await licence()]).toEqual(["suspended", "suspended"])
      expect(reads()).toBe(1)
      // A save reads for itself, always.
      request.headers = new Headers({ [REQUEST_ID_HEADER]: "page-3", cookie: "a", "next-action": "x" })
      await setStatus("active")
      expect(await licence()).toBe("active")
    } finally {
      request.headers = new Headers()
      await setStatus("active")
    }
  })

  it("a saved setting is read back at once, in the same transaction and after it", async () => {
    const before = await withUserContext("speed-admin", TEST_ORG_ID, () => getSettings())
    await withUserContext("speed-admin", TEST_ORG_ID, async (tx) => {
      await setSetting("maxUploadMb", before.maxUploadMb + 7, "speed-admin", tx)
      expect((await getSettings()).maxUploadMb).toBe(before.maxUploadMb + 7)
    })
    expect((await withUserContext("speed-admin", TEST_ORG_ID, () => getSettings())).maxUploadMb).toBe(before.maxUploadMb + 7)
    // The other organisation keeps its own.
    expect((await withUserContext("speed-admin", ORG_B, () => getSettings())).maxUploadMb).toBe(before.maxUploadMb)
    await withUserContext("speed-admin", TEST_ORG_ID, (tx) => setSetting("maxUploadMb", before.maxUploadMb, "speed-admin", tx))
  })

  it("layout/page lookups ride the bundle instead of opening their own transactions", () => {
    for (const f of [
      "src/lib/modules/access.ts",
      "src/lib/licence/enforcement.ts",
      "src/lib/onboarding/access.ts",
      "src/lib/branding/current.ts",
      "src/app/(app)/dashboard/layout.tsx",
      "src/app/(app)/dashboard/page.tsx",
    ]) {
      expect(read(f), f).toContain("orgRenderContext")
    }
    // The dashboard chart has no data endpoint to wait on: it is computed from the in-memory engine.
    expect(read("src/app/(app)/dashboard/page.tsx")).toContain("dashboardCharts(ctx.engine, ctx.range)")
  })
})

describe("TEST12 speed: BD dashboard and income statement counts", () => {
  it("BD dashboard cache miss is one aggregate statement; figures still correct", async () => {
    const { company } = await createCompany({ name: "SpeedCo" })
    await createEnquiry({ companyId: company.id, enquiryDate: "2026-12-01", description: "Speed enquiry" })
    process.env.MIS_ENGINE_CACHE = "off"
    try {
      queries.length = 0
      const data = await dashboardData()
      expect(data.counts.new).toBe(1)
      expect(data.charts.pipeline[0]).toMatchObject({ label: "Enquiries", total: 1 })
      // One statement reads the BD row sets (was 7 selects). The module-switch bundle and the
      // archive-schema probe are separate, shared statements and do not mention bd_enquiries.
      const bdReads = queries.filter((q) => q.includes("bd_enquiries") && q.toLowerCase().includes("json_agg"))
      expect(bdReads).toHaveLength(1)
      expect(queries.filter((q) => /from "bd_enquiries"/.test(q))).toHaveLength(0)
    } finally {
      delete process.env.MIS_ENGINE_CACHE
    }
  })

  it("income page: BD-paid folded into the main aggregate, no second transaction or re-reads", () => {
    const page = read("src/app/(app)/dashboard/income/page.tsx")
    expect(page).toContain("FROM bd_payments")
    expect(page).toContain("reverses_payment_id IS NULL THEN amount_minor ELSE -amount_minor")
    expect(page).toContain("orgRenderContext")
    expect(page).not.toContain("getDataMode")
    expect(page).not.toContain("lastImports(db)")
    // One withActiveOrganisationContext (the main load); the BD-paid card no longer opens another.
    expect(page.match(/withActiveOrganisationContext\(/g)).toHaveLength(1)
  })

  it("engine batch carries freshness imports (no separate lastImports statement on report pages)", async () => {
    await db.insert(s.importBatches).values({
      organisationId: TEST_ORG_ID,
      dataType: "candidate",
      status: "committed",
      reportingDate: "2026-12-10",
      committedAt: new Date("2026-12-10T10:00:00.000Z"),
      originalFilename: "speed.xlsx",
      fileHash: "speed-hash",
      fileSize: 1,
      storageKey: "speed-key",
      columnMap: {},
    })
    const settings = await getSettings(db)
    const engine = await loadEngine(db, { today: "2026-12-20", settings, dataMode: "live" })
    expect(engine.lastImports).toEqual([
      expect.objectContaining({ dataType: "candidate", reportingDate: "2026-12-10" }),
    ])
    expect(read("src/lib/page-context.ts")).not.toContain("lastImports(db)")
  })
})
