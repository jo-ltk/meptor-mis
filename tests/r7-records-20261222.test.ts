/** Polish round 7 of 2026-12-22, database side (F6, F7, F8, F10): the real actions, services, import and report engine on in-memory PostgreSQL. */
import { readFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { PGlite } from "@electric-sql/pglite"
import { and, eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const { auth } = vi.hoisted(() => ({
  auth: { user: { id: "r7-admin", name: "Asha Admin", email: "r7-admin@example.com", role: "admin", activeOrganisationId: null as string | null } },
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
    requireModule: async () => {},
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

import { createCandidateAction, createRecruitmentLeadAction } from "@/app/(app)/dashboard/candidate-actions"
import { getLeadDetail, updateRecruitmentLead } from "@/app/(app)/dashboard/leads-actions"
import { deleteVacancyAction, setVacancyStatusAction } from "@/app/(app)/dashboard/recruitment-actions"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { auditActionLabel } from "@/lib/audit-format"
import { addDays, today } from "@/lib/dates"
import { suggestMapping } from "@/lib/imports/fields"
import { commitBatch, stageImport } from "@/lib/imports/service"
import { factAfterEdit, pendingEdits, type LeadFact } from "@/lib/lead-figures"
import { createSubmission, deleteVacancy, saveVacancy, vacanciesPageData } from "@/lib/recruitment/service"
import { loadEngine } from "@/lib/reporting/load"
import { originText } from "@/lib/stage-history"
import { sha256 } from "@/lib/storage"
import { ensureTestOrganisation, ensureTestUserWithOrg } from "./helpers/tenant-fixture"

/** The organisation that ensureDefaults gives its stages and sources. */
const TEST_ORG_ID = "00000000-0000-4000-8000-000000000001"

let client: PGlite
let db: Db
const actor = { id: auth.user.id, email: auth.user.email }
beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: auth.user.id, name: auth.user.name, email: auth.user.email, role: "admin" }, TEST_ORG_ID)
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

async function manual(leadType: "candidate" | "employer", name: string) {
  const [stage] = await db.select().from(s.stageDefinitions).where(and(eq(s.stageDefinitions.leadType, leadType), eq(s.stageDefinitions.organisationId, TEST_ORG_ID), eq(s.stageDefinitions.category, "open"))).orderBy(s.stageDefinitions.rank).limit(1)
  const [source] = await db.select().from(s.leadSources).where(eq(s.leadSources.organisationId, TEST_ORG_ID)).limit(1)
  const f = new FormData()
  for (const [k, v] of Object.entries({ leadType, name, enquiryDate: today(), sourceId: String(source.id), stageId: String(stage.id) })) f.set(k, v)
  const saved = await (leadType === "candidate" ? createCandidateAction : createRecruitmentLeadAction)(f)
  if (saved && "error" in saved && saved.error) throw new Error(JSON.stringify(saved))
  const [row] = await db.select({ id: s.leads.id }).from(s.leads).where(eq(s.leads.name, name))
  return row.id
}
const detailOf = async (id: string) => {
  const d = await getLeadDetail(id)
  if (!d.ok) throw new Error(d.error)
  return d.data
}

describe("F6 deleting a closed vacancy", () => {
  const add = async (employerLeadId: string, title: string, status: "open" | "closed" = "closed") =>
    (await saveVacancy(db, TEST_ORG_ID, actor, {
      employerLeadId, title, positions: 2, location: "Kochi", status, requirements: "ICU", openedDate: "2026-12-02", closedDate: status === "closed" ? "2026-12-03" : "",
    })).id
  const exists = async (id: string) => (await db.select({ id: s.vacancies.id }).from(s.vacancies).where(eq(s.vacancies.id, id))).length === 1

  it("an open one is refused; once closed it goes, with one audit row that says what it was", async () => {
    const employerId = await manual("employer", "Delete Hospital")
    const id = await add(employerId, "QA leftover", "open")
    expect(await deleteVacancyAction({ id })).toMatchObject({ ok: false, error: "Close the vacancy before deleting it." })
    expect(await exists(id)).toBe(true)
    expect(await setVacancyStatusAction({ id, status: "closed" })).toMatchObject({ ok: true })
    expect(await deleteVacancyAction({ id })).toMatchObject({ ok: true, data: { id } })
    expect(await exists(id)).toBe(false)
    expect((await vacanciesPageData(db, TEST_ORG_ID)).vacancies.some((v) => v.id === id)).toBe(false)
    const audits = await db.select().from(s.auditLogs).where(and(eq(s.auditLogs.entityId, id), eq(s.auditLogs.action, "vacancy.delete")))
    expect(audits).toHaveLength(1)
    expect(audits[0].details).toMatchObject({ title: "QA leftover", employer: "Delete Hospital", positions: 2 })
    expect(auditActionLabel("vacancy.delete")).toBe("Deleted a closed vacancy")
    // Sent twice (two tabs): the second says it is gone.
    expect(await deleteVacancyAction({ id })).toMatchObject({ ok: false, error: "This vacancy could not be found. It may already have been deleted." })
  })

  it("one that CVs were shared for is kept, with its CVs", async () => {
    const employerId = await manual("employer", "Keep Hospital")
    const candidateLeadId = await manual("candidate", "Shared Candidate")
    const vacancyId = await add(employerId, "Shared role", "open")
    await createSubmission(db, TEST_ORG_ID, actor, { candidateLeadId, vacancyId, sharedDate: "2026-12-05" })
    await setVacancyStatusAction({ id: vacancyId, status: "closed" })
    expect(await deleteVacancyAction({ id: vacancyId })).toMatchObject({ ok: false, error: expect.stringMatching(/CVs were shared/) })
    const [kept] = await db.select().from(s.candidateSubmissions).where(eq(s.candidateSubmissions.candidateLeadId, candidateLeadId))
    expect(kept.vacancyId).toBe(vacancyId)
  })

  it("administrators only, and never another organisation's", async () => {
    const id = await add(await manual("employer", "Role Hospital"), "Role check")
    for (const role of ["manager", "employee", "viewer"]) {
      auth.user.role = role
      expect((await deleteVacancyAction({ id })).ok, role).toBe(false)
    }
    auth.user.role = "admin"
    const other = "00000000-0000-0000-0000-000000000002"
    await ensureTestOrganisation(db, [], { id: other, name: "Other Org", slug: "other-org" })
    await expect(deleteVacancy(db, other, actor, { id })).rejects.toThrow("could not be found")
    expect(await exists(id)).toBe(true)
  })

  it("works for a vacancy an archived employer left stored as open: the page shows it as closed", async () => {
    const employerId = await manual("employer", "Archived Hospital")
    const id = await add(employerId, "Left open", "open")
    await db.update(s.leads).set({ archivedAt: new Date(), archiveReason: "Left" }).where(eq(s.leads.id, employerId))
    expect((await vacanciesPageData(db, TEST_ORG_ID)).vacancies.find((v) => v.id === id)?.status).toBe("closed")
    expect(await deleteVacancyAction({ id })).toMatchObject({ ok: true })
  })
})

describe("F7 the stage and source charts follow an edit", () => {
  it("open stage to open stage: marked as waiting until the refreshed figures hold it", async () => {
    const id = await manual("candidate", "Chart Candidate")
    const load = async () => {
      const m = await loadEngine(db, { today: today(), money: false })
      const l = m.leadsOf({ type: "candidate" }).find((x) => x.id === id)!
      const fact: LeadFact = {
        id, listed: true, inPeriod: true, platform: l.platform, won: false, lost: false, open: true, overdue: false,
        charted: { enquiryDate: l.enquiryDate, stage: m.currentStage(l)?.label ?? null, source: l.sourceName ?? null },
      }
      return { fact, spread: Object.fromEntries(m.stageDistribution("candidate").map((d) => [d.stage.label, d.count])) }
    }
    const before = await load()
    const { lead, stages } = await detailOf(id)
    const next = stages.find((x) => x.id !== lead.stageId && x.category === "open")!
    const f = new FormData()
    const form = { id, leadType: "candidate", name: lead.name, enquiryDate: lead.enquiryDate, sourceId: String(lead.sourceId), stageId: String(next.id), version: lead.version }
    for (const [k, v] of Object.entries(form)) f.set(k, v)
    expect(await updateRecruitmentLead(f)).toEqual({ ok: true, data: true })
    const after = factAfterEdit(
      before.fact,
      { enquiryDate: lead.enquiryDate, platform: null, category: "open", stageChangedOn: today(), followUp: null, charted: { stage: next.label } },
      { from: addDays(today(), -30), to: today(), today: today(), platform: null },
    )
    const edit = [{ before: before.fact, after }]
    expect(pendingEdits(edit, [before.fact])).toHaveLength(1)
    const now = await load()
    expect(now.fact).toEqual(after)
    expect(pendingEdits(edit, [now.fact])).toHaveLength(0)
    expect(now.spread[next.label]).toBe((before.spread[next.label] ?? 0) + 1)
  })
})

describe("F8 how a record was created", () => {
  const H = ["external_id", "enquiry_date", "candidate_name", "phone", "email", "source", "current_stage"]
  async function importFile(rows: string[][], name: string) {
    const buffer = new TextEncoder().encode([H, ...rows].map((r) => r.map((c) => `"${c}"`).join(",")).join("\n"))
    const { batchId } = await stageImport(db, {
      organisationId: TEST_ORG_ID, dataType: "candidate", filename: name, storageKey: "imports/2026/12/00000000-0000-0000-0000-000000000000.csv",
      buffer, fileHash: sha256(buffer), sheetName: "CSV", columnMap: suggestMapping("candidate", H), dateFormat: "DMY", defaultCurrency: null,
      reportingDate: today(), userId: auth.user.id,
    })
    return commitBatch(db, { batchId, userId: auth.user.id, acknowledgeDuplicateFile: true })
  }
  const label = async (id: string) => originText((await detailOf(id)).lead.origin)
  const byName = async (name: string) => (await db.select({ id: s.leads.id }).from(s.leads).where(eq(s.leads.name, name)))[0].id

  it("a real import says so, a record typed in says manually", async () => {
    expect(await importFile([["IMP-1", "01/12/2026", "Imported Asha", "9000000101", "", "Google", "Contacted"]], "one.csv")).toMatchObject({ inserted: 1 })
    expect(await label(await byName("Imported Asha"))).toContain("Created by an import")
    expect(await label(await manual("candidate", "Typed Ravi"))).toContain("Created manually")
  })

  it("editing an imported record by hand, or updating it by a later import, does not change how it was created", async () => {
    await importFile([["IMP-1", "01/12/2026", "Imported Asha", "9000000101", "", "Google", "Screening"]], "two.csv")
    expect(await label(await byName("Imported Asha"))).toContain("Created by an import")
    // A manual record given an ID and then matched by an import stays a manual one.
    const id = await manual("candidate", "Typed Meera")
    await db.update(s.leads).set({ externalId: "IMP-2" }).where(eq(s.leads.id, id))
    expect(await importFile([["IMP-2", "02/12/2026", "Typed Meera", "9000000102", "", "Google", "Contacted"]], "three.csv")).toMatchObject({ inserted: 0 })
    expect(await label(id)).toContain("Created manually")
  })
})

describe("F10 the owner's file for migration 0063", () => {
  const lf = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n")
  it("runs the migration itself, records its hash once and ends with 0 names left, twice in a row", async () => {
    const migration = lf("drizzle/0063_qa_hark_name_repair.sql")
    const file = lf("docs/production/APPLY-0063.sql")
    const hash = createHash("sha256").update(migration).digest("hex")
    expect(file).toContain(migration.trim())
    expect(file.split(hash)).toHaveLength(4)
    const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as { entries: { tag: string; when: number }[] }
    expect(file).toContain(`'${hash}', ${journal.entries.find((e) => e.tag === "0063_qa_hark_name_repair")!.when}`)

    const id = await manual("candidate", "Repair me")
    const real = await manual("candidate", "Real Name")
    await db.update(s.leads).set({ name: "QA-HARK Candidate 1A-HARK Candidate 1 (Edited)" }).where(eq(s.leads.id, id))
    for (let run = 0; run < 2; run++) {
      const results = await client.exec(file)
      expect(results.at(-1)!.rows).toEqual([{ doubled_names_left: 0, recorded: 1 }])
    }
    const nameOf = async (x: string) => (await db.select({ name: s.leads.name }).from(s.leads).where(eq(s.leads.id, x)))[0].name
    expect(await nameOf(id)).toBe("QA-HARK Candidate 1 (Edited)")
    expect(await nameOf(real)).toBe("Real Name")
    // The check in the owner's notes is the same query.
    expect(lf("docs/production/OWNER-ACTIONS-20261222.md")).toContain(String.raw`WHERE name ~ '^QA-HARK (.+)( \([^()]*\))?Q?A-HARK \1( \([^()]*\))?$'`)
  })
})
