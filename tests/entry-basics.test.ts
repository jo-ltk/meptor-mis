/**
 * Basic entry saves (candidate / employer / income / target) against real migrations on in-memory PGlite,
 * through the actual server actions. Runs in the normal unit suite (pnpm test): no PostgreSQL server or
 * env needed. Session and Next cache/navigation are mocked the same way as bd-invoice-edit.test.ts;
 * organisation resolution, RLS context setup, duplicate locks and audit writes are the real code.
 * (Real-PostgreSQL RLS behaviour stays covered by tests/pg/recruitment.suite.ts under pnpm test:pg.)
 */
import { PGlite } from "@electric-sql/pglite"
import { and, eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

type TestUser = { id: string; name: string; email: string; role: string; activeOrganisationId: string | null }
const ORG_B = "00000000-0000-0000-0000-0000000000b2"
const { authState } = vi.hoisted(() => ({
  authState: {
    currentUser: null as null | {
      id: string
      name: string
      email: string
      role: string
      activeOrganisationId: string | null
    },
  },
}))

vi.mock("@/lib/session", async () => {
  const { can } = await import("@/lib/permissions")
  class PermissionError extends Error {
    constructor(message = "You do not have permission to do this.") {
      super(message)
      this.name = "PermissionError"
    }
  }
  class SessionEndedError extends PermissionError {
    constructor() {
      super("Your session has ended. Please sign in again.")
      this.name = "SessionEndedError"
    }
  }
  return {
    PermissionError,
    SessionEndedError,
    getCurrentUser: async () => authState.currentUser,
    getRequestUser: () => undefined,
    withRequestUser: async (_user: unknown, fn: () => Promise<unknown>) => fn(),
    requirePermission: async (permission: Parameters<typeof can>[1]) => {
      if (!authState.currentUser) throw new SessionEndedError()
      if (!can(authState.currentUser.role, permission)) throw new PermissionError()
      return authState.currentUser
    },
    requireLeadTypeModule: async () => {
      if (!authState.currentUser) throw new SessionEndedError()
    },
  }
})
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }))
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`)
  },
  notFound: () => {
    throw new Error("NOT_FOUND")
  },
}))
vi.mock("server-only", () => ({}))

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { createCandidateAction, createRecruitmentLeadAction } from "@/app/(app)/dashboard/candidate-actions"
import { updateRecruitmentLead } from "@/app/(app)/dashboard/leads-actions"
import { deleteTarget, recordIncomePayment, saveIncomeRecord, saveTarget } from "@/app/(app)/dashboard/income/actions"
import { duplicateContactCondition, lockContacts } from "@/lib/contact-keys"
import { emailProblem, saveFailureMessage } from "@/lib/entry-rules"
import { candidateInput, entryDbErrorMessage, incomeRecordSchema } from "@/lib/entry-validation"
import { entryTimer } from "@/lib/entry-timing"
import { ensureTestOrganisation, ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

const admin: TestUser = {
  id: "entry-admin",
  name: "Admin",
  email: "entry-admin@test.local",
  role: "admin",
  activeOrganisationId: TEST_ORG_ID,
}
const viewer: TestUser = { ...admin, id: "entry-viewer", email: "entry-viewer@test.local", role: "viewer" }
const outsider: TestUser = { ...admin, id: "entry-outsider", email: "entry-outsider@test.local", activeOrganisationId: ORG_B }
const actAs = (u: TestUser | null) => {
  authState.currentUser = u
}

let client: PGlite
let db: Db
let candidateStage = 0
let employerStage = 0
let sourceId = 0
let orgBStage = 0
const today = new Date().toISOString().slice(0, 10)
const run = Math.random().toString(36).slice(2, 8)
let seq = 0
const uniq = () => `${run}-${++seq}`

function form(values: Record<string, string>) {
  const f = new FormData()
  for (const [k, v] of Object.entries(values)) f.set(k, v)
  return f
}
/** A successful save returns where to go; the form opens it (the action itself no longer redirects). */
async function redirectOf(p: Promise<{ redirectTo?: string; error?: string } | undefined>): Promise<string> {
  const result = await p
  if (!result?.redirectTo) throw new Error(`Expected the save to succeed: ${result?.error ?? "no result"}`)
  return result.redirectTo
}
const candidateForm = (extra: Record<string, string> = {}) =>
  form({
    name: `Candidate ${uniq()}`,
    enquiryDate: today,
    sourceId: String(sourceId),
    stageId: String(candidateStage),
    phone: "",
    email: "",
    jobRole: "Nurse",
    location: "Kochi",
    assignedTo: "",
    notes: "",
    ...extra,
  })
const employerForm = (extra: Record<string, string> = {}) =>
  form({
    leadType: "employer",
    name: `Employer ${uniq()}`,
    enquiryDate: today,
    sourceId: String(sourceId),
    stageId: String(employerStage),
    contactPerson: "",
    phone: "",
    email: "",
    location: "",
    notes: "",
    positionsRequired: "3",
    paymentModel: "",
    feeDiscussion: "",
    serviceType: "",
    conversionStatus: "",
    followUpDate: "",
    assignedTo: "",
    recruitmentStatus: "",
    placementStatus: "",
    consultationStatus: "",
    commercialDetails: "",
    proposalAgreementStatus: "",
    followUpStatus: "",
    ...extra,
  })
const leadsNamed = (name: string) => db.select().from(s.leads).where(eq(s.leads.name, name))

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, admin)
  await ensureTestUserWithOrg(db, viewer)
  await ensureTestOrganisation(db, [], { id: ORG_B, name: "Entry Org B", slug: "entry-org-b" })
  await ensureTestUserWithOrg(db, { ...outsider, name: "Outsider" }, ORG_B)
  const [cStage] = await db
    .insert(s.stageDefinitions)
    .values({
      organisationId: TEST_ORG_ID,
      leadType: "candidate",
      key: `entry_c_${run}`,
      label: "New candidate",
      rank: 1,
      category: "open",
    })
    .returning({ id: s.stageDefinitions.id })
  candidateStage = cStage.id
  const [eStage] = await db
    .insert(s.stageDefinitions)
    .values({ organisationId: TEST_ORG_ID, leadType: "employer", key: `entry_e_${run}`, label: "New employer", rank: 1, category: "open" })
    .returning({ id: s.stageDefinitions.id })
  employerStage = eStage.id
  const [source] = await db
    .insert(s.leadSources)
    .values({ organisationId: TEST_ORG_ID, name: `Entry source ${run}` })
    .returning({ id: s.leadSources.id })
  sourceId = source.id
  const [bStage] = await db
    .insert(s.stageDefinitions)
    .values({ organisationId: ORG_B, leadType: "candidate", key: `entry_b_${run}`, label: "Org B stage", rank: 1, category: "open" })
    .returning({ id: s.stageDefinitions.id })
  orgBStage = bStage.id
  actAs(admin)
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

describe("assigned to", () => {
  const edit = async (name: string, assignedTo: string) => {
    const [lead] = await leadsNamed(name)
    const f = candidateForm({ name, assignedTo, id: lead.id, leadType: "candidate", version: lead.updatedAt.toISOString() })
    return updateRecruitmentLead(f)
  }
  it("refuses a name that is not in the team, on every form, and saves nothing", async () => {
    actAs(admin)
    for (const save of [createCandidateAction, createRecruitmentLeadAction]) {
      const name = `Typed ${uniq()}`
      // Outsider is a real user, of another organisation.
      for (const assignedTo of ["Demo", "Outsider"]) {
        const f = save === createCandidateAction ? candidateForm({ name, assignedTo }) : employerForm({ name, assignedTo })
        expect((await save(f))?.fields?.assignedTo).toBe("Choose someone from your team.")
      }
      expect(await leadsNamed(name)).toHaveLength(0)
    }
  })
  it("saves a member under their own spelling; an old imported name survives an edit but cannot be typed anew", async () => {
    actAs(admin)
    const name = `Assigned ${uniq()}`
    await redirectOf(createCandidateAction(candidateForm({ name, assignedTo: " admin " })))
    expect((await leadsNamed(name))[0].assignedTo).toBe("Admin")
    expect(await edit(name, "Demo")).toMatchObject({ ok: false })
    await db.update(s.leads).set({ assignedTo: "Old Import" }).where(eq(s.leads.name, name))
    expect(await edit(name, "Old Import")).toMatchObject({ ok: true })
    expect((await leadsNamed(name))[0].assignedTo).toBe("Old Import")
    expect(await edit(name, "")).toMatchObject({ ok: true })
    expect((await leadsNamed(name))[0].assignedTo).toBeNull()
  })
})

describe("candidate entry", () => {
  it("valid candidate saves, reads back, and writes stage event + audit in the same save", async () => {
    actAs(admin)
    const name = `Valid Candidate ${uniq()}`
    const url = await redirectOf(createCandidateAction(candidateForm({ name, phone: "+91 98111 22233", email: "valid@example.com" })))
    expect(url).toMatch(/^\/dashboard\/candidates\?scope=all&lead=/)
    const [lead] = await leadsNamed(name)
    expect(lead).toMatchObject({ leadType: "candidate", phone: "+91 98111 22233", email: "valid@example.com", organisationId: TEST_ORG_ID })
    expect(url).toContain(lead.id)
    const events = await db.select().from(s.leadStageEvents).where(eq(s.leadStageEvents.leadId, lead.id))
    expect(events).toHaveLength(1)
    const audits = await db
      .select()
      .from(s.auditLogs)
      .where(and(eq(s.auditLogs.entityId, lead.id), eq(s.auditLogs.action, "candidate.create.manual")))
    expect(audits).toHaveLength(1)
    expect(audits[0].userId).toBe(admin.id)
  })

  it("candidate with every optional field blank saves (phone/email/role/location/assigned/notes)", async () => {
    actAs(admin)
    const name = `Blank Optional ${uniq()}`
    const url = await redirectOf(
      createCandidateAction(candidateForm({ name, phone: "", email: "", jobRole: "", location: "", assignedTo: "", notes: "" })),
    )
    expect(url).toMatch(/^\/dashboard\/candidates\?scope=all&lead=/)
    const [lead] = await leadsNamed(name)
    expect(lead).toMatchObject({ phone: null, email: null, jobRole: null, location: null, assignedTo: null, notes: null })
  })

  it("an unmapped database failure returns a friendly message, never a raw/masked error", async () => {
    actAs(admin)
    await client.exec(`
      create or replace function entry_boom() returns trigger language plpgsql as $$
      begin raise exception 'boom-secret-detail' using errcode = 'XX999'; end $$;
      create trigger entry_boom_trg before insert on leads for each row execute function entry_boom();`)
    try {
      const result = await createCandidateAction(candidateForm({ phone: "", email: "", jobRole: "", location: "" }))
      expect(result?.error).toMatch(/unexpected reason/)
      expect(result?.error).not.toMatch(/boom|441|XX999/)
    } finally {
      await client.exec(`drop trigger entry_boom_trg on leads; drop function entry_boom();`)
    }
  })

  it("missing required fields come back as field errors and save nothing", async () => {
    actAs(admin)
    const result = await createCandidateAction(candidateForm({ name: "  ", sourceId: "", stageId: "abc", enquiryDate: "" }))
    expect(result?.error).toBe("Some fields need attention.")
    expect(result?.fields).toMatchObject({
      name: expect.stringContaining("name"),
      sourceId: expect.stringContaining("source"),
      stageId: expect.stringContaining("stage"),
      enquiryDate: expect.stringContaining("date"),
    })
  })

  it("invalid phone, email, future enquiry and milestone-before-enquiry are field errors", async () => {
    actAs(admin)
    const bad = await createCandidateAction(candidateForm({ phone: "call me", email: "not-an-email", enquiryDate: "2999-01-01" }))
    expect(bad?.fields?.phone).toMatch(/valid phone/)
    expect(bad?.fields?.email).toMatch(/valid email/)
    expect(bad?.fields?.enquiryDate).toMatch(/future/)
    const milestone = await createCandidateAction(candidateForm({ date_cv_shared_date: "2020-01-01" }))
    expect(milestone?.fields?.date_cv_shared_date).toMatch(/before the enquiry/)
  })

  it("duplicate phone (any format) and duplicate email need confirmation, then save when confirmed", async () => {
    actAs(admin)
    const tail = String(10000 + seq)
    await redirectOf(createCandidateAction(candidateForm({ phone: `+91 98111 ${tail}`, email: `dup-${uniq()}@example.com` })))
    const dupPhone = await createCandidateAction(candidateForm({ phone: `98111${tail}` }))
    expect(dupPhone?.fields?.confirmDuplicate).toMatch(/Not saved yet — possible duplicate/)
    expect(dupPhone?.error).toMatch(/already has the same phone number/)
    const email = `dupmail-${uniq()}@example.com`
    await redirectOf(createCandidateAction(candidateForm({ email })))
    const dupEmail = await createCandidateAction(candidateForm({ email: ` ${email.toUpperCase()} ` }))
    expect(dupEmail?.fields?.confirmDuplicate).toMatch(/same email address/)
    const confirmed = await redirectOf(createCandidateAction(candidateForm({ email, confirmDuplicate: "yes" })))
    expect(confirmed).toContain("/dashboard/candidates")
  })

  it("a double-clicked save (two identical submissions at once) stores one record, the other gets the duplicate warning", async () => {
    actAs(admin)
    const phone = `+91 97${String(100000000 + seq * 7).slice(-8)}`
    const name = `Double click ${uniq()}`
    const settled = await Promise.allSettled([
      createCandidateAction(candidateForm({ name, phone })),
      createCandidateAction(candidateForm({ name, phone })),
    ])
    const saved = settled.filter((r) => r.status === "fulfilled" && !!r.value?.redirectTo)
    const warned = settled.filter((r) => r.status === "fulfilled" && /possible duplicate/.test(r.value?.fields?.confirmDuplicate ?? ""))
    expect(saved).toHaveLength(1)
    expect(warned).toHaveLength(1)
    expect(await leadsNamed(name)).toHaveLength(1)
  })

  it("XSS / SQL-shaped text is stored as plain text and the table survives", async () => {
    actAs(admin)
    const name = `<script>alert(1)</script>'; DROP TABLE leads;-- ${uniq()}`
    await redirectOf(createCandidateAction(candidateForm({ name, notes: `"; DELETE FROM leads; <img src=x onerror=alert(1)>` })))
    const [lead] = await leadsNamed(name)
    expect(lead.name).toBe(name)
    expect(lead.notes).toContain("DELETE FROM leads")
    expect((await db.select({ id: s.leads.id }).from(s.leads)).length).toBeGreaterThan(0)
  })

  it("a stage from another organisation is refused, not attached", async () => {
    actAs(admin)
    const result = await createCandidateAction(candidateForm({ stageId: String(orgBStage) }))
    expect(result?.fields?.stageId).toMatch(/active candidate stage/)
  })

  it("unauthenticated and no-permission saves return a clear message, not a throw", async () => {
    actAs(null)
    expect((await createCandidateAction(candidateForm()))?.error).toMatch(/session has ended/)
    actAs(viewer)
    expect((await createCandidateAction(candidateForm()))?.error).toMatch(/do not have permission/)
    actAs(admin)
  })
})

describe("employer entry", () => {
  it("valid employer saves (email spaces trimmed, positions stored)", async () => {
    actAs(admin)
    const name = `Valid Employer ${uniq()}`
    const url = await redirectOf(createRecruitmentLeadAction(employerForm({ name, email: "  Boss@Example.com ", positionsRequired: "5" })))
    expect(url).toMatch(/^\/dashboard\/employers\?scope=all&lead=/)
    const [lead] = await leadsNamed(name)
    expect(lead).toMatchObject({ leadType: "employer", email: "Boss@Example.com", positionsRequired: 5 })
  })

  it("invalid positions, email and phone are field errors; duplicate needs confirmation", async () => {
    actAs(admin)
    const bad = await createRecruitmentLeadAction(employerForm({ positionsRequired: "2.5", email: "nope", phone: "123" }))
    expect(bad?.fields?.positionsRequired).toMatch(/whole number/)
    expect(bad?.fields?.email).toMatch(/valid email/)
    expect(bad?.fields?.phone).toMatch(/valid phone/)
    const email = `emp-${uniq()}@example.com`
    await redirectOf(createRecruitmentLeadAction(employerForm({ email })))
    const dup = await createRecruitmentLeadAction(employerForm({ email }))
    expect(dup?.fields?.confirmDuplicate).toMatch(/Not saved yet — possible duplicate/)
  })
})

describe("income and target entry", () => {
  const income = (extra: Record<string, unknown> = {}) => ({
    externalId: `INC-${uniq()}`,
    incomeDate: today,
    incomeType: "candidate" as const,
    status: "expected" as const,
    amount: 1500.5,
    currency: "INR",
    invoiceDate: "",
    relatedExternalId: "",
    consultantId: "",
    notes: "",
    ...extra,
  })

  it("valid income saves and reads back; lowercase currency is normalised", async () => {
    actAs(admin)
    const input = income({ currency: "inr" })
    const res = await saveIncomeRecord(input)
    expect(res.ok).toBe(true)
    const [row] = await db.select().from(s.incomeEntries).where(eq(s.incomeEntries.externalId, input.externalId))
    expect(row).toMatchObject({ amount: 1500.5, currency: "INR", organisationId: TEST_ORG_ID })
  })

  it("invalid amount, date and duplicate ID are field errors", async () => {
    actAs(admin)
    for (const amount of [0, -5, 10.005, 1e13, Number.NaN]) {
      const res = await saveIncomeRecord(income({ amount }))
      expect(res.ok).toBe(false)
      if (!res.ok) expect(res.fields?.amount).toBeTruthy()
    }
    const badDate = await saveIncomeRecord(income({ incomeDate: "2026-02-30" }))
    expect(badDate.ok).toBe(false)
    if (!badDate.ok) expect(badDate.fields?.incomeDate).toMatch(/valid income date/)
    const input = income()
    expect((await saveIncomeRecord(input)).ok).toBe(true)
    const dup = await saveIncomeRecord(input)
    expect(dup.ok).toBe(false)
    if (!dup.ok) expect(dup.fields?.externalId).toMatch(/already exists/)
  })

  it("a consultant from another organisation is refused", async () => {
    actAs(admin)
    const res = await saveIncomeRecord(income({ incomeType: "hr_service", consultantId: outsider.id }))
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.fields?.consultantId).toMatch(/existing user/)
  })

  it("payment: valid payment records; overpayment and bad amount are field errors", async () => {
    actAs(admin)
    const input = income({ amount: 100 })
    expect((await saveIncomeRecord(input)).ok).toBe(true)
    const [row] = await db.select().from(s.incomeEntries).where(eq(s.incomeEntries.externalId, input.externalId))
    const over = await recordIncomePayment({ incomeEntryId: row.id, paymentDate: today, amount: 101, reference: "" })
    expect(over.ok).toBe(false)
    if (!over.ok) expect(over.fields?.amount).toMatch(/more than the amount still due/)
    const bad = await recordIncomePayment({ incomeEntryId: row.id, paymentDate: today, amount: 0, reference: "" })
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.fields?.amount).toBeTruthy()
    expect((await recordIncomePayment({ incomeEntryId: row.id, paymentDate: today, amount: 100, reference: "UTR1" })).ok).toBe(true)
    const [after] = await db.select().from(s.incomeEntries).where(eq(s.incomeEntries.id, row.id))
    expect(after.status).toBe("paid")
  })

  it("payment: a retried save with the same submission key records the payment once", async () => {
    actAs(admin)
    const input = income({ amount: 100 })
    expect((await saveIncomeRecord(input)).ok).toBe(true)
    const [row] = await db.select().from(s.incomeEntries).where(eq(s.incomeEntries.externalId, input.externalId))
    const submissionKey = crypto.randomUUID()
    const pay = { incomeEntryId: row.id, paymentDate: today, amount: 100, reference: "UTR-R", submissionKey }
    expect((await recordIncomePayment(pay)).ok).toBe(true)
    // The first save already paid the full balance; the retry must not be refused as an overpayment nor add a row.
    expect((await recordIncomePayment(pay)).ok).toBe(true)
    const rows = await db.select().from(s.incomePayments).where(eq(s.incomePayments.incomeEntryId, row.id))
    expect(rows).toHaveLength(1)
  })

  it("target: valid saves; negative amount and bad date are field errors", async () => {
    actAs(admin)
    const ok = await saveTarget({
      periodType: "month",
      periodStart: today,
      incomeType: "candidate",
      currency: "INR",
      targetAmount: 50000,
      notes: null,
    })
    expect(ok.ok).toBe(true)
    const bad = await saveTarget({
      periodType: "month",
      periodStart: "not-a-date",
      incomeType: "candidate",
      currency: "INR",
      targetAmount: -1,
      notes: null,
    })
    expect(bad.ok).toBe(false)
    if (!bad.ok) {
      expect(bad.fields?.periodStart).toBeTruthy()
      expect(bad.fields?.targetAmount).toBeTruthy()
    }
  })

  it("edit: a form opened before a payment is refused, the same save sent again is not", async () => {
    actAs(admin)
    const input = income({ amount: 100, status: "invoiced" })
    expect((await saveIncomeRecord(input)).ok).toBe(true)
    const [row] = await db.select().from(s.incomeEntries).where(eq(s.incomeEntries.externalId, input.externalId))
    const { externalId, incomeDate, incomeType, status, amount, currency } = input
    const seen = { externalId, incomeDate, incomeType, status, amount, currency, invoiceDate: null, consultantId: null, notes: null }
    const edit = { ...input, id: row.id, seen, notes: "Sent by  post" }
    expect((await saveIncomeRecord(edit)).ok).toBe(true)
    expect((await saveIncomeRecord(edit)).ok).toBe(true)
    expect((await recordIncomePayment({ incomeEntryId: row.id, paymentDate: today, amount: 100, reference: "" })).ok).toBe(true)
    const stale = await saveIncomeRecord({ ...edit, seen: { ...seen, notes: "Sent by  post" }, notes: "Corrected" })
    expect(stale.ok).toBe(false)
    if (!stale.ok) expect(stale.error).toMatch(/changed by someone else/)
    const [after] = await db.select().from(s.incomeEntries).where(eq(s.incomeEntries.id, row.id))
    expect(after).toMatchObject({ status: "paid", notes: "Sent by post" })
  })

  it("edit: proposed -> cancelled saves, tidies the spaces in notes, and is audited", async () => {
    actAs(admin)
    const input = income({ status: "proposed", notes: "" })
    expect((await saveIncomeRecord(input)).ok).toBe(true)
    const [row] = await db.select().from(s.incomeEntries).where(eq(s.incomeEntries.externalId, input.externalId))
    const res = await saveIncomeRecord({ ...input, id: row.id, status: "cancelled", notes: "  Client  withdrew the  offer  " })
    expect(res.ok).toBe(true)
    const [after] = await db.select().from(s.incomeEntries).where(eq(s.incomeEntries.id, row.id))
    expect(after.status).toBe("cancelled")
    expect(after.notes).toBe("Client withdrew the offer")
    const logs = await db
      .select()
      .from(s.auditLogs)
      .where(and(eq(s.auditLogs.entityId, row.id), eq(s.auditLogs.action, "income.update.manual")))
    expect(logs).toHaveLength(1)
  })

  it("targets: a future (next-year) target saves, can be edited in place and deleted, all audited", async () => {
    actAs(admin)
    const year = new Date().getUTCFullYear() + 1
    const base = { periodType: "month" as const, incomeType: "employer" as const, currency: "INR", notes: null }
    const created = await saveTarget({ ...base, periodStart: `${year}-01-15`, targetAmount: 1000 })
    expect(created.ok).toBe(true)
    const [t] = await db
      .select()
      .from(s.targets)
      .where(and(eq(s.targets.periodStart, `${year}-01-01`), eq(s.targets.incomeType, "employer")))
    expect(t).toBeTruthy()
    const edited = await saveTarget({ ...base, id: t.id, periodStart: `${year}-02-10`, targetAmount: 2500, notes: "Q4  push" })
    expect(edited.ok).toBe(true)
    const [after] = await db.select().from(s.targets).where(eq(s.targets.id, t.id))
    expect(after).toMatchObject({ periodStart: `${year}-02-01`, targetAmount: 2500, notes: "Q4  push" })
    // Moving onto a period another target already holds is a field error, not a silent overwrite.
    expect((await saveTarget({ ...base, periodStart: `${year}-03-01`, targetAmount: 10 })).ok).toBe(true)
    const clash = await saveTarget({ ...base, id: t.id, periodStart: `${year}-03-05`, targetAmount: 10 })
    expect(clash.ok).toBe(false)
    if (!clash.ok) expect(clash.fields?.periodStart).toMatch(/already covers/)
    expect((await deleteTarget(t.id)).ok).toBe(true)
    expect(await db.select().from(s.targets).where(eq(s.targets.id, t.id))).toHaveLength(0)
    const again = await deleteTarget(t.id)
    expect(again.ok).toBe(false)
    const actions = (await db.select().from(s.auditLogs).where(eq(s.auditLogs.entityId, t.id))).map((l) => l.action).sort()
    expect(actions).toEqual(["target.delete", "target.save", "target.update"])
  })

  it("unauthenticated and no-permission income saves are refused clearly", async () => {
    actAs(null)
    const anon = await saveIncomeRecord(income())
    expect(anon.ok).toBe(false)
    if (!anon.ok) expect(anon.error).toMatch(/session has ended/)
    actAs(viewer)
    const denied = await saveIncomeRecord(income())
    expect(denied.ok).toBe(false)
    if (!denied.ok) expect(denied.error).toMatch(/permission/)
    actAs(admin)
  })
})

describe("entry validation and error mapping (pure)", () => {
  it("client and server email checks agree, including surrounding spaces", () => {
    for (const ok of ["a@b.co", " first.last+tag@example.com ", ""]) expect(emailProblem(ok)).toBeNull()
    for (const bad of ["a@b", "a@@b.com", "a b@c.com", "a@b..com", "@b.com"]) expect(emailProblem(bad)).toMatch(/valid email/)
    expect(
      candidateInput.safeParse({
        name: "X",
        enquiryDate: today,
        sourceId: "1",
        stageId: "1",
        phone: "",
        email: " a@b.co ",
        jobRole: "",
        location: "",
        assignedTo: "",
        notes: "",
      }).success,
    ).toBe(true)
  })

  it("income schema rejects non-finite and over-precise amounts", () => {
    const base = {
      externalId: "X",
      incomeDate: today,
      incomeType: "candidate",
      status: "expected",
      currency: "INR",
      invoiceDate: "",
      relatedExternalId: "",
      notes: "",
    }
    for (const amount of [0, -1, Number.POSITIVE_INFINITY, 1.234])
      expect(incomeRecordSchema.safeParse({ ...base, amount }).success).toBe(false)
    expect(incomeRecordSchema.safeParse({ ...base, amount: 19.99 }).success).toBe(true)
  })

  it("known database refusals map to specific messages; unknown ones do not", () => {
    const pg = (code: string) => Object.assign(new Error("Failed query: insert into leads …"), { cause: { code } })
    expect(entryDbErrorMessage(pg("42501"))).toMatch(/permission/)
    expect(entryDbErrorMessage(pg("57014"))).toMatch(/took too long/)
    expect(entryDbErrorMessage(pg("23503"))).toMatch(/no longer available/)
    expect(entryDbErrorMessage(pg("XX000"))).toMatch(/busy/)
    expect(entryDbErrorMessage(pg("55P03"))).toMatch(/Another save/)
    expect(entryDbErrorMessage(Object.assign(new Error("closed"), { code: "CONNECTION_CLOSED" }))).toMatch(/busy/)
    expect(entryDbErrorMessage(new Error("boom"))).toBeNull()
  })

  it("form failure message: network, plain user error, and masked/unknown are distinguished", () => {
    expect(saveFailureMessage(new TypeError("fetch failed"))).toMatch(/connection dropped/)
    expect(saveFailureMessage(new Error("You do not have permission to do this."))).toMatch(/permission.*entries are still here/)
    expect(saveFailureMessage(new Error("An error occurred in the Server Components render. digest: 123"))).toMatch(/unexpected reason/)
    expect(saveFailureMessage(new Error("Failed query: insert into leads values ($1)"))).toMatch(/unexpected reason/)
    const masked = saveFailureMessage(new Error("Minified React error #441; visit https://react.dev/errors/441 for the full message"))
    expect(masked).toMatch(/unexpected reason/)
    expect(masked).not.toContain("441")
  })

  it("timing helper is silent unless enabled and logs no values", () => {
    const spy = vi.spyOn(console, "info").mockImplementation(() => {})
    delete process.env.MEPTOR_ENTRY_TIMING
    const off = entryTimer("candidate")
    off.mark("tx")
    off.done("saved")
    expect(spy).not.toHaveBeenCalled()
    process.env.MEPTOR_ENTRY_TIMING = "1"
    const on = entryTimer("candidate")
    on.mark("permission")
    on.done("saved")
    expect(spy.mock.calls[0][0]).toMatch(/\[entry-timing\] candidate total=\d+ms permission=\d+ms outcome=saved/)
    delete process.env.MEPTOR_ENTRY_TIMING
    spy.mockRestore()
  })

  it("contact locks are one statement however many keys", async () => {
    let statements = 0
    await lockContacts(
      {
        execute: async () => {
          statements++
        },
      },
      ["lead:candidate:e:a@b.com", "lead:candidate:p:9811122233"],
    )
    expect(statements).toBe(1)
    await lockContacts(
      {
        execute: async () => {
          statements++
        },
      },
      [],
    )
    expect(statements).toBe(1)
  })

  it("duplicate check can use the 0054 expression index (expression matches the index exactly)", async () => {
    const query = db
      .select({ id: s.leads.id })
      .from(s.leads)
      .where(
        and(
          eq(s.leads.organisationId, TEST_ORG_ID),
          eq(s.leads.leadType, "candidate"),
          duplicateContactCondition({ phone: s.leads.phone, email: s.leads.email }, "9811122233", null),
        ),
      )
      .limit(1)
    const { sql: text, params } = query.toSQL()
    await client.query("set enable_seqscan = off")
    try {
      const plan = await client.query<{ "QUERY PLAN": string }>(`explain ${text}`, params as unknown[])
      const planText = plan.rows.map((r) => r["QUERY PLAN"]).join("\n")
      expect(planText).toContain("leads_org_type_phone_digits_idx")
    } finally {
      await client.query("set enable_seqscan = on")
    }
  })
})
