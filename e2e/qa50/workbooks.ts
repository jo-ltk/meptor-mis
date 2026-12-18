/** QA50 workbooks: realistic CRM-style exports built with ExcelJS from the fictional profiles in data.ts. */
import ExcelJS from "exceljs"
import { RUN_ID, TAG, isoDaysAgo, type Profile } from "./data"

export const MAIN_HEADERS = [
  "Lead ID",
  "Created On",
  "Full Name",
  "Mobile",
  "Email ID",
  "Lead Source",
  "Status",
  "City",
  "Applied For",
  "Lead Owner",
  "Remarks",
  // Not import fields: kept by the importer in the record's "extra columns".
  "Skills",
  "Experience (yrs)",
  "Qualification",
  "Expected Salary (INR)",
]

/** Invalid rows - none of them may create a record (except where the app's own rules decide otherwise; reported). */
export type InvalidRow = {
  id: string
  problem: string
  expect: string
  values: Partial<Record<(typeof MAIN_HEADERS)[number], ExcelJS.CellValue>>
}

const SOURCE_RAW = ["google", "FB", "Instagram", "website form", "Referred", "walk in", "Google Ads", "Meta"]
const STAGE_RAW = ["New", "new lead", "Enquiry", "New Enquiry", "fresh"]

function dateCell(iso: string, i: number): ExcelJS.CellValue {
  const [y, m, d] = iso.split("-")
  switch (i % 5) {
    case 0:
      return new Date(`${iso}T00:00:00Z`) // real Excel date cell
    case 1:
      return `${d}/${m}/${y}` // DD/MM/YYYY
    case 2:
      return iso // ISO
    case 3:
      return `${d}-${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][+m - 1]}-${y}` // 24-Sep-2026
    default:
      return `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][+m - 1]} ${+d}, ${y}` // Sep 24, 2026
  }
}

function phoneCell(p: string, i: number) {
  const digits = p.replace(/\D/g, "")
  if (i % 3 === 0) return p // +44 7700 900NNN
  if (i % 3 === 1) return `0${digits.slice(2)}` // 07700900NNN (national)
  return `+${digits.slice(0, 2)}-${digits.slice(2, 6)}-${digits.slice(6)}`
}

export function mainRows(profiles: Profile[]) {
  const imported = profiles.filter((p) => p.channel === "import")
  return imported.map((p, i) => {
    const row: Record<string, ExcelJS.CellValue> = {
      "Lead ID": p.externalId,
      "Created On": dateCell(p.enquiryDate, i),
      "Full Name": p.name,
      Mobile: phoneCell(p.phone, i),
      "Email ID": p.email,
      "Lead Source": SOURCE_RAW[i % SOURCE_RAW.length],
      Status: STAGE_RAW[i % STAGE_RAW.length],
      City: p.location,
      "Applied For": p.jobRole,
      "Lead Owner": p.recruiter,
      Remarks: p.notes,
      Skills: p.skills,
      "Experience (yrs)": p.experienceYears,
      Qualification: p.education,
      "Expected Salary (INR)": Number(p.expectedSalary),
    }
    if (p.code === "C15") row.Mobile = null // missing phone (e-mail only) - valid with a warning
    if (p.code === "C16") {
      row.City = null
      row["Applied For"] = ""
    } // empty optional cells
    if (p.code === "C17") row.Remarks = `=HYPERLINK("http://attacker.invalid/x","Open CV") ${TAG} C17 formula-injection text` // text starting with '='
    if (p.code === "C18")
      row.Remarks = { formula: `CONCATENATE("${TAG} C18 ","formula cell")`, result: `${TAG} C18 formula cell` } as ExcelJS.CellValue
    if (p.code === "C19") row["Full Name"] = `  ${p.name}   ` // surrounding whitespace
    if (p.code === "C50") row.Mobile = p.phone // keep C03's number in national format (possible-duplicate probe)
    if (p.code === "C49") row.Remarks = `${p.notes} Same e-mail as UI candidate C01 but with its own CRM ID.`
    return row
  })
}

export function invalidRows(): InvalidRow[] {
  const base = (n: string, extra: InvalidRow["values"]) => ({
    "Lead ID": `${RUN_ID}-${n}`,
    "Created On": isoDaysAgo(20),
    "Full Name": `Invalid Row ${n}`,
    Mobile: `+44 7700 900${n.replace("X", "9")}`,
    "Email ID": `invalid.${n.toLowerCase()}@meptor-qa50.test`,
    "Lead Source": "Website",
    Status: "New Enquiry",
    City: "Kochi",
    "Applied For": "Welder",
    "Lead Owner": "QA Recruiter Anu",
    Remarks: `${TAG} invalid row ${n}`,
    ...extra,
  })
  return [
    { id: "X01", problem: "Missing candidate name", expect: "rejected (missing_required)", values: base("X01", { "Full Name": null }) },
    {
      id: "X02",
      problem: "Impossible date 31/02/2026",
      expect: "rejected (invalid_date)",
      values: base("X02", { "Created On": "31/02/2026" }),
    },
    { id: "X03", problem: "Missing current stage", expect: "rejected (missing_required)", values: base("X03", { Status: "" }) },
    { id: "X04", problem: "Invalid e-mail", expect: "rejected (invalid_email)", values: base("X04", { "Email ID": "rahul.at.example" }) },
    {
      id: "X05",
      problem: "Duplicate CRM ID (repeats C12's ID)",
      expect: "rejected (duplicate_in_file)",
      values: base("X05", { "Lead ID": `${RUN_ID}-012`, "Full Name": "Duplicate Of C12" }),
    },
    {
      id: "X06",
      problem: "Unparseable date 'yesterday'",
      expect: "rejected (invalid_date)",
      values: base("X06", { "Created On": "yesterday" }),
    },
    {
      id: "X07",
      problem: "Future enquiry date 2027-03-01",
      expect: "rejected (future_date)",
      values: base("X07", { "Created On": "2027-03-01" }),
    },
    { id: "X08", problem: "Missing lead source", expect: "rejected (missing_required)", values: base("X08", { "Lead Source": null }) },
    {
      id: "X09",
      problem: "Name of 250 characters (UI limit is 180)",
      expect: "should be rejected; observe",
      values: base("X09", { "Full Name": `Overlong ${"Name".repeat(60)}`.slice(0, 250) }),
    },
  ]
}

async function toBuffer(sheetName: string, headers: string[], rows: Record<string, ExcelJS.CellValue>[]) {
  const wb = new ExcelJS.Workbook()
  wb.creator = "Meptor QA50 (fictional test data)"
  const ws = wb.addWorksheet(sheetName)
  ws.addRow(headers)
  for (const r of rows) ws.addRow(headers.map((h) => r[h] ?? null))
  ws.getRow(1).font = { bold: true }
  return Buffer.from(await wb.xlsx.writeBuffer())
}

export async function buildMainWorkbook(profiles: Profile[]) {
  // Invalid rows are interleaved so batch processing has to handle partial failures in the middle of the file.
  const valid = mainRows(profiles)
  const bad = invalidRows().map((r) => r.values as Record<string, ExcelJS.CellValue>)
  const rows: Record<string, ExcelJS.CellValue>[] = []
  valid.forEach((r, i) => {
    rows.push(r)
    if (i % 5 === 4 && bad.length) rows.push(bad.shift()!)
  })
  rows.push(...bad)
  return toBuffer("CRM export", MAIN_HEADERS, rows)
}

export const FOLLOWUP_HEADERS = [
  "Lead ID",
  "Created On",
  "Full Name",
  "Mobile",
  "Email ID",
  "Lead Source",
  "Status",
  "Lead Owner",
  "Next Follow Up",
  "Last Contacted",
  "Interview Date",
  "Remarks",
]

/** Weekly CRM re-export: same IDs, current stage, follow-up dates and notes for follow-up / waiting / interview candidates. */
export function followupRows(profiles: Profile[], anchor = "2026-11-22") {
  const plus = (days: number) => {
    const d = new Date(`${anchor}T00:00:00Z`)
    d.setUTCDate(d.getUTCDate() + days)
    return d.toISOString().slice(0, 10)
  }
  const out: Record<string, ExcelJS.CellValue>[] = []
  for (const p of profiles.filter(
    (x) => x.channel === "import" && ["followup1", "followup2", "followup3", "waiting", "interview"].includes(x.scenario),
  )) {
    const n = p.scenario === "followup1" ? 1 : p.scenario === "followup2" ? 2 : p.scenario === "followup3" ? 3 : null
    const stage = p.scenario === "waiting" ? "On Hold" : p.scenario === "interview" ? "Interview" : "Contacted"
    const note = n
      ? `${TAG} ${p.code} Follow-up ${n}: ${n === 1 ? "first call, asked for updated CV" : n === 2 ? "second call, CV received, documents pending" : "third call, final reminder before closing"}.`
      : p.scenario === "waiting"
        ? `${TAG} ${p.code} Waiting for candidate response to offer of screening slot.`
        : `${TAG} ${p.code} Interview scheduled with employer panel.`
    out.push({
      "Lead ID": p.externalId,
      "Created On": p.enquiryDate,
      "Full Name": p.name,
      Mobile: p.code === "C15" ? null : p.phone,
      "Email ID": p.email,
      "Lead Source": p.source,
      Status: stage,
      "Lead Owner": p.recruiter,
      "Next Follow Up": p.scenario === "interview" ? null : plus(n ?? 4),
      "Last Contacted": plus(-(n ?? 2)),
      "Interview Date": p.scenario === "interview" ? plus(-1) : null,
      Remarks: note,
    })
  }
  return out
}

export async function buildFollowupWorkbook(profiles: Profile[]) {
  return toBuffer("Weekly follow-ups", FOLLOWUP_HEADERS, followupRows(profiles))
}
