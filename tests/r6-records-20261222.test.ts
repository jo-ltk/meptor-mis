/** Fix round 6 of 2026-12-22, database side (R6-07, R6-08, R6-10). Every record goes through the services and actions the app uses. */
import { readFileSync } from "node:fs"
import { PGlite } from "@electric-sql/pglite"
import { and, eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const { auth } = vi.hoisted(() => ({
  auth: {
    user: { id: "r6b-admin", name: "Asha Admin", email: "r6b-admin@example.com", role: "admin", activeOrganisationId: null as string | null },
  },
}))
vi.mock("@/lib/session", async () => {
  const { can } = await import("@/lib/permissions")
  class PermissionError extends Error {}
  class SessionEndedError extends PermissionError {}
  return {
    PermissionError,
    SessionEndedError,
    getCurrentUser: async () => auth.user,
    getRequestUser: () => undefined,
    withRequestUser: async (_u: unknown, fn: () => Promise<unknown>) => fn(),
    requirePermission: async (permission: Parameters<typeof can>[1]) => {
      if (!can(auth.user.role, permission)) throw new PermissionError("You do not have permission to do this.")
      return auth.user
    },
    requireLeadTypeModule: async () => {},
    requireAreaPage: async () => auth.user,
  }
})
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }))
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`)
  },
}))
vi.mock("server-only", () => ({}))
vi.mock("@/lib/modules/access", async (original) => ({
  ...(await original<typeof import("@/lib/modules/access")>()),
  isModuleEnabledFor: async () => true,
}))

import { createRecruitmentLeadAction } from "@/app/(app)/dashboard/candidate-actions"
import { getLeadDetail } from "@/app/(app)/dashboard/leads-actions"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import {
  bdReport,
  companyDetailPageData,
  createCompany,
  createEnquiry,
  createQuotation,
  dashboardData,
  decideQuotation,
  enquiryDetailPageData,
} from "@/lib/business-development/service"
import { today } from "@/lib/dates"
import { ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

let client: PGlite
let db: Db
beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: auth.user.id, name: auth.user.name, email: auth.user.email, role: "admin" })
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

let n = 0
async function draft() {
  const { company } = await createCompany({ name: `Expire Co ${++n}` })
  const enquiry = await createEnquiry({ companyId: company.id, enquiryDate: today(), description: "HR audit" })
  const quote = await createQuotation({
    enquiryId: enquiry.id,
    quoteDate: today(),
    currency: "INR",
    items: [{ description: "Service", quantity: "1", unitPrice: "1000" }],
  })
  return { company, enquiry, quote }
}
const figures = async () => {
  const [report, dashboard] = [await bdReport(today(), today()), await dashboardData()]
  const inr = report.finance.find((c) => c.currency === "INR")
  return {
    sent: report.quotations.sent,
    quoted: inr?.quotedCount ?? 0,
    pipeline: dashboard.charts.pipeline.find((p) => p.label === "Quotes sent")!.total,
  }
}

describe("R6-10 expire a quotation", () => {
  it.each(["Draft", "Sent"] as const)("a %s quotation expires with a reason, in the history and the audit log", async (from) => {
    const { quote } = await draft()
    if (from === "Sent") await decideQuotation({ quotationId: quote.id, status: "Sent" })
    await expect(decideQuotation({ quotationId: quote.id, status: "Expired" })).rejects.toThrow("A reason is required")
    await expect(decideQuotation({ quotationId: quote.id, status: "Expired", reason: "  " })).rejects.toThrow("A reason is required")
    const before = await figures()
    await decideQuotation({ quotationId: quote.id, status: "Expired", reason: "Validity passed" })
    // Repeating it is the same success, not a second entry.
    await decideQuotation({ quotationId: quote.id, status: "Expired", reason: "Validity passed" })

    const [row] = await db.select({ status: s.bdQuotations.status }).from(s.bdQuotations).where(eq(s.bdQuotations.id, quote.id))
    expect(row.status).toBe("Expired")
    const history = await db
      .select()
      .from(s.bdQuotationHistory)
      .where(and(eq(s.bdQuotationHistory.quotationId, quote.id), eq(s.bdQuotationHistory.toStatus, "Expired")))
    expect(history).toHaveLength(1)
    expect(history[0]).toMatchObject({ fromStatus: from, reason: "Validity passed", actorId: auth.user.id })
    const audits = (await db.select().from(s.auditLogs).where(eq(s.auditLogs.entityId, quote.id))).filter((a) => JSON.stringify(a).includes("Expired"))
    expect(audits).toHaveLength(1)

    // Sent stays sent after it expired; a draft that expired was never sent.
    expect(await figures()).toEqual(before)
    await expect(decideQuotation({ quotationId: quote.id, status: "Accepted" })).rejects.toThrow("already been decided")
  })

  it("sent then expired counts as sent; a draft closed directly does not", async () => {
    const start = await figures()
    const sent = await draft()
    await decideQuotation({ quotationId: sent.quote.id, status: "Sent" })
    await decideQuotation({ quotationId: sent.quote.id, status: "Expired", reason: "No answer" })
    const never = await draft()
    await decideQuotation({ quotationId: never.quote.id, status: "Expired", reason: "Not needed" })
    expect(await figures()).toEqual({ sent: start.sent + 1, quoted: start.quoted + 1, pipeline: start.pipeline + 1 })
  })
})

async function employer(name: string) {
  const label = `r6b_${++n}`
  const [stage] = await db
    .insert(s.stageDefinitions)
    .values({ organisationId: TEST_ORG_ID, leadType: "employer", key: label, label, rank: 1, category: "open" })
    .returning()
  const [source] = await db.insert(s.leadSources).values({ organisationId: TEST_ORG_ID, name: label }).returning()
  const f = new FormData()
  const values = { leadType: "employer", name, enquiryDate: today(), sourceId: String(source.id), stageId: String(stage.id) }
  for (const [k, v] of Object.entries(values)) f.set(k, v)
  const saved = await createRecruitmentLeadAction(f)
  if (!saved || "error" in saved && saved.error) throw new Error(JSON.stringify(saved))
  const [row] = await db.select({ id: s.leads.id }).from(s.leads).where(eq(s.leads.name, name))
  return row.id
}

describe("R6-07 how a record was created", () => {
  it("an employer entered by hand says so; one that an import created says that", async () => {
    const id = await employer("Origin Employer")
    const manual = await getLeadDetail(id)
    if (!manual.ok) throw new Error(manual.error)
    expect(manual.data.lead.origin).toMatchObject({ imported: false, at: expect.stringMatching(/^\d{4}-/) })

    const [batch] = await db
      .insert(s.importBatches)
      .values({ organisationId: TEST_ORG_ID, dataType: "employer", originalFilename: "x.xlsx", fileHash: "r6b", fileSize: 1, storageKey: "r6b", columnMap: {}, reportingDate: today(), uploadedBy: auth.user.id })
      .returning()
    await db.update(s.leads).set({ createdBatchId: batch.id }).where(eq(s.leads.id, id))
    const imported = await getLeadDetail(id)
    if (!imported.ok) throw new Error(imported.error)
    expect(imported.data.lead.origin.imported).toBe(true)
  })

  it("a new company and enquiry name the person who created them", async () => {
    const { company, enquiry } = await draft()
    expect((await companyDetailPageData(company.id))?.detail.company.createdByName).toBe("Asha Admin")
    expect((await enquiryDetailPageData(enquiry.id))?.detail.enquiry.createdByName).toBe("Asha Admin")
  })
})

describe("R6-08 names stored twice", () => {
  it("0063 is journalled, repairs every variant once and leaves other names alone, archived records included", async () => {
    const tag = "0063_qa_hark_name_repair"
    expect(readFileSync("drizzle/meta/_journal.json", "utf8")).toContain(`"tag": "${tag}"`)
    const cases: [string, string][] = [
      ["QA-HARK Employer 7A-HARK Employer 7", "QA-HARK Employer 7"],
      ["QA-HARK Employer 7A-HARK Employer 7 (Edited)", "QA-HARK Employer 7 (Edited)"],
      ["QA-HARK Employer 7 (Edited)A-HARK Employer 7 (Edited again)", "QA-HARK Employer 7 (Edited again)"],
      ["QA-HARK Employer 7 (Edited)QA-HARK Employer 7 (Edited)", "QA-HARK Employer 7 (Edited)"],
      ["QA-HARK Employer 1A-HARK Employer 12", "QA-HARK Employer 1A-HARK Employer 12"],
      ["QA-HARK Employer 7", "QA-HARK Employer 7"],
      ["Employer 7A-HARK Employer 7", "Employer 7A-HARK Employer 7"],
      ["John Smith John Smith", "John Smith John Smith"],
    ]
    const ids: string[] = []
    for (const [i, [stored]] of cases.entries()) {
      const id = await employer(`R6 repair ${i}`)
      await db.update(s.leads).set({ name: stored }).where(eq(s.leads.id, id))
      ids.push(id)
    }
    await db.update(s.leads).set({ archivedAt: new Date() }).where(eq(s.leads.id, ids[1]))
    const names = async () => Promise.all(ids.map(async (id) => (await db.select({ name: s.leads.name }).from(s.leads).where(eq(s.leads.id, id)))[0].name))
    const repair = readFileSync(`drizzle/${tag}.sql`, "utf8")
    const left = async () =>
      (await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM leads WHERE name ~ '^QA-HARK (.+)( \\([^()]*\\))?Q?A-HARK \\1( \\([^()]*\\))?$'`)).rows[0].n
    expect(await left()).toBe(4)
    await client.exec(repair)
    expect(await names()).toEqual(cases.map(([, fixed]) => fixed))
    expect(await left()).toBe(0)
    expect((await client.query(repair)).affectedRows).toBe(0)
  })
})
