/** One worksheet of an upload on its way into one section of the MIS, and the words staff see for it. */
import { detectSection } from "@/lib/imports/detect"
import { FIELDS, PRIMARY_FIELD, suggestMapping } from "@/lib/imports/fields"
import type { DataType } from "@/lib/domain"
import type { analyzeUpload, BatchReview, PreviewRow } from "./actions"

export type Analysis = Extract<Awaited<ReturnType<typeof analyzeUpload>>, { ok: true }>["data"]
export type Sheet = Analysis["sheets"][number]
export type DateOrder = "DMY" | "MDY" | "YMD"
export type SaveResult = { inserted: number; updated: number; unchanged: number; skipped: number; rejected: number }

export type Section = {
  sheet: Sheet
  type: DataType | null
  map: Record<string, string>
  dateFormat: DateOrder
  currency: string | null
  /** After the check: */
  batchId: string | null
  review: BatchReview | null
  rows: PreviewRow[]
  /** Seen before (same phone or email) and skipped, unless the user wants them anyway. */
  picked: Set<number>
  applyUpdates: boolean
  error: string | null
  result: SaveResult | null
}

/** Plain words per section: one, many, where it goes, link. */
export const WORDS: Record<DataType, { one: string; many: string; place: string; href: string; question: string }> = {
  candidate: {
    one: "candidate",
    many: "candidates",
    place: "Candidates",
    href: "/dashboard/candidates",
    question: "People looking for a job",
  },
  employer: {
    one: "employer",
    many: "employers",
    place: "Employers",
    href: "/dashboard/employers",
    question: "Companies looking for staff",
  },
  hr_service: {
    one: "HR service enquiry",
    many: "HR service enquiries",
    place: "HR services",
    href: "/dashboard/hr-services",
    question: "Companies asking for HR services",
  },
  bd_enquiry: {
    one: "business enquiry",
    many: "business enquiries",
    place: "Business Development",
    href: "/dashboard/enquiries",
    question: "Business Development enquiries",
  },
  income: { one: "payment", many: "payments", place: "Income", href: "/dashboard/income", question: "Money received" },
  targets: { one: "target", many: "targets", place: "Targets", href: "/dashboard/income", question: "Targets" },
}
export const wordFor = (type: DataType, n: number) => (n === 1 ? WORDS[type].one : WORDS[type].many)

export function newSection(sheet: Sheet, type: DataType | null, map: Record<string, string>): Section {
  return {
    sheet,
    type,
    map,
    dateFormat: sheet.dateFormat,
    currency: null,
    batchId: null,
    review: null,
    rows: [],
    picked: new Set(),
    applyUpdates: true,
    error: null,
    result: null,
  }
}

/** What headings alone can tell: a saved matching first, then the known headings. */
export function planSection(a: Analysis, sheet: Sheet, types: readonly DataType[], startingType: DataType, fixed: boolean): Section {
  const saved = a.savedMappings.find(
    (m) => sheet.savedMappingIds.includes(m.id) && (fixed ? m.dataType === startingType : types.includes(m.dataType)),
  )
  const type = fixed ? startingType : (saved?.dataType ?? detectSection(sheet, types, startingType))
  const section = newSection(sheet, type, saved?.columnMap ?? (type ? suggestMapping(type, sheet.headers) : {}))
  section.currency = saved?.defaultCurrency ?? (a.currencies.length === 1 ? a.currencies[0] : null)
  if (saved) section.dateFormat = saved.dateFormat as DateOrder
  return section
}

/** The one thing we still have to ask before this sheet can be checked, or null. */
export function openQuestion(s: Section): "type" | "name" | "columns" | null {
  if (!s.type) return "type"
  const missing = FIELDS[s.type].filter((f) => f.required && !s.map[f.key])
  if (!missing.length) return null
  return s.type !== "income" && s.type !== "targets" && missing.length === 1 && missing[0].key === PRIMARY_FIELD[s.type]
    ? "name"
    : "columns"
}

/** What pressing the button does with this section. */
export function counts(s: Section) {
  const b = s.review?.batch
  if (!b) return { add: 0, update: 0, here: 0, different: 0, invalid: 0 }
  const already = s.review!.alreadyHere
  const update = s.applyUpdates ? b.update : 0
  const pickedDifferent = s.rows.filter((r) => s.picked.has(r.id) && !r.alreadyHere).length
  return {
    add: b.new + s.picked.size,
    update,
    here: b.unchanged + b.duplicate + already - (s.picked.size - pickedDifferent) + (b.update - update),
    /** Same phone or email, another name or position: skipped until the user picks them. */
    different: b.review - already - pickedDifferent,
    invalid: b.invalid,
  }
}

const LEADS_FIRST: DataType[] = ["candidate", "employer", "hr_service", "bd_enquiry", "targets", "income"]
/** Payments can point at a lead of the same workbook, so people and companies are saved first. */
export const inSaveOrder = (list: Section[]) =>
  [...list].sort((a, b) => LEADS_FIRST.indexOf(a.type ?? "income") - LEADS_FIRST.indexOf(b.type ?? "income"))
