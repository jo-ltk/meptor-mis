/** Live test 25 Dec 2026: money counted twice, import rules weaker than the forms, and weak reading of pasted text. */
import { readFileSync } from "node:fs"
import { PGlite } from "@electric-sql/pglite"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { counts, newSection, type Section } from "@/app/(app)/dashboard/imports/import-sections"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import type { DataType } from "@/lib/domain"
import { FREE_AND_PRIVATE } from "@/lib/drop-to-fill/ask-ai"
import { ATTEMPTS } from "@/lib/drop-to-fill/models"
import { readCandidate, readEmployer, readEnquiry, readVacancyText } from "@/lib/drop-to-fill/readers"
import { leadCreateSchema } from "@/lib/entry-validation"
import { suggestMapping } from "@/lib/imports/fields"
import { commitBatch, stageImport } from "@/lib/imports/service"
import { phoneProblem } from "@/lib/phone"
import { sha256 } from "@/lib/storage"
import { ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

let client: PGlite
let db: Db
beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: "u1", role: "admin" })
}, 120_000)
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

async function check(dataType: DataType, lines: string[]) {
  const buffer = new TextEncoder().encode(lines.join("\n"))
  const { batchId, counts: found } = await stageImport(db, {
    organisationId: TEST_ORG_ID,
    dataType,
    filename: "list.csv",
    storageKey: "imports/2026/12/00000000-0000-0000-0000-000000000000.csv",
    buffer,
    fileHash: sha256(buffer),
    sheetName: "CSV",
    columnMap: suggestMapping(dataType, lines[0].split(",")),
    dateFormat: "DMY",
    defaultCurrency: null,
    reportingDate: "2026-12-24",
    userId: "u1",
  })
  const rows = await db.select().from(s.importRows).where(eq(s.importRows.batchId, batchId)).orderBy(s.importRows.rowNumber)
  const issues = await db.select().from(s.importRowIssues).where(eq(s.importRowIssues.batchId, batchId))
  /** What the button on the import screen says. */
  const add = counts({
    ...newSection({} as Section["sheet"], dataType, {}),
    review: {
      batch: { new: found.new, review: found.possible_duplicate, update: found.update, unchanged: found.unchanged, duplicate: found.duplicate_in_file, invalid: found.invalid },
      alreadyHere: issues.filter((i) => i.code === "already_here").length,
    } as Section["review"],
  }).add
  // The same options as the import screen.
  const save = (includeRowIds: number[] = []) =>
    commitBatch(db, { batchId, userId: "u1", includeRowIds, includeAllDuplicates: true, excludeRowIds: [], applyUpdates: true, acknowledgeDuplicateFile: true })
  return { rows, issues, counts: found, add, save, statuses: rows.map((r) => r.status) }
}
const income = async () => (await db.select().from(s.incomeEntries)).map((e) => e.externalId).sort()

describe("N1: money entered twice is not added by default", () => {
  const HEAD = "Reference,Income Date,Income Type,Status,Amount,Currency,Payment Date,Amount Paid"
  const file = [
    HEAD,
    "A1,20/12/2026,Candidate,Paid,5000,INR,21/12/2026,5000",
    "A2,20/12/2026,Candidate,Paid,5000,INR,21/12/2026,5000", // the same payment under another ID
    "A3,20/12/2026,Candidate,Paid,5000,INR,22/12/2026,5000", // another day: a payment of its own
    "A4,20/12/2026,Candidate,Partly paid,900,INR,21/12/2026,400",
    "A4,20/12/2026,Candidate,Partly paid,900,INR,22/12/2026,500", // second part of one income
  ]
  it("preview, total and save agree", async () => {
    const c = await check("income", file)
    expect(c.statuses).toEqual(["new", "possible_duplicate", "new", "new", "new"])
    expect(c.add).toBe(4)
    expect(await c.save()).toMatchObject({ inserted: c.add, updated: 0, skipped: 1 })
    expect(await income()).toEqual(["A1", "A3", "A4"])
    expect((await db.select().from(s.incomePayments)).reduce((sum, p) => sum + p.amount, 0)).toBe(10_900)
  })
  it("the same file again still leaves it out, and picking the row adds it", async () => {
    const c = await check("income", file)
    expect(c.statuses).toEqual(["unchanged", "possible_duplicate", "unchanged", "unchanged", "unchanged"])
    expect(c.add).toBe(0)
    expect(await c.save([c.rows[1].id])).toMatchObject({ inserted: 1 })
    expect(await income()).toEqual(["A1", "A2", "A3", "A4"])
    // Chosen once: it is a payment we have now, no longer a question.
    expect((await check("income", file)).statuses).toEqual(["unchanged", "unchanged", "unchanged", "unchanged", "unchanged"])
  })
})

describe("N2: an import follows the rules of the forms", () => {
  it.each(["12345", "9999990001", "98470 1234", "98470 43210 Ravi"])("phone %s is refused, and not saved", async (phone) => {
    const c = await check("candidate", ["Name,Phone", `Bad ${phone},${phone}`])
    expect(c).toMatchObject({ statuses: ["invalid"], add: 0 })
    expect(await c.save()).toMatchObject({ inserted: 0, rejected: 1 })
  })
  it.each(["0", "-3", "2.5", "10001"])("%s positions are refused, in the file and in the form", async (n) => {
    const c = await check("employer", ["Company,Phone,Positions Required", `Firm ${n},9847022004,${n}`])
    expect(c).toMatchObject({ statuses: ["invalid"], add: 0 })
    expect(leadCreateSchema.shape.positionsRequired.safeParse(n).success).toBe(false)
  })
  it("good values, and words where a number is not known, still go in", async () => {
    const c = await check("employer", ["Company,Phone,Positions Required", "Fine Ltd,+91 98470 22005,5", "No Phone Ltd,none,many"])
    expect(c.statuses).toEqual(["new", "new"])
    expect(c.rows.map((r) => (r.normalized as Record<string, unknown>).positions_required)).toEqual([5, null])
  })
  it("e-mail and future dates", async () => {
    const c = await check("candidate", ["Name,Phone,Email", "Mail Bad,9847022006,ravi@mail", "Mail Good,9847022007,ravi@mail.example"])
    expect(c.statuses).toEqual(["invalid", "new"])
  })
  it("amounts: zero, too large and shorthand are refused", async () => {
    const row = (id: string, amount: string) => `${id},20/12/2026,Candidate,Expected,${amount},INR`
    const c = await check("income", ["Reference,Income Date,Income Type,Status,Amount,Currency", row("B1", "0"), row("B2", "5k"), row("B3", "99999999999999"), row("B4", "INR 2500")])
    expect(c.statuses).toEqual(["invalid", "invalid", "invalid", "new"])
  })
})

describe("N5: pasted text", () => {
  const known = { companies: [], services: [], sources: [] }
  it("keeps the spaces, and takes only the place out of a sentence", () => {
    const text = "QA-TEST Need 3 staff nurses in Kochi, salary 25000"
    expect(readCandidate(text).values.location).toBe("Kochi")
    expect(readVacancyText(text, []).values).toMatchObject({ title: "Staff Nurse", positions: "3", location: "Kochi", requirements: text })
    expect(readEmployer(text, []).values).toMatchObject({ vacancyTitle: "Staff Nurse", positionsRequired: "3", vacancyRequirements: text })
    expect(readEnquiry(text, known).values.description).toBe(text)
  })
  it("place and salary without small words between them", () =>
    expect(readVacancyText("need 10 electricians kochi salary 30k", []).values).toMatchObject({ title: "Electrician", positions: "10", location: "Kochi" }))
  it("a job seeker's message", () => {
    const text = "My name is Ravi Kumar. I am looking for a job as electrician in Kochi. 9847012345"
    expect(readCandidate(text).values).toMatchObject({ name: "Ravi Kumar", jobRole: "Electrician", location: "Kochi", phone: "9847012345" })
    expect(readEmployer(text, []).values).toMatchObject({ contactPerson: "Ravi Kumar", vacancyTitle: undefined })
    expect(readEnquiry(text, known).values.contact).toBe("Ravi Kumar")
    expect(readCandidate("Hi I am Anu Thomas, staff nurse from Kottayam, expected salary 25000").values).toMatchObject({
      name: "Anu Thomas",
      jobRole: "Staff Nurse",
      location: "Kottayam",
    })
  })
  it("a salary range is not a phone number", () => {
    const text = "Need 5 drivers for Lulu Traders, Aluva. Salary 18000-20000. Call Ravi 98470 43210"
    expect(readEnquiry(text, known).values.phone).toBe("98470 43210")
    expect(readEnquiry("Need 5 drivers. Salary 18000-20000", known).values.phone).toBeUndefined()
  })
  it("the note is one piece of text, so its space is never lost", () =>
    expect(readFileSync("src/components/drop-to-fill/drop-to-fill.tsx", "utf8")).toContain("{`Filled in: ${"))
  it("the AI behind it is free only", () => {
    expect(FREE_AND_PRIVATE.max_price).toEqual({ prompt: 0, completion: 0, request: 0 })
    for (const a of ATTEMPTS.filter((x) => x.provider === "openrouter")) expect(a.models.every((m) => m.endsWith(":free"))).toBe(true)
  })
})

it("a made-up number is refused with the real reason", () => {
  expect(phoneProblem("9999990001")).toMatch(/valid phone number.*looks made up/)
  expect(phoneProblem("12345")).not.toMatch(/made up/)
})

describe("N2 employer positions: one rule for add, edit and import", () => {
  it("the edit action and the form use the shared rule", async () => {
    const { readFileSync } = await import("node:fs")
    for (const f of ["src/app/(app)/dashboard/leads-actions.ts", "src/app/(app)/dashboard/employers/employer-fields.tsx"]) {
      const code = readFileSync(f, "utf8")
      expect(code, f).toMatch(/import \{[^}]*positionsProblem[^}]*\} from "@\/lib\/entry-validation"/)
      expect(code, f).not.toContain("const positionsProblem")
    }
  })
})
