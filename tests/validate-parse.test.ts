import ExcelJS from "exceljs"
import { createRequire } from "node:module"
import { describe, expect, it } from "vitest"
import { DEFAULT_LOOKUPS, DEFAULT_SOURCES, DEFAULT_STAGES } from "@/lib/config/defaults"
import { normaliseKey, type LeadType } from "@/lib/domain"
import { safeCell, toCsv } from "@/lib/export"
import { suggestMapping, templateColumns } from "@/lib/imports/fields"
import { detectKind, FileRejectedError, parseCsv, parseFile, parseXlsx } from "@/lib/imports/parse"
import {
  cleanText,
  enumValue,
  normalisePhone,
  parseNumber,
  validateRow,
  type StageInfo,
  type ValidationContext,
} from "@/lib/imports/validate"
import { can, ROLES, type Permission } from "@/lib/permissions"

let id = 0
const stages: StageInfo[] = (["candidate", "employer", "hr_service"] as LeadType[]).flatMap((t) => {
  let rank = 0
  return DEFAULT_STAGES[t].map((s) => ({
    id: ++id,
    leadType: t,
    key: s.key,
    label: s.label,
    rank: s.category === "open" || s.category === "won" ? ++rank : null,
    category: s.category,
    dateField: s.dateField ?? null,
    isActive: true,
  }))
})
const stageAliases = new Map<string, number>()
for (const t of ["candidate", "employer", "hr_service"] as LeadType[])
  for (const s of DEFAULT_STAGES[t])
    for (const a of s.aliases ?? [])
      stageAliases.set(`${t}|${normaliseKey(a)}`, stages.find((x) => x.leadType === t && x.key === s.key)!.id)
const sources = DEFAULT_SOURCES.map((s, i) => ({ id: i + 1, name: s.name, platform: s.platform }))
const sourceAliases = new Map<string, number>()
DEFAULT_SOURCES.forEach((s, i) => s.aliases.forEach((a) => sourceAliases.set(normaliseKey(a), i + 1)))

function ctx(dataType: ValidationContext["dataType"], over: Partial<ValidationContext> = {}): ValidationContext {
  return {
    dataType,
    dateFormat: "DMY",
    defaultCurrency: null,
    currencies: ["INR", "AED", "USD", "SGD"],
    stages,
    stageAliases,
    sources,
    sourceAliases,
    lookups: DEFAULT_LOOKUPS,
    today: "2026-11-18",
    fyStartMonth: 4,
    ...over,
  }
}
const identity = (keys: string[]) => Object.fromEntries(keys.map((k) => [k, k]))

describe("source normalisation (frappe test_meta_source_normalised)", () => {
  const m = identity(templateColumns("candidate"))
  const row = (source: string) =>
    validateRow(ctx("candidate"), m, {
      external_id: "C1",
      enquiry_date: "18/11/2026",
      candidate_name: "A",
      source,
      current_stage: "New Enquiry",
      phone: "9847043210",
    })
  it("Facebook / Instagram / FB → Meta Ads", () => {
    for (const s of ["Facebook", "instagram", "FB", " Meta "]) expect(row(s).normalized.platform).toBe("meta")
  })
  it("Google variants → Google Ads", () => {
    expect(row("google").normalized.source_name).toBe("Google Ads")
    expect(row("AdWords").normalized.platform).toBe("google")
  })
  it("unknown sources fall back to Other with a warning (client sheets import as-is)", () => {
    const r = row("Billboard")
    expect(r.issues.find((i) => i.code === "unknown_source")?.severity).toBe("warning")
    expect(r.normalized.source_name).toBe("Other")
    expect(r.issues.filter((i) => i.severity === "error")).toEqual([])
  })
})

describe("row validation", () => {
  const m = identity(templateColumns("candidate"))
  it("valid row with stage alias and milestone dates", () => {
    const r = validateRow(ctx("candidate"), m, {
      external_id: "C9",
      enquiry_date: "01/11/2026",
      candidate_name: "Asha",
      source: "Google Ads",
      current_stage: "suitable",
      cv_shared_date: "05/11/2026",
      email: "ASHA@EXAMPLE.COM",
      phone: "+91 98470-43210",
      extra_col: "kept",
    })
    expect(r.issues.filter((i) => i.severity === "error")).toEqual([])
    expect(r.normalized).toMatchObject({
      stage_key: "suitable",
      enquiry_date: "2026-11-01",
      cv_shared_date: "2026-11-05",
      email: "asha@example.com",
      phone: "+919847043210",
      name: "Asha",
    })
    expect(r.normalized.extra).toEqual({ extra_col: "kept" })
  })
  it("name-only client sheet imports with defaults (today / Other / New Enquiry), no errors", () => {
    const r = validateRow(ctx("candidate"), { candidate_name: "Name", phone: "Mobile" }, { Name: "AKSHAY GOPINATH", Mobile: "9847043210" })
    expect(r.issues.filter((i) => i.severity === "error")).toEqual([])
    expect(r.normalized).toMatchObject({
      name: "AKSHAY GOPINATH",
      enquiry_date: "2026-11-18",
      source_name: "Other",
      stage_key: "new_enquiry",
    })
    expect(r.issues.filter((i) => i.code === "defaulted")).toHaveLength(3)
  })
  it("name in the enquiry-date column does not reject the row", () => {
    const r = validateRow(ctx("candidate"), m, { enquiry_date: "AKSHAY GOPINATH", candidate_name: "AKSHAY GOPINATH" })
    expect(r.issues.filter((i) => i.severity === "error")).toEqual([])
    expect(r.normalized.enquiry_date).toBe("2026-11-18")
  })
  it("flags missing mandatory fields, invalid dates, unknown stage, bad email and future dates", () => {
    const r = validateRow(ctx("candidate"), m, {
      enquiry_date: "32/13/2026",
      candidate_name: "",
      source: "Meta",
      current_stage: "Waiting room",
      email: "nope",
    })
    const codes = r.issues.map((i) => `${i.severity}:${i.code}`)
    expect(codes).toContain("warning:invalid_date")
    expect(codes).toContain("error:missing_required")
    expect(codes).toContain("warning:unknown_stage")
    expect(codes).toContain("warning:invalid_email") // the person is kept without the e-mail; what was typed stays in the extra details
    expect(r.normalized).toMatchObject({ email: null, extra: { "Email (as written)": "nope" } })
    expect(codes).toContain("warning:missing_id")
    const f = validateRow(ctx("candidate"), m, {
      external_id: "Z",
      enquiry_date: "01/01/2027",
      candidate_name: "Z",
      source: "Meta",
      current_stage: "Contacted",
    })
    expect(f.issues.map((i) => i.code)).toContain("future_date")
  })
  it("a candidate cannot use an employer-only stage", () => {
    const r = validateRow(ctx("candidate"), m, {
      external_id: "C1",
      enquiry_date: "01/11/2026",
      candidate_name: "A",
      source: "Meta",
      current_stage: "Fee Discussion",
    })
    expect(r.issues.some((i) => i.code === "unknown_stage")).toBe(true)
  })
  it("income: unsupported currency, negative amount, incomplete payment", () => {
    const im = identity(templateColumns("income"))
    const r = validateRow(ctx("income"), im, {
      external_id: "I1",
      income_date: "01/11/2026",
      income_type: "Employer",
      status: "Paid",
      amount: "-5",
      currency: "XYZ",
      paid_amount: "100",
    })
    const codes = r.issues.map((i) => i.code)
    expect(codes).toEqual(expect.arrayContaining(["negative_number", "unsupported_currency", "incomplete_payment"]))
    const ok = validateRow(ctx("income", { defaultCurrency: "AED" }), im, {
      external_id: "I2",
      income_date: "01/11/2026",
      income_type: "HR Services",
      status: "partly paid",
      amount: "AED 1,200",
      paid_date: "05/11/2026",
      paid_amount: 400,
    })
    expect(ok.issues.filter((i) => i.severity === "error")).toEqual([])
    expect(ok.normalized).toMatchObject({
      income_type: "hr_service",
      status: "partly_paid",
      amount: 1200,
      currency: "AED",
      paid_amount: 400,
    })
  })
  it("income without currency and without a file default is rejected per row (instead of failing the whole commit)", () => {
    const im = identity(templateColumns("income"))
    const r = validateRow(ctx("income"), im, {
      external_id: "I9",
      income_date: "01/11/2026",
      income_type: "Employer",
      status: "Paid",
      amount: "100",
    })
    expect(r.issues.some((i) => i.code === "missing_required" && i.field === "currency" && i.severity === "error")).toBe(true)
    expect(parseNumber("1.005")).toBe(1.005)
  })
  it("targets: period start is aligned to the period", () => {
    const r = validateRow(ctx("targets"), identity(templateColumns("targets")), {
      period_type: "quarterly",
      period_start: "15/11/2026",
      income_type: "all",
      target_amount: "1,00,000",
      currency: "INR",
    })
    expect(r.normalized).toMatchObject({ period_type: "quarter", period_start: "2026-10-01", target_amount: 100000 })
    expect(r.issues.map((i) => i.code)).toContain("period_aligned")
  })
  it("helpers", () => {
    expect(parseNumber("1,23,456.50")).toBe(123456.5)
    expect(parseNumber("₹ 5,000")).toBe(5000)
    expect(parseNumber("(300)")).toBe(-300)
    expect(parseNumber("abc")).toBeNull()
    expect(normalisePhone("+91 98470 43210")).toBe("+919847043210")
    expect(enumValue("Partly Paid", ["partly_paid"])).toBe("partly_paid")
    expect(cleanText("  a   b ")).toBe("a b")
  })
})

describe("column mapping", () => {
  it("matches template keys, labels and common CRM headers", () => {
    const map = suggestMapping("candidate", [
      "Lead ID",
      "Created On",
      "Full Name",
      "Mobile",
      "Lead Source",
      "Status",
      "Owner",
      "Remarks",
      "Unrelated",
    ])
    expect(map).toMatchObject({
      external_id: "Lead ID",
      enquiry_date: "Created On",
      candidate_name: "Full Name",
      phone: "Mobile",
      source: "Lead Source",
      current_stage: "Status",
      assigned_to: "Owner",
      notes: "Remarks",
    })
    expect(Object.values(map)).not.toContain("Unrelated")
    expect(suggestMapping("employer", templateColumns("employer")).employer_name).toBe("employer_name")
  })
})

describe("file parsing", () => {
  it("keeps ExcelJS's UUID v4 CommonJS call compatible with the patched uuid", () => {
    const rootRequire = createRequire(import.meta.url)
    const exceljsRequire = createRequire(rootRequire.resolve("exceljs"))
    const CfRuleExtXform = exceljsRequire("./lib/xlsx/xform/sheet/cf-ext/cf-rule-ext-xform")
    const model: { type: string; custom: boolean; iconSet: string; x14Id?: string } = {
      type: "iconSet",
      custom: true,
      iconSet: "3Triangles",
    }
    new CfRuleExtXform().prepare(model)
    expect(model.x14Id).toMatch(/^\{[0-9A-F-]{36}\}$/)
  })

  it("parses a candidate import example workbook (same shape as the archived example)", async () => {
    // The example .xlsx was archived under docs/archive/outputs/ (binary; see docs/archive/README.md),
    // so build the equivalent workbook in memory instead of reading it from disk.
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet("Candidate Leads")
    ws.addRow([
      "external_id",
      "enquiry_date",
      "candidate_name",
      "phone",
      "email",
      "source",
      "current_stage",
      "job_role",
      "location",
      "assigned_to",
      "cv_shared_date",
      "interview_date",
      "selection_date",
      "joining_date",
      "notes",
    ])
    ws.addRow([
      "DEMO-CAN-001",
      "19/11/2026",
      "DEMO Candidate One",
      "+91 00000 10001",
      "demo.candidate1@example.com",
      "Referral",
      "New Enquiry",
      "Payroll Executive",
      "Kochi",
      "Demo Recruiter A",
      "",
      "",
      "",
      "",
      "Synthetic demo record",
    ])
    ws.addRow([
      "DEMO-CAN-002",
      "18/11/2026",
      "DEMO Candidate Two",
      "+91 00000 10002",
      "demo.candidate2@example.com",
      "Website",
      "Contacted",
      "HR Assistant",
      "Kozhikode",
      "Demo Recruiter B",
      "",
      "",
      "",
      "",
      "Synthetic demo record",
    ])
    const buffer = new Uint8Array(await wb.xlsx.writeBuffer())
    const parsed = await parseFile("Meptor_Candidate_Import_Example.xlsx", buffer)
    expect(parsed.kind).toBe("xlsx")
    expect(parsed.sheets).toHaveLength(1)
    expect(parsed.sheets[0].rows).toHaveLength(2)
    expect(parsed.sheets[0].rows[0].values.candidate_name).toBe("DEMO Candidate One")
  })

  it("rejects legacy and macro formats and fake xlsx", () => {
    expect(() => detectKind("a.xls", new Uint8Array([1, 2]))).toThrow(FileRejectedError)
    expect(() => detectKind("a.xlsm", new Uint8Array([0x50, 0x4b]))).toThrow(FileRejectedError)
    expect(() => detectKind("a.xlsx", new TextEncoder().encode("hello"))).toThrow(FileRejectedError)
    expect(() => detectKind("a.pdf", new Uint8Array([1]))).toThrow(FileRejectedError)
  })
  it("CSV: BOM, header after blank lines, duplicate headers, empty rows skipped", () => {
    const csv = "﻿\n\nName,Stage,Name\nAsha,Contacted,x\n,,\nRavi,New,y\n"
    const [sh] = parseCsv(new TextEncoder().encode(csv))
    expect(sh.headers).toEqual(["Name", "Stage", "Name (2)"])
    expect(sh.rows.map((r) => r.values.Name)).toEqual(["Asha", "Ravi"])
    expect(sh.rows[0].rowNumber).toBe(4)
  })
  it("XLSX: formulas are not evaluated (cached result only), hidden sheets skipped, dates kept", async () => {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet("Leads")
    ws.addRow(["external_id", "amount", "date", "evil"])
    ws.addRow(["A1", { formula: "1+1", result: 2 }, new Date(Date.UTC(2026, 10, 18)), { formula: 'HYPERLINK("http://x","click")' }])
    wb.addWorksheet("Secret", { state: "hidden" }).addRow(["x"])
    const buf = new Uint8Array(await wb.xlsx.writeBuffer())
    const sheets = await parseXlsx(buf)
    expect(sheets.map((s) => s.name)).toEqual(["Leads"])
    expect(sheets[0].rows[0].values.amount).toBe(2)
    expect(sheets[0].rows[0].values.evil).toBeNull()
    expect((sheets[0].rows[0].values.date as Date).toISOString().slice(0, 10)).toBe("2026-11-18")
    const parsed = await parseFile("x.xlsx", buf)
    expect(parsed.kind).toBe("xlsx")
  })
  it("row limit is enforced", () => {
    const csv = "a,b\n" + Array.from({ length: 30 }, (_, i) => `${i},x`).join("\n")
    const [sh] = parseCsv(new TextEncoder().encode(csv), 10)
    expect(sh.rows).toHaveLength(10)
    expect(sh.truncated).toBe(true)
  })
})

describe("export safety", () => {
  it("neutralises spreadsheet formula injection", () => {
    expect(safeCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)")
    expect(safeCell("+91 999")).toBe("'+91 999")
    expect(safeCell("@SUM")).toBe("'@SUM")
    expect(safeCell("-5")).toBe("'-5")
    expect(safeCell(-5)).toBe(-5)
    expect(safeCell("Asha")).toBe("Asha")
    expect(toCsv([{ key: "a", header: "A" }], [{ a: "=1+1" }])).toContain("'=1+1")
  })
})

describe("permissions", () => {
  const matrix: Record<string, Permission[]> = {
    admin: [
      "reports:view",
      "reports:export",
      "imports:manage",
      "targets:manage",
      "mappings:manage",
      "settings:manage",
      "users:manage",
      "audit:view",
      "bd:view",
      "bd:manage",
      "bd:assigned:write",
      "bd:finance",
      "bd:reopen",
      "bd:settings",
      "leads:view",
      "leads:edit",
    ],
    manager: [
      "leads:view",
      "leads:edit",
      "reports:view",
      "reports:export",
      "imports:manage",
      "targets:manage",
      "mappings:manage",
      "bd:view",
      "bd:manage",
      "bd:assigned:write",
      "bd:finance",
    ],
    employee: ["bd:view", "bd:assigned:write"],
    // Candidates, employers and vacancies only: no reports, money, imports or Business Development.
    recruiter: ["leads:view", "leads:edit"],
    viewer: ["reports:view", "reports:export", "leads:view", "bd:view"],
  }
  it("each role has exactly its permissions", () => {
    const all: Permission[] = matrix.admin
    for (const role of ROLES) for (const p of all) expect(can(role, p), `${role} ${p}`).toBe(matrix[role].includes(p))
  })
  it("unknown roles get nothing", () => {
    expect(can("superuser", "reports:view")).toBe(false)
    expect(can(null, "reports:view")).toBe(false)
  })
})
