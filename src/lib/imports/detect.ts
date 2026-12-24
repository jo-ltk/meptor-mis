/**
 * Which section of the MIS a worksheet belongs to, from its headings and its name. Pure and client-safe.
 * Clear cases are decided here; anything else is left to the AI (column-match.ts) and, last, to one question to the user.
 */
import { normaliseKey, type DataType } from "@/lib/domain"
import { FIELDS, PRIMARY_FIELD, TEMPLATE_SHEETS, suggestMapping } from "./fields"

const NAME_HINT: [DataType, RegExp][] = [
  ["targets", /\btargets?\b/],
  ["income", /\b(income|payments?|receipts?|collections?)\b/],
  ["bd_enquiry", /\b(bd|business dev(elopment)?|sales)\b/],
  ["hr_service", /\b(hr|payroll|compliance)\b/],
  ["employer", /\b(employers?|vacanc(y|ies)|job orders?)\b/],
  ["candidate", /\b(candidates?|applicants?|job ?seekers?|resumes?|cvs?)\b/],
]

/** Fields only one section has: finding one of them says more than a shared "Phone" or "Company". */
const SIGNATURE: Record<DataType, string[]> = {
  candidate: ["job_role", "cv_shared_date", "interview_date", "selection_date"],
  employer: ["positions_required", "payment_model", "recruitment_status", "placement_status"],
  hr_service: ["consultation_date", "consultation_status", "commercial_details", "proposal_agreement_status"],
  bd_enquiry: ["description", "industry", "priority"],
  income: ["paid_amount", "paid_date", "payment_reference", "invoice_date"],
  targets: ["period_start", "period_type", "shortfall_reason"],
}

/** Columns needed besides the main one before a sheet counts as recognised; money sheets need more evidence. */
const MIN_COLUMNS: Record<DataType, number> = { candidate: 2, employer: 2, hr_service: 2, bd_enquiry: 2, income: 3, targets: 3 }

const headingsOf = (type: DataType, key: string) => {
  const f = FIELDS[type].find((x) => x.key === key)!
  return new Set([f.key, f.label, ...(f.aliases ?? [])].map(normaliseKey))
}
/** What a filled cell under one of these headings makes of a row, most telling first. */
const OTHER_KINDS = [
  { what: "a payment", headings: headingsOf("income", "amount") },
  { what: "an HR service enquiry", headings: headingsOf("hr_service", "service_type") },
  { what: "an employer", headings: headingsOf("employer", "employer_name") },
]

/**
 * One sheet for every department ("Name, Position, Company, Service, Amount"): tells which rows are not candidates. Only when the sheet
 * has columns of at least two other sections; a candidate list may well have the present company in it.
 */
export function otherKindFinder(headers: string[], columnMap: Record<string, string>) {
  const kinds = OTHER_KINDS.flatMap(({ what, headings }) => {
    const own = headers.filter((h) => headings.has(normaliseKey(h)))
    return own.length ? [{ what, own }] : []
  })
  if (kinds.length < 2 || !columnMap.job_role) return null
  const filled = (v: unknown) => v !== null && v !== undefined && String(v).trim() !== ""
  return (values: Record<string, unknown>): { what: string; header: string } | null => {
    if (filled(values[columnMap.job_role])) return null
    for (const { what, own } of kinds) {
      const header = own.find((h) => filled(values[h]))
      if (header) return { what, header }
    }
    return null
  }
}

function hintFor(sheetName: string, allowed: readonly DataType[]): DataType | null {
  const name = normaliseKey(sheetName)
  return NAME_HINT.find(([t, re]) => allowed.includes(t) && re.test(name))?.[0] ?? null
}

/** The section, or null when the headings do not settle it. */
export function detectSection(
  sheet: { name: string; headers: string[] },
  allowed: readonly DataType[],
  startingType?: DataType | null,
): DataType | null {
  const template = TEMPLATE_SHEETS.find((t) => normaliseKey(t.sheet) === normaliseKey(sheet.name))
  if (template && allowed.includes(template.type)) return template.type

  const hint = hintFor(sheet.name, allowed)
  const scored = allowed
    .map((type) => {
      const map = suggestMapping(type, sheet.headers)
      const signature = SIGNATURE[type].filter((f) => map[f]).length
      const columns = Object.keys(map).length
      return {
        type,
        ok: !!map[PRIMARY_FIELD[type]] && columns >= MIN_COLUMNS[type],
        score: columns + signature * 2 + (hint === type ? 4 : 0),
      }
    })
    .filter((x) => x.ok)
    .sort((a, b) => b.score - a.score)
  if (!scored.length) return null
  if (scored.length === 1 || scored[0].score > scored[1].score) return scored[0].type
  // A tie (for example only "Company" and "Phone"): the page the upload was started from decides, else it is asked.
  const tied = scored.filter((x) => x.score === scored[0].score)
  return tied.find((x) => x.type === startingType)?.type ?? null
}
