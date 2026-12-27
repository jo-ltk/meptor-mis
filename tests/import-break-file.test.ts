/** The "break test" workbook (every section, wrong on purpose) through the real steps: recognise, check, save, upload again. */
import { PGlite } from "@electric-sql/pglite"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import ExcelJS from "exceljs"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { addDays } from "@/lib/dates"
import { DATA_TYPES } from "@/lib/domain"
import { detectSection } from "@/lib/imports/detect"
import { suggestMapping } from "@/lib/imports/fields"
import { analyzeFile, commitBatch, stageImport } from "@/lib/imports/service"
import { enumValue } from "@/lib/imports/validate"
import { sha256 } from "@/lib/storage"
import { ensureTestOrganisation, TEST_ORG_ID } from "./helpers/tenant-fixture"

let client: PGlite
let db: Db
const USER = "mgr"
const NOW = new Date().toISOString().slice(0, 10)
const dmy = (iso: string) => iso.split("-").reverse().join("/")
const D = dmy(addDays(NOW, -4))
const P = dmy(addDays(NOW, -3))

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await db.insert(s.user).values([{ id: USER, name: "Manager", email: "mgr@example.com", role: "manager" }])
  await ensureTestOrganisation(db, [{ userId: USER, role: "manager" }])
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

type Cell = string | number | null | { formula: string }
async function workbook(name: string, rows: Cell[][]) {
  const wb = new ExcelJS.Workbook()
  wb.addWorksheet(name).addRows(rows)
  return new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer)
}
async function check(name: string, rows: Cell[][]) {
  const buffer = await workbook(name, rows)
  const [sheet] = await analyzeFile("break.xlsx", buffer, 20000)
  const dataType = detectSection(sheet, DATA_TYPES, "candidate")!
  const { batchId } = await stageImport(db, {
    organisationId: TEST_ORG_ID,
    dataType,
    filename: "break.xlsx",
    storageKey: "imports/2026/12/00000000-0000-0000-0000-000000000000.xlsx",
    buffer,
    fileHash: sha256(buffer),
    sheetName: name,
    columnMap: suggestMapping(dataType, sheet.headers),
    dateFormat: "DMY",
    defaultCurrency: null,
    reportingDate: NOW,
    userId: USER,
  })
  const staged = await db.select().from(s.importRows).where(eq(s.importRows.batchId, batchId))
  const issues = await db.select().from(s.importRowIssues).where(eq(s.importRowIssues.batchId, batchId))
  const row = (n: number) => {
    const r = staged.find((x) => x.rowNumber === n)!
    const own = issues.filter((i) => i.rowId === r.id)
    return { ...r, n: r.normalized as Record<string, unknown>, codes: own.map((i) => i.code), text: own.map((i) => i.message).join(" "), values: own.map((i) => i.value) }
  }
  return { dataType, row, save: () => commitBatch(db, { batchId, userId: USER, acknowledgeDuplicateFile: true }) }
}

describe("odd text", () => {
  it("keeps a row whose long text is cut in the middle of an emoji, and every issue stays with its own row", async () => {
    const { row, save } = await check("Candidates", [
      ["ID", "Name", "Phone", "Enquiry Date", "Notes"],
      ["ODD-1", "Asha", "9847011111", D, `${"x".repeat(1999)}😀 end`],
      ["ODD-2", "Ravi", "9847022222", `${"y".repeat(199)}😀`, "മലയാളം 😀 \"quoted\" \\ back"],
      ["ODD-3", "Meera", "9847033333", D, "ok"],
    ])
    expect(String(row(2).n.notes)).toHaveLength(2000)
    const cut = (v: string | null) => v?.startsWith("yyy") && v.length === 200
    expect(row(3).values.some(cut)).toBe(true)
    for (const n of [2, 4]) expect(row(n).values.some(cut)).toBe(false)
    expect((row(3).raw as Record<string, unknown>).Notes).toBe('മലയാളം 😀 "quoted" \\ back')
    expect((await save()).inserted).toBe(3)
  })
})

describe("income", () => {
  const H = ["Income Date", "Income Type", "Amount", "Currency", "Status", "Payment Date", "Amount Paid", "Reference"]
  it("saves recruitment and pending rows, and refuses only what is really wrong", async () => {
    const c = await check("Income Chaos", [
      H,
      [D, "Recruitment", 50000, "INR", "Paid", P, 50000, "QA-REF-1"],
      [D, "Recruitment", 50000, "INR", "Paid", P, 50000, "QA-REF-1 duplicate payment"],
      [D, "BD", -1000, "INR", "Paid", P, -1000, "Negative amount"],
      [D, "Unknown Type", "abc", "XYZ", "Banana", null, null, "Text amount"],
      ["31/12/2099", "Recruitment", 10000, "INR", "Pending", null, null, "Future income"],
      [D, "Candidate recruitment", 900, "INR", "Pending", null, null, "QA-REF-2"],
    ])
    expect(c.dataType).toBe("income")
    expect(c.row(2)).toMatchObject({ status: "new", n: { income_type: "employer" } })
    expect(c.row(2).text).toMatch(/saved as Employer recruitment/)
    expect(c.row(3)).toMatchObject({ status: "possible_duplicate" }) // left out unless picked: the money would count twice
    expect(c.row(3).text).toMatch(/Same date, type, amount and payment as row 2/)
    expect(c.row(4).status).toBe("invalid")
    expect(c.row(4).text).toMatch(/Business Development/)
    expect(c.row(4).codes).not.toContain("incomplete_payment")
    expect(c.row(4).codes).not.toContain("paid_without_payment")
    expect(c.row(5).status).toBe("invalid")
    expect(c.row(6)).toMatchObject({ status: "invalid" })
    expect(c.row(6).codes).toEqual(expect.arrayContaining(["future_date"]))
    expect(c.row(7)).toMatchObject({ status: "new", n: { income_type: "candidate", status: "expected" } })
    expect(await c.save()).toMatchObject({ inserted: 2, skipped: 1, rejected: 3 })
  })
  it("a guessed type never replaces the type staff chose", async () => {
    const c = await check("Income", [H, [D, "Recruitment", 950, "INR", "Pending", null, null, "QA-REF-2"]])
    expect(c.row(2)).toMatchObject({ status: "update", changes: { amount: { from: 900, to: 950 } } })
    expect(c.row(2).changes).not.toHaveProperty("income_type")
    await c.save()
    const [saved] = await db.select().from(s.incomeEntries).where(eq(s.incomeEntries.externalId, "QA-REF-2"))
    expect(saved).toMatchObject({ incomeType: "candidate", amount: 950 })
  })
  it("half a payment is still refused", async () => {
    const c = await check("Income", [H, [D, "Employer", 10, "INR", "Paid", P, "abc", "QA-HALF"], [D, "Employer", 10, "INR", "Paid", null, 10, "QA-HALF-2"]])
    expect(c.row(2)).toMatchObject({ status: "invalid" })
    expect(c.row(3)).toMatchObject({ status: "invalid" })
  })
})

describe("targets", () => {
  it("saves recruitment targets once and never guesses an unreadable period", async () => {
    const c = await check("Targets Chaos", [
      ["Period Type", "Period Start", "Income Type", "Target Amount", "Currency"],
      ["Monthly", "01/12/2026", "Recruitment", 500000, "INR"],
      ["Monthly", "01/12/2026", "Recruitment", 500000, "INR"],
      ["Banana", "01/12/2026", "Employer", 5000, "INR"],
      ["Yearly", "01/04/2026", "BD", 0, "INR"],
      ["Financial year", "01/04/2026", "All income", 7, "INR"],
    ])
    expect([2, 3, 4, 5, 6].map((n) => c.row(n).status)).toEqual(["new", "duplicate_in_file", "invalid", "invalid", "new"])
    expect(c.row(6).n).toMatchObject({ period_type: "year", income_type: "all" })
    // The repeated row has nothing to fix: it counts as skipped, as the preview said.
    expect(await c.save()).toMatchObject({ inserted: 2, skipped: 1, rejected: 2 })
  })
})

describe("candidates", () => {
  const H = ["Person", "Cell", "Work Type", "Place of Work", "Enquiry Date", "Remarks"]
  const rows: Cell[][] = [
    H,
    ["QA Placeholder", "9999999999", "Cook", "Kottayam", D, null],
    ["QA Other Cook", "9999999999", "Cook", "Kollam", D, null],
    ["QA Formula", "9847011006", "Electrician", "Kannur", D, { formula: "2+2 formula text" }],
    ["QA No Phone", null, "Data Entry", "Malappuram", null, null],
    ["QA Short Phone", "12345", "Sales", "Calicut", D, null],
  ]
  it("a number the forms refuse is refused here too, and an unreadable formula is mentioned", async () => {
    const c = await check("Candidates", rows)
    expect([2, 3, 4, 5, 6].map((n) => c.row(n).status)).toEqual(["invalid", "invalid", "new", "new", "invalid"])
    expect(c.row(2).text).toMatch(/looks made up/)
    expect(c.row(4).text).toMatch(/formula in "Remarks"/)
    expect(await c.save()).toMatchObject({ inserted: 2, rejected: 3 })
  })
  it("the same file again adds nobody, with or without a usable phone", async () => {
    expect(await (await check("Candidates", rows)).save()).toMatchObject({ inserted: 0, skipped: 2, rejected: 3 })
  })
  it("same name without a phone but another place or day is another person", async () => {
    const c = await check("Candidates", [
      H,
      ["QA No Phone", null, "Data Entry", "Kochi", null, null],
      ["QA No Phone", null, "Data Entry", "Malappuram", P, null],
    ])
    expect([c.row(2).status, c.row(3).status]).toEqual(["new", "new"])
  })
})

describe("employers", () => {
  it("a wrong number of positions is refused as in the form; so are words, instead of being left empty", async () => {
    const c = await check("Employers", [
      ["Company", "SPOC", "Mob No", "Positions Required"],
      ["QA Negative", "Tom", "9847022004", -3],
      ["QA Text Number", "Ann", "9847022005", "five"],
    ])
    expect(c.row(2)).toMatchObject({ status: "invalid" })
    expect(c.row(3)).toMatchObject({ status: "invalid" })
    expect(c.row(3).text).toMatch(/five/)
  })
})

describe("one sheet with every department", () => {
  it("adds the candidates and refuses companies and payments instead of saving them as people", async () => {
    const c = await check("Mixed All Departments", [
      ["Name", "Phone", "Place", "Position", "Company", "Service", "Amount", "Date"],
      ["QA Mixed Candidate", "9847044001", "Kochi", "HR", null, null, null, D],
      ["QA Mixed Employer", "9847044002", "Thrissur", null, "QA Mixed Co", null, null, D],
      ["QA Mixed HR", "9847044003", "Calicut", null, "QA Mixed Co", "Payroll", null, D],
      ["QA Mixed Income", null, null, null, null, null, 25000, D],
    ])
    expect([2, 3, 4, 5].map((n) => c.row(n).status)).toEqual(["new", "invalid", "invalid", "invalid"])
    expect(c.row(3).text).toMatch(/looks like an employer/)
    expect(c.row(4).text).toMatch(/looks like an HR service enquiry/)
    expect(c.row(5).text).toMatch(/looks like a payment/)
  })
  it("a candidate list that also has the present company is untouched", async () => {
    const c = await check("Candidates", [
      ["Name", "Phone", "Position", "Company"],
      ["QA Working", "9847044010", null, "Present Employer"],
    ])
    expect(c.row(2).status).toBe("new")
  })
})

it("a real option always wins over its everyday word", () => {
  expect(enumValue("Pending", ["pending", "expected"])).toBe("pending")
  expect(enumValue("Pending", ["proposed", "expected"])).toBe("expected")
})
