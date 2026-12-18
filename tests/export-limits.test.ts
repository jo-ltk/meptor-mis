/**
 * Record exports: date-range validation, a clear 413 (never silent truncation) above the safe row count, and the income
 * export reading only the selected records' payments and consultants. Real migrations on in-memory PGlite.
 * With EXPORT_BENCH=1 a benchmark prints workbook build time and heap use at several sizes (synthetic rows).
 */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { eq } from "drizzle-orm"
import ExcelJS from "exceljs"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const { who, limits } = vi.hoisted(() => ({
  who: { userId: null as string | null, orgId: null as string | null },
  limits: { max: 25_000 },
}))

vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: () => unknown) => fn }))
vi.mock("next/headers", () => ({ headers: async () => new Headers() }))
vi.mock("@/lib/audit", () => ({ audit: async () => undefined }))
vi.mock("@/lib/rate-limit", () => ({ rateLimitedResponse: async () => null }))
vi.mock("@/lib/modules/access", () => ({
  isModuleEnabledFor: async () => true,
  isPartEnabledFor: async () => true,
  disabledPartsFor: async () => [],
  enabledModulesFor: async () => ["recruitment", "hr-services", "business-development", "income"],
}))
vi.mock("@/db/bootstrap", async (orig) => ({ ...(await orig<typeof import("@/db/bootstrap")>()), ensureDatabase: async () => {} }))
vi.mock("@/lib/export-limits", async (orig) => {
  const real = await orig<typeof import("@/lib/export-limits")>()
  return {
    ...real,
    get EXPORT_MAX_ROWS() {
      return limits.max
    },
  }
})
vi.mock("@/lib/auth", () => ({
  getAuth: () => ({
    api: {
      getSession: async () => {
        if (!who.userId) return null
        const { getDb } = await import("@/db")
        const { user } = await import("@/db/schema")
        const [u] = await getDb().select().from(user).where(eq(user.id, who.userId))
        return { user: { ...u, banned: u.banned ?? false }, session: { id: "sess", activeOrganisationId: who.orgId, impersonatedBy: null } }
      },
    },
  }),
}))
vi.mock("@/db/rls", async () => {
  const { getDb: db } = await import("@/db")
  return {
    getCurrentOrgId: () => who.orgId,
    hasVerifiedContext: () => false,
    getUserDb: () => db(),
    requireCurrentOrgId: () => who.orgId,
    withUserContext: async (_u: string, _o: string, fn: (tx: unknown) => Promise<unknown>) => fn(db()),
  }
})

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { parseExportRange } from "@/lib/export-limits"
import { toXlsx } from "@/lib/export"
import { GET as exportRoute } from "@/app/api/exports/[report]/route"
import { ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

let client: PGlite
let db: Db
const get = (report: string, query = "") =>
  exportRoute(new Request(`http://localhost/api/exports/${report}?${query}`), { params: Promise.resolve({ report }) })
async function csvRows(res: Response) {
  expect(res.status).toBe(200)
  const text = await res.text()
  return text.trim().split(/\r?\n/).slice(1)
}

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: "exp-admin", name: "Admin", email: "exp-admin@example.com", role: "admin" })
  await ensureTestUserWithOrg(db, { id: "exp-consultant", name: "Consultant", email: "consultant@example.com", role: "employee" })
  const [stage] = await db.select().from(s.stageDefinitions).where(eq(s.stageDefinitions.leadType, "candidate")).limit(1)
  await db.insert(s.leads).values(
    Array.from({ length: 8 }, (_, i) => ({
      organisationId: TEST_ORG_ID,
      leadType: "candidate",
      externalId: `C${i}`,
      name: `Cand ${i}`,
      enquiryDate: `2026-11-${String(i + 1).padStart(2, "0")}`,
      stageId: stage.id,
      platform: "other",
    })),
  )
  const live = await db
    .insert(s.incomeEntries)
    .values([
      {
        organisationId: TEST_ORG_ID,
        externalId: "INC-1",
        incomeDate: "2026-10-05",
        incomeType: "candidate",
        status: "paid",
        amount: 1000,
        currency: "INR",
        consultantId: "exp-consultant",
      },
      {
        organisationId: TEST_ORG_ID,
        externalId: "INC-2",
        incomeDate: "2026-11-05",
        incomeType: "hr_service",
        status: "partly_paid",
        amount: 500.5,
        currency: "INR",
        invoiceDate: "2026-11-06",
      },
    ])
    .returning()
  const [demo] = await db
    .insert(s.incomeEntries)
    .values({
      organisationId: TEST_ORG_ID,
      externalId: "DEMO-1",
      incomeDate: "2026-11-01",
      incomeType: "candidate",
      status: "paid",
      amount: 9999,
      currency: "INR",
      isDemo: true,
    })
    .returning()
  await db.insert(s.incomePayments).values([
    { organisationId: TEST_ORG_ID, incomeEntryId: live[0].id, paymentDate: "2026-10-10", amount: 600.1, currency: "INR", dedupeKey: "a" },
    { organisationId: TEST_ORG_ID, incomeEntryId: live[0].id, paymentDate: "2026-10-20", amount: 399.9, currency: "INR", dedupeKey: "b" },
    { organisationId: TEST_ORG_ID, incomeEntryId: live[1].id, paymentDate: "2026-11-10", amount: 200.25, currency: "INR", dedupeKey: "c" },
    { organisationId: TEST_ORG_ID, incomeEntryId: demo.id, paymentDate: "2026-11-02", amount: 9999, currency: "INR", dedupeKey: "d" },
  ])
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})
beforeEach(() => {
  who.userId = "exp-admin"
  who.orgId = TEST_ORG_ID
  limits.max = 25_000
})

describe("export date range validation", () => {
  it("accepts empty or valid inclusive ranges and refuses invalid or reversed dates", () => {
    expect(parseExportRange(null, null)).toEqual({ ok: true, from: null, to: null })
    expect(parseExportRange("2026-11-01", "2026-11-30")).toEqual({ ok: true, from: "2026-11-01", to: "2026-11-30" })
    for (const [f, t] of [
      ["2026-02-30", null],
      ["11/01/2026", null],
      [null, "2026-13-01"],
      ["2026-12-01", "2026-11-01"],
      ["2026-11-01'; drop", null],
    ])
      expect(parseExportRange(f, t).ok, `${f} ${t}`).toBe(false)
  })
})

describe("record exports", () => {
  it("income export: collected sums only that record's payments; demo records and payments never appear", async () => {
    const rows = await csvRows(await get("income", "format=csv"))
    expect(rows).toHaveLength(2)
    expect(rows[0]).toContain("INC-1")
    expect(rows[0]).toContain("1000") // 600.10 + 399.90 collected, exactly
    expect(rows[0]).toContain("consultant@example.com")
    expect(rows[1]).toContain("INC-2")
    expect(rows[1]).toContain("200.25")
    expect(rows.join("\n")).not.toContain("DEMO-1")
  })

  it("filters income and leads by an inclusive date range", async () => {
    expect(await csvRows(await get("income", "format=csv&from=2026-11-01&to=2026-11-30"))).toHaveLength(1)
    expect(await csvRows(await get("leads", "format=csv&type=candidate&from=2026-11-03&to=2026-11-05"))).toHaveLength(3)
    expect(await csvRows(await get("leads", "format=csv&type=candidate"))).toHaveLength(8)
  })

  it("refuses an invalid range with 400", async () => {
    expect((await get("income", "from=2026-12-01&to=2026-11-01")).status).toBe(400)
    expect((await get("leads", "type=candidate&from=yesterday")).status).toBe(400)
  })

  it("refuses an export above the safe size with 413 and a way to split it – never a truncated file", async () => {
    limits.max = 5
    const res = await get("leads", "format=csv&type=candidate")
    expect(res.status).toBe(413)
    const body = (await res.json()) as { error: string; rows: number; maxRows: number }
    expect(body.rows).toBe(8)
    expect(body.error).toMatch(/from and to/)
    // The same export split by date fits.
    expect(await csvRows(await get("leads", "format=csv&type=candidate&from=2026-11-01&to=2026-11-04"))).toHaveLength(4)
  })

  it("the workbook is a valid xlsx with the income and payment sheets", async () => {
    const res = await get("income")
    expect(res.status).toBe(200)
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(Buffer.from(await res.arrayBuffer()) as unknown as ArrayBuffer)
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Income", "Payments"])
  })
})

describe.skipIf(process.env.EXPORT_BENCH !== "1")("export benchmark (synthetic, local)", () => {
  it("workbook build time and heap at several sizes", async () => {
    const columns = Array.from({ length: 20 }, (_, i) => ({ key: `c${i}`, header: `Column ${i}` }))
    for (const n of [1_000, 10_000, 50_000]) {
      const rows = Array.from({ length: n }, (_, r) =>
        Object.fromEntries(columns.map((c, i) => [c.key, i % 3 ? `value ${r}-${i}` : r * i])),
      )
      global.gc?.()
      const heap0 = process.memoryUsage().heapUsed
      const t0 = performance.now()
      const buf = await toXlsx([{ name: "Bench", columns, rows }])
      const ms = performance.now() - t0
      const heap = process.memoryUsage().heapUsed - heap0
      console.log(
        `[export-bench] rows=${n} ms=${ms.toFixed(0)} heapDeltaMB=${(heap / 1048576).toFixed(1)} fileKB=${(buf.length / 1024).toFixed(0)}`,
      )
    }
  }, 600_000)
})
