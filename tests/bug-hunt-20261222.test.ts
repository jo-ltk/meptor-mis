/** Regressions for the bug hunt of 2026-12-22 (tickets T1–T16). The browser side is in e2e/bug-hunt.spec.ts. */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { and, eq } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const { auth } = vi.hoisted(() => ({
  auth: { user: { id: "bh-admin", name: "Admin", email: "bh-admin@example.com", role: "admin", activeOrganisationId: null as string | null } },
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
  }
})
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }))
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`)
  },
}))
vi.mock("server-only", () => ({}))

import { createCandidateAction } from "@/app/(app)/dashboard/candidate-actions"
import { deleteArchivedLead } from "@/app/(app)/dashboard/leads-actions"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { addFollowUp, createCompany, createEnquiry, enquiryDetail } from "@/lib/business-development/service"
import { heuristicFields } from "@/lib/cv-autofill/heuristic"
import { today } from "@/lib/dates"
import { formatMoney } from "@/lib/format"
import { searchRecords, type SearchScope } from "@/lib/global-search"
import { cancelBatch } from "@/lib/imports/service"
import { adjustFigures, type LeadFact } from "@/lib/lead-figures"
import { paletteScore } from "@/lib/nav"
import { applyTargetChanges, pendingTargetChanges } from "@/lib/target-changes"
import { saveVacancy } from "@/lib/recruitment/service"
import { ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

let client: PGlite
let db: Db

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: auth.user.id, name: "Admin", email: auth.user.email, role: "admin" })
}, 60_000)
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

async function makeLead(leadType: string, name: string, patch: Partial<typeof s.leads.$inferInsert> = {}) {
  const [stage] = await db.select().from(s.stageDefinitions).where(eq(s.stageDefinitions.leadType, leadType)).limit(1)
  const [row] = await db
    .insert(s.leads)
    .values({ organisationId: TEST_ORG_ID, leadType, name, enquiryDate: today(), stageId: stage.id, ...patch })
    .returning()
  return row.id
}
const exists = async (id: string) => (await db.select({ id: s.leads.id }).from(s.leads).where(eq(s.leads.id, id))).length === 1
const archived = { archivedAt: new Date(), archiveReason: "duplicate" }

describe("T1 permanent delete of archived recruitment records", () => {
  it("refuses an active record, and a role that may not archive", async () => {
    const id = await makeLead("candidate", "Still Active")
    expect(await deleteArchivedLead({ id })).toMatchObject({ ok: false, error: expect.stringMatching(/Only archived/) })
    const old = await makeLead("candidate", "Archived But Protected", archived)
    auth.user.role = "employee"
    expect((await deleteArchivedLead({ id: old })).ok).toBe(false)
    auth.user.role = "admin"
    expect(await exists(id)).toBe(true)
    expect(await exists(old)).toBe(true)
  })

  it.each(["candidate", "hr_service"])("deletes an archived %s and audits it", async (type) => {
    const id = await makeLead(type, `Gone ${type}`, archived)
    expect(await deleteArchivedLead({ id })).toEqual({ ok: true, data: true })
    expect(await exists(id)).toBe(false)
    const [entry] = await db
      .select()
      .from(s.auditLogs)
      .where(and(eq(s.auditLogs.action, "lead.delete_permanent"), eq(s.auditLogs.entityId, id)))
    expect(entry.details).toMatchObject({ name: `Gone ${type}`, leadType: type })
  })

  it("deletes an archived employer together with its vacancies", async () => {
    const id = await makeLead("employer", "Closed Employer")
    await saveVacancy(db, TEST_ORG_ID, auth.user, {
      employerLeadId: id,
      title: "Nurse",
      positions: 1,
      location: "",
      status: "open",
      requirements: "",
      openedDate: today(),
      closedDate: "",
    })
    await db.update(s.leads).set(archived).where(eq(s.leads.id, id))
    expect((await deleteArchivedLead({ id })).ok).toBe(true)
    expect(await db.select().from(s.vacancies).where(eq(s.vacancies.employerLeadId, id))).toEqual([])
  })
})

describe("T2 figures after an archive or a target edit, before the page refreshes", () => {
  const fact: LeadFact = { id: "a", listed: true, inPeriod: true, platform: "google", won: false, lost: false, open: true, overdue: true }
  it("takes the archived record out of the headline figures", () => {
    const base = { total: 3, google: 2, meta: 1, won: 1, lost: 0, open: 2, overdue: 1 }
    expect(adjustFigures(base, [fact])).toEqual({ total: 2, google: 1, meta: 1, won: 1, lost: 0, open: 1, overdue: 0 })
    expect(adjustFigures(base, [{ ...fact, inPeriod: false }]).total).toBe(3)
  })

  it("recomputes a target's achievement, and stops once the server agrees", () => {
    const before = { id: "t", periodType: "month", periodStart: "2026-12-01", incomeType: "employer", currency: "INR", amount: 1000 }
    const changes = new Map([["t", { ...before, amount: 500 }]])
    const pending = pendingTargetChanges(changes, [before])
    const row = { ...before, target: 1000, collected: 250, achievement: 25, shortfall: 750 }
    expect(applyTargetChanges([row], pending)).toMatchObject([{ target: 500, achievement: 50, shortfall: 250 }])
    expect(applyTargetChanges([row], new Map([["t", null]]))).toEqual([])
    expect(pendingTargetChanges(changes, [{ ...before, amount: 500 }]).size).toBe(0)
  })
})

describe("T3 cancelling a staged import", () => {
  it("leaves no batch, rows or leads behind, and only works before saving", async () => {
    const [batch] = await db
      .insert(s.importBatches)
      .values({
        organisationId: TEST_ORG_ID,
        dataType: "candidate",
        originalFilename: "bulk.csv",
        storageKey: "imports/x.csv",
        fileHash: "h1",
        fileSize: 1,
        reportingDate: today(),
        status: "staged",
        columnMap: {},
      } as typeof s.importBatches.$inferInsert)
      .returning()
    await cancelBatch(db, batch.id, auth.user.id)
    expect(await db.select().from(s.importBatches).where(eq(s.importBatches.id, batch.id))).toEqual([])
    await expect(cancelBatch(db, batch.id, auth.user.id)).rejects.toThrow(/waiting for confirmation/)
  })
})

describe("T4 a scheduled follow-up is a pending next action", () => {
  it("creates the task even without a description", async () => {
    const { company } = await createCompany({ name: "Scheduled Co" })
    const enquiry = await createEnquiry({ companyId: company.id, enquiryDate: today(), description: "x" })
    await addFollowUp({ enquiryId: enquiry.id, actualDate: today(), scheduledDate: "2099-12-23", outcome: "Connected" })
    const pending = (await enquiryDetail(enquiry.id))!.tasks.filter((t) => t.status === "Pending")
    expect(pending).toMatchObject([{ scheduledDate: "2099-12-23", nextAction: "Follow up" }])
  })
})

describe("T5 global search", () => {
  const scope: SearchScope = {
    organisationId: TEST_ORG_ID,
    leadTypes: ["candidate", "employer", "hr_service"],
    bd: { companies: true, enquiries: true },
  }

  it("returns the records themselves, each with its own address", async () => {
    const candidate = await makeLead("candidate", "Zebulon Finder", { phone: "+91 98111 55555" })
    const employer = await makeLead("employer", "Zebulon Hospitals")
    const { company } = await createCompany({ name: "Zebulon Traders" })
    const enquiry = await createEnquiry({ companyId: company.id, enquiryDate: today(), description: "staffing" })
    const found = await searchRecords(db, scope, "zebulon")
    expect(found.map((r) => r.href).sort()).toEqual(
      [
        `/dashboard/candidates?scope=all&lead=${candidate}`,
        `/dashboard/employers?scope=all&lead=${employer}`,
        `/dashboard/companies/${company.id}`,
        `/dashboard/enquiries/${enquiry.id}`,
      ].sort(),
    )
    expect((await searchRecords(db, scope, "9811155555")).map((r) => r.id)).toEqual([candidate])
  })

  it("returns nothing for nonsense, and nothing outside the caller's scope", async () => {
    expect(await searchRecords(db, scope, "qqzzxxnothing")).toEqual([])
    expect(await searchRecords(db, scope, "%%")).toEqual([])
    expect(await searchRecords(db, { ...scope, leadTypes: [], bd: false }, "zebulon")).toEqual([])
    expect(paletteScore({ value: "record:/x", label: "Zebulon" }, "9811155555")).toBeGreaterThan(0)
  })
})

describe("T7 name on a CV", () => {
  it("does not take a place for the name", () => {
    const { fields } = heuristicFields("Test City\nPriya Nair\nStaff Nurse\npriya.nair@example.com")
    expect(fields.name).toBe("Priya Nair")
  })
  it("prefers the line the e-mail address agrees with", () => {
    expect(heuristicFields("Blue Harbour Care\nAnil Varma\nanil.varma@example.com").fields.name).toBe("Anil Varma")
  })
  it("marks a name that is only a guess from the layout", () => {
    const { fields, confidence } = heuristicFields("Staff Nurse\nAnil Varma\nxy@example.com")
    expect(fields.name).toBe("Anil Varma")
    expect(confidence.name).toBe("low")
  })
})

describe("T8 duplicate contact warning", () => {
  it.each([
    ["an active original", {}],
    ["an archived original", archived],
  ])("warns for %s and links to it", async (_label, state) => {
    const phone = state === archived ? "9822200002" : "9822200001"
    const original = await makeLead("candidate", "Original Person", { phone, email: `${phone}@example.com`, ...state })
    const key = `bh_${phone}`
    const [stage] = await db
      .insert(s.stageDefinitions)
      .values({ organisationId: TEST_ORG_ID, leadType: "candidate", key, label: key, rank: 1, category: "open" })
      .returning()
    const [source] = await db.insert(s.leadSources).values({ organisationId: TEST_ORG_ID, name: key }).returning()
    const form = new FormData()
    for (const [k, v] of Object.entries({
      name: "Different Name",
      enquiryDate: today(),
      sourceId: String(source.id),
      stageId: String(stage.id),
      phone,
      email: `${phone}@example.com`,
    }))
      form.set(k, v)
    const result = await createCandidateAction(form).catch((e: Error) => ({ error: e.message, fields: undefined }))
    expect(result?.error).toMatch(/possible duplicate/)
    expect(result?.fields?.confirmDuplicate).toMatch(/possible duplicate/)
    expect(result?.fields?.duplicateHref).toBe(`/dashboard/candidates?scope=all&lead=${original}`)
    expect(/archived/.test(result!.fields!.confirmDuplicate!)).toBe(state === archived)
  })
})

describe("T9 paise", () => {
  it.each([
    [1.005, "₹1.01"],
    [0.01, "₹0.01"],
    [1500, "₹1,500"],
  ])("%s", (n, shown) => expect(formatMoney(n, "INR")).toBe(shown))
})
