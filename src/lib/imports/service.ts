/**
 * Import pipeline:  file → staging (import_batches + import_rows + import_row_issues)
 *                   → user review → commit in ONE transaction → leads / income / targets
 *                   + lead_snapshots + lead_stage_events.
 *
 * Safety rules
 *  - Nothing outside the staging tables changes until the user confirms.
 *  - Invalid rows are kept in the batch (status invalid) with their issues – never silently dropped.
 *  - Existing records are matched by the CRM record ID. Changes are shown field by field and applied only
 *    after confirmation. Columns that are not mapped never overwrite existing data.
 *  - An empty or unusable cell never replaces what an existing record already holds.
 *  - New rows (no ID, or an ID not seen before) with the phone / email of an existing record or an earlier row are
 *    "possible duplicates": skipped, and only added when the user picks that row. Same contact AND same position (see
 *    sameEntry) carries the issue `already_here`: that is the person we already have. Without a usable contact or ID the name, position,
 *    place and day decide (see detailKeys).
 *  - Income: a row with the date, type, amount and payment of an earlier row under another ID is `already_here` too.
 *  - Records archived by "Undo import" come back when their file is uploaded again; records staff archived stay archived.
 *  - A batch can be committed once (status check inside the transaction) → idempotent.
 *  - Checking and saving are several short transactions, and the file is read outside them: the server has one database connection per
 *    instance, and an import that kept it made every other request wait or fail.
 *  - Re-importing the same file finds every row "unchanged".
 */
import { randomUUID } from "node:crypto"
import { and, asc, count, desc, eq, getTableColumns, getTableName, gt, inArray, isNotNull, isNull, lt, lte, ne, or, sql } from "drizzle-orm"
import type { PgColumn, PgTable } from "drizzle-orm/pg-core"
import type { Db, DbOrTx, Transactions, Tx } from "@/db"
import { requireCurrentOrgId } from "@/db/rls"
import * as s from "@/db/schema"
import { vacanciesReady } from "@/db/schema-requirements"
import { today as todayFn, type DateFormat, type ISODate, formatDate } from "@/lib/dates"
import { isLeadType, normaliseKey, type DataType, type LeadType, type Platform } from "@/lib/domain"
import { getConfig, getSettings } from "@/lib/settings"
import type { AppSettings } from "@/lib/config/defaults"
import { audit } from "@/lib/audit"
import { FIELDS, isInstructionsSheet } from "./fields"
import { bdEnquiryKeys, existingEnquiryKeys, hasOwnDate, insertBdEnquiries } from "./bd"
import { inferDateFormat, parseFile, type ParsedSheet } from "./parse"
import { hasErrors, validateRow, type Issue, type ValidationContext } from "./validate"
import { emailKey, phoneKey } from "@/lib/contact-keys"
import { sharesFollowStage } from "@/lib/recruitment/stage-sync"
import { isPlaceholderPhone } from "@/lib/phone"
import { otherKindFinder } from "./detect"
import { inTurn } from "@/lib/in-turn"

export type RowStatus = "new" | "update" | "unchanged" | "duplicate_in_file" | "possible_duplicate" | "invalid"

export class ImportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ImportError"
  }
}

export type SheetSummary = {
  name: string
  headers: string[]
  rowCount: number
  sample: Record<string, unknown>[]
  truncated: boolean
  dateFormat: "DMY" | "MDY"
  /** False when typed dates such as 03/04/2026 could be read either way. */
  dateFormatSure: boolean
}

function plainSample(rows: ParsedSheet["rows"]) {
  return rows
    .slice(0, 5)
    .map((r) => Object.fromEntries(Object.entries(r.values).map(([k, v]) => [k, v instanceof Date ? v.toISOString().slice(0, 10) : v])))
}

export async function analyzeFile(filename: string, buf: Uint8Array, maxRows: number): Promise<SheetSummary[]> {
  const parsed = await parseFile(filename, buf, maxRows)
  return parsed.sheets.map((sh) => {
    const dates = inferDateFormat(sh.rows)
    return {
      name: sh.name,
      headers: sh.headers,
      rowCount: sh.rows.length,
      sample: plainSample(sh.rows),
      truncated: sh.truncated,
      dateFormat: dates.dateFormat,
      dateFormatSure: dates.sure,
    }
  })
}

// ───────────────────────────── field mapping between normalised rows and DB columns
const LEAD_COLUMNS: Record<string, keyof typeof s.leads.$inferInsert> = {
  external_id: "externalId",
  name: "name",
  contact_person: "contactPerson",
  phone: "phone",
  email: "email",
  enquiry_date: "enquiryDate",
  job_role: "jobRole",
  location: "location",
  assigned_to: "assignedTo",
  positions_required: "positionsRequired",
  fee_discussion: "feeDiscussion",
  payment_model: "paymentModel",
  recruitment_status: "recruitmentStatus",
  placement_status: "placementStatus",
  next_follow_up_date: "nextFollowUpDate",
  last_contacted_date: "lastContactedDate",
  non_conversion_reason: "nonConversionReason",
  notes: "notes",
}
const HR_COLUMNS: Record<string, keyof typeof s.hrServiceLeads.$inferInsert> = {
  service_type: "serviceType",
  consultation_date: "consultationDate",
  commercial_discussion_date: "commercialDiscussionDate",
  proposal_date: "proposalDate",
  agreement_date: "agreementDate",
  follow_up_date: "followUpDate",
  conversion_status: "conversionStatus",
  consultation_status: "consultationStatus",
  commercial_details: "commercialDetails",
  proposal_agreement_status: "proposalAgreementStatus",
  follow_up_status: "followUpStatus",
}
const MILESTONE_FIELDS = ["cv_shared_date", "interview_date", "selection_date", "joining_date", "proposal_date", "agreement_date"]

type ExistingLead = typeof s.leads.$inferSelect & { hr?: typeof s.hrServiceLeads.$inferSelect | null }

const UNDO_REASON = "Import undone: "
const undoneByImport = (l: { archivedAt: Date | null; archiveReason: string | null }) =>
  !!l.archivedAt && !!l.archiveReason?.startsWith(UNDO_REASON)

const isDefaulted = (n: Record<string, unknown>, field: string) => !!(n.defaulted as string[] | undefined)?.includes(field)

/** Values of a normalised lead row in "comparable" form keyed by row field. Only mapped fields the file has a usable value for. */
function leadComparable(type: LeadType, n: Record<string, unknown>, mapped: Set<string>) {
  const out: Record<string, unknown> = {}
  const nameField = type === "candidate" ? "candidate_name" : "employer_name"
  for (const [field] of Object.entries(LEAD_COLUMNS)) {
    const src = field === "name" ? nameField : field
    if (mapped.has(src)) out[field] = n[field === "name" ? "name" : field] ?? null
  }
  if (isDefaulted(n, "enquiry_date")) delete out.enquiry_date
  if (mapped.has("source") && !isDefaulted(n, "source")) out.source = n.source_name ?? null
  if (mapped.has("current_stage") && !isDefaulted(n, "current_stage")) out.stage = n.stage_label ?? null
  if (type !== "hr_service") for (const f of MILESTONE_FIELDS) if (mapped.has(f)) out[f] = n[f] ?? null
  if (type === "hr_service") for (const f of Object.keys(HR_COLUMNS)) if (mapped.has(f)) out[f] = n[f] ?? null
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== null))
}

/** How many earlier rows of a file with the same phone or e-mail are compared with a new row. */
const SAME_CONTACT = 25

/**
 * What makes two rows with one phone number / e-mail the same entry: for a candidate the position applied for (one person can
 * apply for several), for a company its name, for HR services the service asked for. Where the position or service is missing
 * the name decides, so family members sharing a phone are not taken for one person.
 */
type Entry = { name: unknown; position: unknown }
function sameEntry(type: LeadType, a: Entry, b: Entry) {
  const pa = normaliseKey(a.position)
  const pb = normaliseKey(b.position)
  if (type !== "employer" && (pa || pb)) return pa === pb
  return normaliseKey(a.name) === normaliseKey(b.name)
}
const entryOf = (type: LeadType, n: Record<string, unknown>): Entry => ({
  name: n.name,
  position: type === "candidate" ? n.job_role : type === "hr_service" ? n.service_type : null,
})

/** Identity of an entry without phone or e-mail: without its day and, when known, with it (last). */
function detailKeys(entry: Entry, location: unknown, date: unknown): string[] {
  const undated = JSON.stringify([entry.name, entry.position, location].map(normaliseKey))
  return date ? [undated, `${undated}|${String(date)}`] : [undated]
}

function existingComparable(
  e: ExistingLead,
  keys: string[],
  stageLabel: (id: number) => string,
  sourceName: (id: number | null) => string | null,
) {
  const out: Record<string, unknown> = {}
  for (const k of keys) {
    if (k in LEAD_COLUMNS) out[k] = (e as Record<string, unknown>)[LEAD_COLUMNS[k]] ?? null
    else if (k === "source") out[k] = sourceName(e.sourceId)
    else if (k === "stage") out[k] = stageLabel(e.stageId)
    else if (k in HR_COLUMNS) out[k] = e.hr ? ((e.hr as Record<string, unknown>)[HR_COLUMNS[k]] ?? null) : null
    else out[k] = e.milestoneDates?.[k] ?? null
  }
  return out
}

function same(a: unknown, b: unknown) {
  if ((a === null || a === undefined || a === "") && (b === null || b === undefined || b === "")) return true
  if (typeof a === "number" || typeof b === "number") return Number(a) === Number(b)
  return String(a) === String(b)
}

function diff(next: Record<string, unknown>, prev: Record<string, unknown>) {
  const changes: Record<string, { from: unknown; to: unknown }> = {}
  for (const [k, v] of Object.entries(next)) if (!same(v, prev[k])) changes[k] = { from: prev[k] ?? null, to: v ?? null }
  return changes
}

// ───────────────────────────── staging
export type StageParams = {
  organisationId?: string
  dataType: DataType
  filename: string
  storageKey: string
  buffer: Uint8Array
  fileHash: string
  sheetName: string | null
  columnMap: Record<string, string>
  dateFormat: DateFormat
  defaultCurrency: string | null
  /** Import started from the Meta Ads / Google Ads module: refuse rows of any other platform. */
  platformScope?: Platform | null
  reportingDate: ISODate
  /** Demo data only: its numbers (+91 00000 …) are made up on purpose, so that nobody real is called. */
  allowMadeUpPhones?: boolean
  userId: string
  /** Re-check an existing staged batch (e.g. after mapping unknown values). */
  batchId?: string
}

type StagedRow = {
  rowNumber: number
  raw: Record<string, unknown>
  normalized: Record<string, unknown>
  externalId: string | null
  status: RowStatus
  matchedRecordId: string | null
  changes: Record<string, { from: unknown; to: unknown }> | null
  issues: Issue[]
}

export async function buildContext(
  db: DbOrTx,
  dataType: DataType,
  dateFormat: DateFormat,
  defaultCurrency: string | null,
  platformScope: Platform | null = null,
): Promise<ValidationContext> {
  const [cfg, settings] = await inTurn(() => getConfig(db), () => getSettings(db))
  const consultants =
    dataType === "income"
      ? new Map((await db.select({ id: s.user.id, email: s.user.email }).from(s.user)).map((u) => [u.email.trim().toLowerCase(), u.id]))
      : undefined
  return {
    consultants,
    platformScope: isLeadType(dataType) ? platformScope : null,
    dataType,
    dateFormat,
    defaultCurrency: defaultCurrency && settings.currencies.includes(defaultCurrency) ? defaultCurrency : null,
    currencies: settings.currencies,
    stages: cfg.stages,
    stageAliases: cfg.stageAliases,
    sources: cfg.sources,
    sourceAliases: cfg.sourceAliases,
    lookups: cfg.lookups,
    today: todayFn(settings.timeZone),
    fyStartMonth: settings.fyStartMonth,
  }
}

function plainRaw(values: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v instanceof Date ? v.toISOString().slice(0, 10) : v]))
}

/** Every row on its own: values read, problems noted. No database. */
function validateRows(ctx: ValidationContext, columnMap: Record<string, string>, rows: ParsedSheet["rows"]): StagedRow[] {
  const otherKind = ctx.dataType === "candidate" && rows.length ? otherKindFinder(Object.keys(rows[0].values), columnMap) : null
  return rows.map((r) => {
    const { normalized, issues } = validateRow(ctx, columnMap, r.values)
    const other = otherKind?.(r.values)
    if (other)
      issues.push({
        field: null,
        severity: "error",
        code: "other_section",
        message: `This row looks like ${other.what}, not a candidate (${other.header}: ${String(r.values[other.header]).slice(0, 80)}). Put it on a sheet of its own and upload the file again.`,
      })
    for (const header of r.unread ?? [])
      issues.push({
        field: Object.keys(columnMap).find((k) => columnMap[k] === header) ?? null,
        severity: "warning",
        code: "unread_formula",
        message: `The formula in "${header}" has no usable result, so the cell was left empty. Replace it with plain text if you need it.`,
      })
    return {
      rowNumber: r.rowNumber,
      raw: plainRaw(r.values),
      normalized,
      externalId: (normalized.external_id as string | null) ?? null,
      status: hasErrors(issues) ? "invalid" : "new",
      matchedRecordId: null,
      changes: null,
      issues,
    }
  })
}

/** Compares validated rows with the records we have and with each other; fills in their status, match and changes. */
async function classifyRows(
  db: DbOrTx,
  ctx: ValidationContext,
  columnMap: Record<string, string>,
  results: StagedRow[],
): Promise<StagedRow[]> {
  const mapped = new Set(
    Object.entries(columnMap)
      .filter(([, h]) => !!h)
      .map(([k]) => k),
  )
  const dt = ctx.dataType

  if (isLeadType(dt)) {
    // Of every record only what identifies it; the full record only where the file has a row for it.
    const existing = await db
      .select({
        id: s.leads.id,
        externalId: s.leads.externalId,
        name: s.leads.name,
        phone: s.leads.phone,
        email: s.leads.email,
        archivedAt: s.leads.archivedAt,
        archiveReason: s.leads.archiveReason,
        jobRole: s.leads.jobRole,
        location: s.leads.location,
        enquiryDate: s.leads.enquiryDate,
        serviceType: s.hrServiceLeads.serviceType,
      })
      .from(s.leads)
      .leftJoin(s.hrServiceLeads, eq(s.hrServiceLeads.leadId, s.leads.id))
      .where(eq(s.leads.leadType, dt))
      // The oldest of several records with one phone number is the one named to staff, every time.
      .orderBy(asc(s.leads.createdAt), asc(s.leads.id))
    const inFile = new Set(results.flatMap((r) => (r.externalId ? [normaliseKey(r.externalId)] : [])))
    const byPhone = new Map<string, typeof existing>()
    const byEmail = new Map<string, typeof existing>()
    /** Records without a usable phone or e-mail, by what else identifies them. */
    const byDetails = new Map<string, (typeof existing)[number]>()
    const push = (map: Map<string, typeof existing>, key: string, e: (typeof existing)[number]) => {
      const list = map.get(key)
      if (list) list.push(e)
      else map.set(key, [e])
    }
    const matchIds: string[] = []
    for (const e of existing) {
      if (e.externalId && inFile.has(normaliseKey(e.externalId))) matchIds.push(e.id)
      if (undoneByImport(e)) continue // an undone import must not count as "already here"
      const pk = phoneKey(e.phone),
        ek = emailKey(e.email)
      if (pk) push(byPhone, pk, e)
      if (ek) push(byEmail, ek, e)
      if (!pk && !ek && !e.archivedAt)
        for (const k of detailKeys({ name: e.name, position: dt === "candidate" ? e.jobRole : e.serviceType }, e.location, e.enquiryDate))
          if (!byDetails.has(k)) byDetails.set(k, e)
    }
    const byExt = new Map<string, ExistingLead>()
    if (matchIds.length) {
      const matches = await db
        .select({ lead: s.leads, hr: s.hrServiceLeads })
        .from(s.leads)
        .leftJoin(s.hrServiceLeads, eq(s.hrServiceLeads.leadId, s.leads.id))
        .where(sql`${s.leads.id} in (select jsonb_array_elements_text(${JSON.stringify(matchIds)}::jsonb)::uuid)`)
      for (const { lead, hr } of matches) byExt.set(normaliseKey(lead.externalId), { ...lead, hr })
    }
    const stageLabels = new Map(ctx.stages.map((st) => [st.id, st.label]))
    const sourceNames = new Map(ctx.sources.map((x) => [x.id, x.name]))
    const stageLabel = (id: number) => stageLabels.get(id) ?? String(id)
    const sourceName = (id: number | null) => (id ? (sourceNames.get(id) ?? null) : null)
    const seenExt = new Map<string, number>()
    /** Contact key → the rows of this file that have it. One number typed on every row stays cheap: only the first SAME_CONTACT are compared. */
    const seenContact = new Map<string, { row: number; entry: Entry }[]>()
    const seenDetails = new Map<string, number>()
    const remember = (keys: string[], row: number, entry: Entry) => {
      for (const k of keys) {
        const rows = seenContact.get(k)
        if (!rows) seenContact.set(k, [{ row, entry }])
        else if (rows.length < SAME_CONTACT) rows.push({ row, entry })
      }
    }

    for (const r of results) {
      if (r.status === "invalid") continue
      const n = r.normalized
      const ext = r.externalId ? normaliseKey(r.externalId) : null
      const pKey = phoneKey(n.phone)
      const eKey = emailKey(n.email)
      const contactKeys = [...(pKey ? ["p" + pKey] : []), ...(eKey ? ["e" + eKey] : [])]
      const entry = entryOf(dt, n)
      // 9999999999 is typed for "no number": another name with it is worth a look, but is not "already here".
      const placeholder = !!pKey && isPlaceholderPhone(String(n.phone))
      const nameFits = (name: unknown) => !placeholder || normaliseKey(name) === normaliseKey(n.name)
      if (ext) {
        if (seenExt.has(ext)) {
          r.status = "duplicate_in_file"
          r.issues.push({
            field: "external_id",
            severity: "error",
            code: "duplicate_in_file",
            message: `Record ID "${r.externalId}" appears more than once in this file (first on row ${seenExt.get(ext)}).`,
            value: r.externalId,
          })
          continue
        }
        seenExt.set(ext, r.rowNumber)
        const match = byExt.get(ext)
        if (match) {
          r.matchedRecordId = match.id
          const next = leadComparable(dt, n, mapped)
          const ch = diff(next, existingComparable(match, Object.keys(next), stageLabel, sourceName))
          if (undoneByImport(match)) ch.record = { from: "Removed by undo", to: "Back in the list" }
          else if (match.archivedAt)
            r.issues.push({
              field: null,
              severity: "warning",
              code: "archived_record",
              message: `"${match.name}" was archived in the MIS and stays archived. An administrator can restore it.`,
            })
          r.changes = Object.keys(ch).length ? ch : null
          r.status = r.changes ? "update" : "unchanged"
          remember(contactKeys, r.rowNumber, entry)
          continue
        }
        // An ID we have not seen before is a new record – but it may still be a person we already have under another
        // (or no) ID: same contact check as rows without an ID (otherwise a silent duplicate is created).
      }
      // New row: look for a possible match by phone / email (database and earlier rows).
      const dbMatches = [...((pKey && byPhone.get(pKey)) || []), ...((eKey && byEmail.get(eKey)) || [])]
      const fileMatches = contactKeys.flatMap((k) => (seenContact.get(k) ?? []).map((m) => ({ ...m, sure: k[0] !== "p" || nameFits(m.entry.name) })))
      // Nothing to call or write to, and no ID: the same name, position and place (and day, when the file has one) is the same entry.
      // Without this, uploading a corrected file again added every such person a second time.
      if (!ext && !contactKeys.length) {
        const keys = detailKeys(entry, n.location, isDefaulted(n, "enquiry_date") ? null : n.enquiry_date)
        const key = keys[keys.length - 1]
        const known = byDetails.get(key)
        const row = seenDetails.get(key)
        if (known || row) {
          r.status = "possible_duplicate"
          r.matchedRecordId = known?.id ?? null
          r.issues.push({
            field: null,
            severity: "warning",
            code: "already_here",
            message: known ? `Already in the MIS as existing record "${known.name}".` : `Same as row ${row} in this file.`,
          })
        }
        for (const k of keys) if (!seenDetails.has(k)) seenDetails.set(k, r.rowNumber)
        continue
      }
      // An archived record is out of the lists: a new row for that person is not "already here".
      const dbSame = dbMatches.find((e) => !e.archivedAt && (nameFits(e.name) || (!!eKey && emailKey(e.email) === eKey)) && sameEntry(dt, entry, { name: e.name, position: dt === "candidate" ? e.jobRole : e.serviceType }))
      const fileSame = fileMatches.find((m) => m.sure && sameEntry(dt, entry, m.entry))
      const dbMatch = dbSame ?? (fileSame ? null : (dbMatches[0] ?? null))
      const fileMatch = fileSame ?? fileMatches[0] ?? null
      if (dbSame || fileSame) {
        r.status = "possible_duplicate"
        r.matchedRecordId = dbSame?.id ?? null
        r.issues.push({
          field: null,
          severity: "warning",
          code: "already_here",
          message: dbSame ? `Already in the MIS as existing record "${dbSame.name}".` : `Same as row ${fileSame!.row} in this file.`,
        })
      } else if (dbMatch || fileMatch) {
        r.status = "possible_duplicate"
        r.matchedRecordId = dbMatch ? dbMatch.id : null
        r.issues.push({
          field: null,
          severity: "warning",
          code: "possible_duplicate",
          message: dbMatch
            ? `This may be the same as existing record "${dbMatch.name}"${dbMatch.externalId ? ` (ID ${dbMatch.externalId})` : ""}${dbMatch.archivedAt ? " (archived)" : ""} – same phone or email. Choose whether to import it.`
            : `This may be the same as row ${fileMatch!.row} in this file (same phone or email). Choose whether to import it.`,
        })
      }
      remember(contactKeys, r.rowNumber, entry)
    }
  } else if (dt === "bd_enquiry") {
    const existing = await existingEnquiryKeys(db)
    const seen = new Map<string, number>()
    for (const r of results) {
      if (r.status === "invalid") continue
      const keys = bdEnquiryKeys(r.normalized)
      const key = hasOwnDate(r.normalized) ? keys.dated : keys.undated
      const inMis = existing.get(key)
      const inFile = seen.get(key)
      if (inMis || inFile) {
        r.status = "possible_duplicate"
        r.matchedRecordId = inMis ?? null
        r.issues.push({
          field: null,
          severity: "warning",
          code: "already_here",
          message: inMis ? "This company already has the same enquiry in the MIS." : `Same as row ${inFile} in this file.`,
        })
      }
      if (!inFile) seen.set(key, r.rowNumber)
    }
  } else if (dt === "income") {
    const ids = [...new Set(results.map((r) => r.externalId).filter(Boolean) as string[])]
    const existing = ids.length ? await db.select().from(s.incomeEntries).where(inArray(s.incomeEntries.externalId, ids)) : []
    const byExt = new Map(existing.map((e) => [e.externalId, e]))
    const pays = existing.length
      ? await db
          .select()
          .from(s.incomePayments)
          .where(
            inArray(
              s.incomePayments.incomeEntryId,
              existing.map((e) => e.id),
            ),
          )
      : []
    const payKeys = new Set(pays.map((p) => `${p.incomeEntryId}|${p.dedupeKey}`))
    const firstRow = new Map<string, StagedRow>()
    const seenPay = new Set<string>()
    /** Income and payment details → the first row that has them, whatever its record ID. */
    const seenMoney = new Map<string, StagedRow>()
    for (const r of results) {
      if (r.status === "invalid" || !r.externalId) continue
      const known = byExt.get(r.externalId)
      // A guessed type never replaces the one staff chose.
      if (known && isDefaulted(r.normalized, "income_type")) r.normalized = { ...r.normalized, income_type: known.incomeType }
      const n = r.normalized
      const entry: Record<string, unknown> = {
        income_date: n.income_date,
        income_type: n.income_type,
        status: n.status,
        amount: n.amount,
        currency: n.currency,
        invoice_date: n.invoice_date ?? null,
        related_record_external_id: n.related_record_external_id ?? null,
      }
      if (columnMapHas(columnMap, "consultant_email")) entry.consultant_id = n.consultant_id ?? null
      const pk = paymentKey(n)
      const first = firstRow.get(r.externalId)
      if (first) {
        const fe = first.normalized
        const conflict = ["income_date", "income_type", "status", "amount", "currency"].some((k) => !same(fe[k], n[k]))
        if (conflict) {
          r.status = "invalid"
          r.issues.push({
            field: "external_id",
            severity: "error",
            code: "conflicting_rows",
            message: `Record ID "${r.externalId}" appears again (row ${first.rowNumber}) with different income details.`,
          })
          continue
        }
        if (!pk || seenPay.has(`${r.externalId}|${pk}`)) {
          r.status = "duplicate_in_file"
          r.issues.push({
            field: "external_id",
            severity: "error",
            code: "duplicate_in_file",
            message: `This row repeats row ${first.rowNumber}.`,
          })
          continue
        }
      } else firstRow.set(r.externalId, r)
      if (pk) seenPay.add(`${r.externalId}|${pk}`)
      const match = byExt.get(r.externalId)
      if (match) {
        r.matchedRecordId = match.id
        if (match.currency !== n.currency && n.currency) {
          r.status = "invalid"
          r.issues.push({
            field: "currency",
            severity: "error",
            code: "currency_changed",
            message: `Currency ${String(n.currency)} differs from the existing record (${match.currency}). Currencies are never converted automatically.`,
          })
          continue
        }
        const prev: Record<string, unknown> = {
          income_date: match.incomeDate,
          income_type: match.incomeType,
          status: match.status,
          amount: match.amount,
          currency: match.currency,
          invoice_date: match.invoiceDate,
          related_record_external_id: match.relatedExternalId,
          consultant_id: match.consultantId,
        }
        // An empty cell says nothing about the existing record.
        const ch = first ? {} : diff(Object.fromEntries(Object.entries(entry).filter(([, v]) => v !== null)), prev)
        const newPayment = !!pk && !payKeys.has(`${match.id}|${pk}`)
        if (newPayment) ch.payment = { from: null, to: `${n.paid_amount} on ${formatDate(String(n.paid_date))}` }
        r.changes = Object.keys(ch).length ? ch : null
        r.status = r.changes ? "update" : "unchanged"
      } else if (first) {
        r.status = "new"
        r.changes = { payment: { from: null, to: `${n.paid_amount} on ${formatDate(String(n.paid_date))}` } }
      }
      if (pk) {
        const money = [n.income_date, n.income_type, n.amount, n.currency, n.paid_date, n.paid_amount].join("|")
        const twin = seenMoney.get(money)
        if (!twin) seenMoney.set(money, r)
        // Left out unless staff pick the row, so one payment entered twice is not counted twice. A payment we already have is no question.
        else if (twin.externalId !== r.externalId && !(match && payKeys.has(`${match.id}|${pk}`))) {
          r.status = "possible_duplicate"
          r.issues.push({
            field: null,
            severity: "warning",
            code: "already_here",
            message: `Same date, type, amount and payment as row ${twin.rowNumber}, with another record ID. Add it only if it is a separate payment.`,
          })
        }
      }
    }
  } else if (dt === "targets") {
    const existing = await db.select().from(s.targets)
    const key = (t: { pt: unknown; ps: unknown; it: unknown; c: unknown }) => `${t.pt}|${t.ps}|${t.it}|${t.c}`
    const byKey = new Map(existing.map((t) => [key({ pt: t.periodType, ps: t.periodStart, it: t.incomeType, c: t.currency }), t]))
    const seen = new Map<string, number>()
    for (const r of results) {
      if (r.status === "invalid") continue
      const n = r.normalized
      const k = key({ pt: n.period_type, ps: n.period_start, it: n.income_type, c: n.currency })
      if (seen.has(k)) {
        r.status = "duplicate_in_file"
        r.issues.push({
          field: null,
          severity: "error",
          code: "duplicate_in_file",
          message: `The same target (period, income type and currency) is already on row ${seen.get(k)}.`,
        })
        continue
      }
      seen.set(k, r.rowNumber)
      const match = byKey.get(k)
      if (match) {
        r.matchedRecordId = match.id
        const ch = diff(
          {
            target_amount: n.target_amount,
            notes: n.notes ?? null,
            shortfall_reason: n.shortfall_reason ?? null,
            improvement_suggestion: n.improvement_suggestion ?? null,
          },
          {
            target_amount: match.targetAmount,
            notes: match.notes,
            shortfall_reason: match.shortfallReason,
            improvement_suggestion: match.improvementSuggestion,
          },
        )
        for (const k of ["notes", "shortfall_reason", "improvement_suggestion"]) if (!columnMapHas(columnMap, k) || n[k] == null) delete ch[k]
        r.changes = Object.keys(ch).length ? ch : null
        r.status = r.changes ? "update" : "unchanged"
      }
    }
  }
  return results
}

function columnMapHas(m: Record<string, string>, k: string) {
  return !!m[k]
}

export function paymentKey(n: Record<string, unknown>) {
  if (n.paid_amount === null || n.paid_amount === undefined || !n.paid_date) return null
  return `${n.paid_date}|${Number(n.paid_amount).toFixed(2)}|${normaliseKey(n.payment_reference ?? "")}`
}

function countStatuses(rows: { status: string; issues: Issue[] }[]) {
  const c = { total: rows.length, new: 0, update: 0, unchanged: 0, duplicate_in_file: 0, possible_duplicate: 0, invalid: 0, warnings: 0 }
  for (const r of rows) {
    c[r.status as RowStatus]++
    if (r.issues.some((i) => i.severity === "warning")) c.warnings++
  }
  return c
}

export async function stageImport(db: Transactions, p: StageParams) {
  const settings = await db.transaction((tx) => getSettings(tx))
  const parsed = await parseFile(p.filename, p.buffer, settings.maxImportRows)
  const sheet = parsed.sheets.find((x) => x.name === p.sheetName) ?? (parsed.sheets.length === 1 ? parsed.sheets[0] : null)
  if (!sheet) throw new ImportError("Please choose which worksheet to import.")
  if (isInstructionsSheet(sheet.name))
    throw new ImportError(`"${sheet.name}" is the help sheet of the template, not data. Choose the worksheet that holds your records.`)
  if (!sheet.rows.length) throw new ImportError("This worksheet has no data rows under the header row.")
  if (sheet.truncated)
    throw new ImportError(
      `This worksheet has more than ${settings.maxImportRows.toLocaleString("en-IN")} rows. Please split it into smaller files.`,
    )

  const fields = FIELDS[p.dataType]
  const columnMap = Object.fromEntries(
    Object.entries(p.columnMap).filter(([k, h]) => h && fields.some((f) => f.key === k) && sheet.headers.includes(h)),
  )
  const missing = fields.filter((f) => f.required && !columnMap[f.key] && !(f.type === "currency" && p.defaultCurrency))
  if (missing.length) throw new ImportError(`Please choose a column for: ${missing.map((f) => f.label).join(", ")}.`)

  const ctx = await db.transaction((tx) => buildContext(tx, p.dataType, p.dateFormat, p.defaultCurrency, p.platformScope ?? null))
  ctx.allowMadeUpPhones = p.allowMadeUpPhones
  const validated = validateRows(ctx, columnMap, sheet.rows)
  return db.transaction((tx) => storeCheck(tx, p, { settings, sheet, columnMap, ctx, validated }))
}

/** Second half of a check, in one transaction: compare with the records we have and store the result for review. */
async function storeCheck(
  tx: Tx,
  p: StageParams,
  o: {
    settings: AppSettings
    sheet: ParsedSheet
    columnMap: Record<string, string>
    ctx: ValidationContext
    validated: StagedRow[]
  },
) {
  const { settings, sheet, columnMap, ctx } = o
  // Copied, because a step may run again after a lost connection and classifying fills the rows in.
  const staged = await classifyRows(tx, ctx, columnMap, o.validated.map((r) => ({ ...r, issues: [...r.issues] })))
  const counts = countStatuses(staged)
  const usedHeaders = new Set(Object.values(columnMap))
  const unmapped = sheet.headers.filter((h) => !usedHeaders.has(h))

  const [dupBatch] = await tx
    .select({ id: s.importBatches.id })
    .from(s.importBatches)
    .where(and(eq(s.importBatches.fileHash, p.fileHash), eq(s.importBatches.status, "committed")))
    .orderBy(desc(s.importBatches.committedAt))
    .limit(1)

  const organisationId = p.organisationId ?? requireCurrentOrgId()
  const batchValues = {
    organisationId,
    dataType: p.dataType,
    status: "staged",
    originalFilename: p.filename.slice(0, 255),
    fileHash: p.fileHash,
    fileSize: p.buffer.byteLength,
    storageKey: p.storageKey,
    sheetName: sheet.name,
    columnMap,
    dateFormat: p.dateFormat,
    defaultCurrency: ctx.defaultCurrency,
    reportingDate: p.reportingDate,
    uploadedBy: p.userId,
    totalRows: counts.total,
    newRows: counts.new,
    updatedRows: counts.update,
    unchangedRows: counts.unchanged,
    duplicateRows: counts.duplicate_in_file,
    reviewRows: counts.possible_duplicate,
    rejectedRows: counts.invalid,
    warningRows: counts.warnings,
    unmappedColumns: unmapped,
    duplicateOfBatchId: dupBatch?.id ?? null,
    isDemo: settings.dataMode === "demo",
  }

  const store = async () => {
    let id = p.batchId
    if (id) {
      const [b] = await tx.select().from(s.importBatches).where(eq(s.importBatches.id, id)).for("update")
      if (!b || b.status !== "staged") throw new ImportError("This import can no longer be changed.")
      await tx.delete(s.importRows).where(eq(s.importRows.batchId, id))
      await tx.update(s.importBatches).set(batchValues).where(eq(s.importBatches.id, id))
    } else {
      // Re-checking the same file (e.g. after going back in the wizard) supersedes this user's earlier staged batch of
      // that file, so only one staged copy can ever be committed.
      await tx
        .update(s.importBatches)
        .set({ status: "cancelled", errorMessage: "Superseded by a newer check of the same file." })
        .where(
          and(
            eq(s.importBatches.fileHash, p.fileHash),
            eq(s.importBatches.dataType, p.dataType),
            // Another sheet of the same workbook is not an earlier check of this one.
            eq(s.importBatches.sheetName, sheet.name),
            eq(s.importBatches.uploadedBy, p.userId),
            eq(s.importBatches.status, "staged"),
          ),
        )
      const [b] = await tx.insert(s.importBatches).values(batchValues).returning({ id: s.importBatches.id })
      id = b.id
    }
    for (let i = 0; i < staged.length; i += 500) await storeRows(tx, organisationId, id, staged.slice(i, i + 500))
    return id
  }
  const batchId = await store()

  return { batchId, counts, unmapped, duplicateOfBatchId: dupBatch?.id ?? null }
}

/** Text as the database can hold it: a cut in the middle of an emoji leaves half a character, which JSON for PostgreSQL may not contain. */
const storable = (_key: string, value: unknown) => (typeof value === "string" ? value.toWellFormed().replaceAll("\u0000", "") : value)

/**
 * Checked rows with their issues, sent as two JSON values. One parameter per field was over 100,000 of them for 10,000 rows, and writing
 * and reading those statements took far longer than storing the rows.
 */
async function storeRows(tx: Tx, organisationId: string, batchId: string, staged: StagedRow[]) {
  const rows = staged.map((r) => ({
    row_number: r.rowNumber,
    raw: r.raw,
    normalized: r.normalized,
    external_id: r.externalId,
    status: r.status,
    decision: r.status === "possible_duplicate" ? "exclude" : null,
    matched_record_id: r.matchedRecordId,
    changes: r.changes,
  }))
  const issues = staged.flatMap((r) => r.issues.map((i) => ({ row_number: r.rowNumber, ...i }))).map((i, position) => ({ position, ...i }))
  await tx.execute(sql`
    WITH stored AS (
      INSERT INTO import_rows (organisation_id, batch_id, row_number, raw, normalized, external_id, status, decision, matched_record_id, changes)
      SELECT ${organisationId}::uuid, ${batchId}::uuid, r.*
      FROM json_to_recordset(${JSON.stringify(rows, storable)}::text::json) AS r(
        row_number int, raw jsonb, normalized jsonb, external_id text, status text, decision text, matched_record_id text, changes jsonb)
      ORDER BY r.row_number
      RETURNING id, row_number
    )
    INSERT INTO import_row_issues (organisation_id, batch_id, row_id, field, severity, code, message, value)
    SELECT ${organisationId}::uuid, ${batchId}::uuid, stored.id, i.field, i.severity, i.code, i.message, i.value
    FROM json_to_recordset(${JSON.stringify(issues, storable)}::text::json) AS i(
      position int, row_number int, field text, severity text, code text, message text, value text)
    JOIN stored ON stored.row_number = i.row_number
    ORDER BY i.position`)
}

// ───────────────────────────── commit
export type CommitOptions = {
  batchId: string
  userId: string
  userEmail?: string | null
  /** The possible-duplicate rows the user picked. Every other one is skipped (owner decision, 25 Dec 2026). */
  includeRowIds?: number[]
  applyUpdates?: boolean
  acknowledgeDuplicateFile?: boolean
}

/** `db`: every group of rows is its own transaction, so it must not already be inside one (that would keep them all open to the end). */
export async function commitBatch(db: Transactions, o: CommitOptions) {
  // 2,000 rows: about 250 statements, so a request stays within seconds.
  const MAX_CHUNKS_PER_REQUEST = 20
  const first = await db.transaction(async (tx) => {
    const [batch] = await tx.select().from(s.importBatches).where(eq(s.importBatches.id, o.batchId)).for("update")
    if (!batch) throw new ImportError("This import was not found.")
    if (batch.status === "committed") throw new ImportError("This import has already been saved. Nothing was changed.")
    if (batch.status !== "staged" && batch.status !== "committing")
      throw new ImportError("This import was cancelled and cannot be saved. Please check the file again.")
    if (batch.status === "staged") {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`import:${batch.fileHash}`}))`)
      const [twin] = await tx
        .select({ id: s.importBatches.id })
        .from(s.importBatches)
        .where(
          and(
            eq(s.importBatches.fileHash, batch.fileHash),
            eq(s.importBatches.status, "committed"),
            sql`${s.importBatches.id} <> ${batch.id}`,
          ),
        )
        .limit(1)
      if ((batch.duplicateOfBatchId || twin) && !o.acknowledgeDuplicateFile)
        throw new ImportError("This exact file was imported before. Tick the confirmation box if you really want to import it again.")
      if (o.includeRowIds?.length)
        await tx
          .update(s.importRows)
          .set({ decision: "include" })
          .where(
            and(
              eq(s.importRows.batchId, batch.id),
              eq(s.importRows.status, "possible_duplicate"),
              inArray(s.importRows.id, o.includeRowIds),
            ),
          )
      await tx
        .update(s.importBatches)
        .set({ status: "committing", errorMessage: null, committedBy: o.userId, applyUpdates: o.applyUpdates ?? true })
        .where(eq(s.importBatches.id, batch.id))
    }
    return batch
  })
  const batch = { ...first, status: "committing" }
  const applyUpdates = first.status === "committing" ? first.applyUpdates : (o.applyUpdates ?? true)
  try {
    const dt = batch.dataType as DataType
    if (!isLeadType(dt) && dt !== "bd_enquiry" && dt !== "income" && dt !== "targets") throw new ImportError("This import type cannot be committed.")
    // Each bounded transaction atomically saves a chunk and its row results. A retry skips rows with results.
    let chunks = 0
    for (;;) {
      const done = await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`import:${batch.fileHash}`}))`)
        const [current] = await tx.select().from(s.importBatches).where(eq(s.importBatches.id, batch.id)).for("update")
        if (!current || current.status !== "committing") throw new ImportError("This import is no longer in progress.")
        const rows = await tx
          .select()
          .from(s.importRows)
          .where(and(eq(s.importRows.batchId, batch.id), sql`${s.importRows.result} is null`))
          .orderBy(asc(s.importRows.rowNumber))
          .limit(100)
        if (!rows.length) return true
        const stats = { inserted: 0, updated: 0, unchanged: 0, skipped: 0, rejected: 0 }
        if (isLeadType(dt)) await commitLeads(tx, current, rows, dt, applyUpdates, stats)
        else if (dt === "bd_enquiry") await commitBd(tx, current, rows, o.userId, stats)
        else if (dt === "income") await commitIncome(tx, current, rows, applyUpdates, stats)
        else await commitTargets(tx, current, rows, applyUpdates, o.userId, stats)
        return false
      })
      if (done) break
      if (++chunks >= MAX_CHUNKS_PER_REQUEST) {
        const { open, stats } = await db.transaction((tx) => countResults(tx, batch.id))
        if (open) return { ...stats, complete: false }
      }
    }
    return await db.transaction(async (tx) => {
      const [current] = await tx.select().from(s.importBatches).where(eq(s.importBatches.id, batch.id)).for("update")
      // Finished already: this step ran before and only its answer was lost.
      if (current?.status === "committed") return { ...(await countResults(tx, batch.id)).stats, complete: true }
      if (!current || current.status !== "committing") throw new ImportError("This import is no longer in progress.")
      const { open, stats } = await countResults(tx, batch.id)
      if (open)
        throw new ImportError("Some rows remain incomplete. The import was not marked successful; resume it from Import History.")
      await tx
        .update(s.importBatches)
        .set({
          status: "committed",
          committedAt: new Date(),
          committedBy: o.userId,
          errorMessage: null,
          newRows: stats.inserted,
          updatedRows: stats.updated,
          unchangedRows: stats.unchanged,
          rejectedRows: stats.rejected,
        })
        .where(eq(s.importBatches.id, batch.id))
      await audit(
        {
          userId: o.userId,
          userEmail: o.userEmail,
          action: "import.commit",
          entity: "import_batch",
          entityId: batch.id,
          details: { dataType: dt, file: batch.originalFilename, ...stats },
        },
        tx,
      )
      return { ...stats, complete: true }
    })
  } catch (e) {
    await db
      .transaction((tx) =>
        tx
          .update(s.importBatches)
          .set({ errorMessage: e instanceof ImportError ? e.message.slice(0, 1000) : "Chunk failed; retry to resume." }) // never persist raw DB errors (may embed imported PII)
          .where(and(eq(s.importBatches.id, o.batchId), eq(s.importBatches.status, "committing"))),
      )
      .catch(() => {})
    throw e
  }
}

type Batch = typeof s.importBatches.$inferSelect
type Row = typeof s.importRows.$inferSelect
type Stats = { inserted: number; updated: number; unchanged: number; skipped: number; rejected: number }

/** How the rows of a batch ended so far; `open` rows still have to be saved. */
async function countResults(db: DbOrTx, batchId: string) {
  const rows = await db
    .select({ result: s.importRows.result, n: count() })
    .from(s.importRows)
    .where(eq(s.importRows.batchId, batchId))
    .groupBy(s.importRows.result)
  const of = (result: string | null) => rows.find((r) => r.result === result)?.n ?? 0
  const stats: Stats = {
    inserted: of("inserted"),
    updated: of("updated"),
    unchanged: of("unchanged"),
    skipped: of("skipped"),
    rejected: of("rejected"),
  }
  return { open: of(null), stats }
}

function shouldWrite(r: Row, applyUpdates: boolean): "insert" | "update" | "touch" | "skip" | "reject" {
  if (r.status === "invalid") return "reject"
  // The same record twice in one file: the first row is added, there is nothing to fix in the second.
  if (r.status === "duplicate_in_file") return "skip"
  if (r.status === "possible_duplicate") return r.decision === "include" ? "insert" : "skip"
  if (r.status === "new") return "insert"
  if (r.status === "update") return applyUpdates ? "update" : "skip"
  return "touch" // unchanged: snapshot only
}

type RowResult = { id: number; result: "inserted" | "updated" | "unchanged"; matchedRecordId?: string | null }

/**
 * `source` for one UPDATE of many rows, each with its own values: `values` as rows of the table's own type, named v. A statement per row
 * made a file of a few thousand rows wait for tens of thousands of answers from the database, one after the other.
 */
function valueRows(table: PgTable, values: Record<string, unknown>[]) {
  const columns = getTableColumns(table) as Record<string, PgColumn>
  const json = values.map((v) => Object.fromEntries(Object.entries(v).map(([k, x]) => [columns[k].name, x ?? null])))
  return sql`jsonb_populate_recordset(null::${sql.identifier(getTableName(table))}, ${JSON.stringify(json)}::jsonb) as v`
}
/** SET list of an upsert of many rows: the values each row would have been inserted with. */
function fromExcluded(table: PgTable, keys: string[]) {
  const columns = getTableColumns(table) as Record<string, PgColumn>
  return Object.fromEntries(keys.map((k) => [k, sql`excluded.${sql.identifier(columns[k].name)}`]))
}

/** Writes the rows that are not applied, and returns the others. */
async function setAside(tx: Tx, rows: Row[], applyUpdates: boolean, stats: Stats) {
  const work: { r: Row; action: "insert" | "update" | "touch"; n: Record<string, unknown> }[] = []
  const aside = { rejected: [] as number[], skipped: [] as number[] }
  for (const r of rows) {
    const action = shouldWrite(r, applyUpdates)
    if (action === "reject") aside.rejected.push(r.id)
    else if (action === "skip") aside.skipped.push(r.id)
    else work.push({ r, action, n: r.normalized as Record<string, unknown> })
  }
  for (const result of ["rejected", "skipped"] as const) {
    stats[result] += aside[result].length
    if (aside[result].length) await tx.update(s.importRows).set({ result }).where(inArray(s.importRows.id, aside[result]))
  }
  return work
}

async function saveResults(tx: Tx, results: RowResult[], stats: Stats) {
  for (const r of results) stats[r.result]++
  if (!results.length) return
  await tx
    .update(s.importRows)
    .set({
      result: sql`v.result`,
      // A row without a record of its own keeps the match found when the file was checked.
      matchedRecordId: sql`coalesce(v.matched_record_id, ${s.importRows.matchedRecordId})`,
    })
    .from(valueRows(s.importRows, results))
    .where(sql`${s.importRows.id} = v.id`)
}

/** For an UPDATE from valueRows(): an empty new value keeps the stored one. */
function keepWhenEmpty(table: PgTable, keys: string[]) {
  const columns = getTableColumns(table) as Record<string, PgColumn>
  return Object.fromEntries(keys.map((k) => [k, sql`coalesce(v.${sql.identifier(columns[k].name)}, ${columns[k]})`]))
}
/** The same for an upsert. */
function keepWhenExcludedEmpty(table: PgTable, keys: string[]) {
  const columns = getTableColumns(table) as Record<string, PgColumn>
  return Object.fromEntries(keys.map((k) => [k, sql`coalesce(excluded.${sql.identifier(columns[k].name)}, ${columns[k]})`]))
}

async function commitBd(tx: Tx, batch: Batch, rows: Row[], userId: string, stats: Stats) {
  const work = await setAside(tx, rows, false, stats)
  const ids = await insertBdEnquiries(tx, batch.organisationId, userId, work.map((w) => w.n))
  await saveResults(tx, work.map(({ r }, i) => ({ id: r.id, result: "inserted", matchedRecordId: ids[i] })), stats)
}

async function commitLeads(tx: Tx, batch: Batch, rows: Row[], type: LeadType, applyUpdates: boolean, stats: Stats) {
  const asOf = batch.reportingDate
  const mapped = new Set(Object.keys(batch.columnMap))
  const work = await setAside(tx, rows, applyUpdates, stats)
  if (!work.length) return
  const dateStages = await tx
    .select({ id: s.stageDefinitions.id, dateField: s.stageDefinitions.dateField })
    .from(s.stageDefinitions)
    .where(and(eq(s.stageDefinitions.leadType, type), isNotNull(s.stageDefinitions.dateField)))
  // Most recent earlier committed import of this lead type (for "new since last import" detection).
  const [prevBatch] = await tx
    .select({ reportingDate: s.importBatches.reportingDate })
    .from(s.importBatches)
    .where(and(eq(s.importBatches.dataType, type), eq(s.importBatches.status, "committed"), lt(s.importBatches.reportingDate, asOf)))
    .orderBy(desc(s.importBatches.reportingDate))
    .limit(1)

  // The records these rows belong to: by record ID, or by the match found when the file was checked.
  const externalIds = work.flatMap((w) => (w.r.externalId ? [w.r.externalId] : []))
  const matchedIds = work.flatMap((w) => (!w.r.externalId && w.action !== "insert" && w.r.matchedRecordId ? [w.r.matchedRecordId] : []))
  const found = await tx
    .select({
      id: s.leads.id,
      name: s.leads.name,
      stageId: s.leads.stageId,
      leadType: s.leads.leadType,
      externalId: s.leads.externalId,
      milestoneDates: s.leads.milestoneDates,
      extra: s.leads.extra,
      lastSeenOn: s.leads.lastSeenOn,
      archivedAt: s.leads.archivedAt,
      archiveReason: s.leads.archiveReason,
    })
    .from(s.leads)
    .where(
      and(
        eq(s.leads.organisationId, batch.organisationId),
        or(
          externalIds.length ? and(eq(s.leads.leadType, type), inArray(s.leads.externalId, externalIds)) : undefined,
          matchedIds.length ? inArray(s.leads.id, matchedIds) : undefined,
          sql`false`,
        ),
      ),
    )
  const byExternalId = new Map(found.filter((l) => l.externalId && l.leadType === type).map((l) => [l.externalId!, l]))
  const byId = new Map(found.map((l) => [l.id, l]))

  const inserts: (typeof s.leads.$inferInsert)[] = []
  const updates: Record<string, unknown>[] = []
  const touched: string[] = []
  const restored: string[] = []
  const before: { id: string; name: string; from: number }[] = []
  const hrRows: (typeof s.hrServiceLeads.$inferInsert)[] = []
  const hrKeys = type === "hr_service" ? Object.entries(HR_COLUMNS).filter(([field]) => mapped.has(field)) : []
  const leadIds: string[] = []
  const updatedAt = new Date().toISOString()

  for (const { r, action, n } of work) {
    const milestoneDates: Record<string, string> = {}
    for (const f of MILESTONE_FIELDS) if (n[f]) milestoneDates[f] = String(n[f])
    const common: Partial<typeof s.leads.$inferInsert> = {}
    for (const [field, col] of Object.entries(LEAD_COLUMNS)) {
      const src = field === "name" ? (type === "candidate" ? "candidate_name" : "employer_name") : field
      if (mapped.has(src)) (common as Record<string, unknown>)[col] = n[field] ?? null
    }
    if (mapped.has("source")) {
      common.sourceRaw = (n.source_raw as string) ?? null
      common.sourceId = (n.source_id as number) ?? null
      common.platform = (n.platform as string) ?? "other"
    }
    if (mapped.has("current_stage")) {
      common.stageId = n.stage_id as number
      common.stageRaw = (n.stage_raw as string) ?? null
    }

    const existing = r.externalId
      ? byExternalId.get(r.externalId)
      : action !== "insert" && r.matchedRecordId
        ? byId.get(r.matchedRecordId)
        : undefined
    if (action === "insert" && existing) {
      throw new ImportError(
        `Record ID "${r.externalId}" was added by another import after this file was checked. Please check the file again before saving.`,
      )
    }

    let leadId: string
    if (action === "insert") {
      leadId = randomUUID()
      inserts.push({
        id: leadId,
        organisationId: batch.organisationId,
        ...common,
        leadType: type,
        name: (n.name as string) ?? "(no name)",
        enquiryDate: n.enquiry_date as string,
        stageId: n.stage_id as number,
        platform: (n.platform as string) ?? "other",
        milestoneDates,
        extra: (n.extra as Record<string, unknown>) ?? {},
        isDemo: batch.isDemo,
        createdBatchId: batch.id,
        updatedBatchId: batch.id,
        lastSeenOn: asOf,
      })
    } else {
      if (!existing) throw new ImportError(`Row ${r.rowNumber}: the matching record no longer exists. Please check the file again.`)
      leadId = existing.id
      if (action === "update") {
        if (undoneByImport(existing)) restored.push(leadId)
        before.push({ id: leadId, name: existing.name, from: existing.stageId })
        // A guess ("no date, so today") is for new records only; null keeps the stored value (keepWhenEmpty).
        if (isDefaulted(n, "enquiry_date") && mapped.has("enquiry_date")) common.enquiryDate = null as never
        if (isDefaulted(n, "source") && mapped.has("source")) Object.assign(common, { sourceRaw: null, sourceId: null, platform: null })
        if (isDefaulted(n, "current_stage") && mapped.has("current_stage")) Object.assign(common, { stageId: null, stageRaw: null })
        updates.push({
          id: leadId,
          ...common,
          milestoneDates: { ...existing.milestoneDates, ...milestoneDates },
          extra: { ...existing.extra, ...((n.extra as Record<string, unknown>) ?? {}) },
          updatedBatchId: batch.id,
          updatedAt,
          lastSeenOn: existing.lastSeenOn && existing.lastSeenOn > asOf ? existing.lastSeenOn : asOf,
        })
      } else touched.push(leadId)
    }
    leadIds.push(leadId)
    if (type === "hr_service" && action !== "touch")
      hrRows.push({
        organisationId: batch.organisationId,
        leadId,
        ...Object.fromEntries(hrKeys.map(([field, col]) => [col, n[field] ?? null])),
      })
  }

  // The records as they are now, for the snapshot and the stage history.
  const now = {
    id: s.leads.id,
    stageId: s.leads.stageId,
    nextFollowUpDate: s.leads.nextFollowUpDate,
    assignedTo: s.leads.assignedTo,
    platform: s.leads.platform,
    enquiryDate: s.leads.enquiryDate,
  }
  const saved = inserts.length ? await tx.insert(s.leads).values(inserts).returning(now) : []
  if (updates.length)
    saved.push(
      ...(await tx
        .update(s.leads)
        .set(keepWhenEmpty(s.leads, Object.keys(updates[0]).filter((k) => k !== "id")))
        .from(valueRows(s.leads, updates))
        .where(and(sql`${s.leads.id} = v.id`, eq(s.leads.organisationId, batch.organisationId)))
        .returning(now)),
    )
  if (touched.length)
    saved.push(
      ...(await tx
        .update(s.leads)
        .set({ lastSeenOn: sql`greatest(${s.leads.lastSeenOn}, ${asOf}::date)` })
        .where(and(inArray(s.leads.id, touched), eq(s.leads.organisationId, batch.organisationId)))
        .returning(now)),
    )
  // Back from an undone import: from now on this batch is the one that brought them in (and the one an undo removes).
  if (restored.length)
    await tx
      .update(s.leads)
      .set({ archivedAt: null, archivedBy: null, archiveReason: null, createdBatchId: batch.id })
      .where(and(inArray(s.leads.id, restored), eq(s.leads.organisationId, batch.organisationId)))
  const leads = new Map(saved.map((l) => [l.id, l]))
  if (type === "candidate") {
    // A stage the file changed takes the candidate's job with it, when it is clear which one.
    const moved = before.flatMap((x) => {
      const to = leads.get(x.id)?.stageId
      return to && to !== x.from ? [{ ...x, to }] : []
    })
    const withJobs = moved.length && (await vacanciesReady(tx))
      ? new Set(
          (
            await tx
              .selectDistinct({ id: s.candidateSubmissions.candidateLeadId })
              .from(s.candidateSubmissions)
              .where(and(eq(s.candidateSubmissions.organisationId, batch.organisationId), inArray(s.candidateSubmissions.candidateLeadId, moved.map((x) => x.id))))
          ).map((x) => x.id),
        )
      : null
    for (const x of moved)
      if (withJobs?.has(x.id)) await sharesFollowStage(tx, batch.organisationId, { id: batch.committedBy ?? batch.uploadedBy ?? null }, x, x.from, x.to, { strict: false })
  }
  if (hrRows.length)
    await tx
      .insert(s.hrServiceLeads)
      .values(hrRows)
      .onConflictDoUpdate({
        target: s.hrServiceLeads.leadId,
        set: hrKeys.length
          ? keepWhenExcludedEmpty(s.hrServiceLeads, hrKeys.map(([, col]) => col))
          : fromExcluded(s.hrServiceLeads, ["leadId"]),
      })

  // ── snapshot + stage history
  const known = [...updates.map((u) => u.id as string), ...touched]
  const prevSnaps = known.length
    ? await tx
        .selectDistinctOn([s.leadSnapshots.leadId], {
          leadId: s.leadSnapshots.leadId,
          stageId: s.leadSnapshots.stageId,
          asOf: s.leadSnapshots.asOf,
        })
        .from(s.leadSnapshots)
        .where(and(inArray(s.leadSnapshots.leadId, known), lte(s.leadSnapshots.asOf, asOf), ne(s.leadSnapshots.batchId, batch.id)))
        .orderBy(s.leadSnapshots.leadId, desc(s.leadSnapshots.asOf), desc(s.leadSnapshots.id))
    : []
  const prevSnap = new Map(prevSnaps.map((x) => [x.leadId, x]))
  const unseen = known.filter((id) => !prevSnap.has(id))
  const withHistory = new Set(
    unseen.length
      ? (
          await tx
            .selectDistinct({ leadId: s.leadStageEvents.leadId })
            .from(s.leadStageEvents)
            .where(and(inArray(s.leadStageEvents.leadId, unseen), ne(s.leadStageEvents.eventSource, "confirmed")))
        ).map((e) => e.leadId)
      : [],
  )

  const snapshots: (typeof s.leadSnapshots.$inferInsert)[] = []
  const events: (typeof s.leadStageEvents.$inferInsert)[] = []
  const results: RowResult[] = []
  work.forEach(({ r, action, n }, i) => {
    const lead = leads.get(leadIds[i])
    if (!lead) throw new ImportError(`Row ${r.rowNumber}: the matching record no longer exists. Please check the file again.`)
    const base = { organisationId: batch.organisationId, leadId: lead.id, batchId: batch.id }
    snapshots.push({
      ...base,
      asOf,
      stageId: lead.stageId,
      // The file's stage name only where the record really is at that stage (an unknown one is a guess for new records).
      data: { stage: n.stage_id === lead.stageId ? (n.stage_label ?? null) : null, nextFollowUp: lead.nextFollowUpDate, assignedTo: lead.assignedTo, platform: lead.platform },
    })

    // Confirmed history: milestone date columns + "date current stage was reached".
    const confirmed: { stageId: number; date: string }[] = []
    for (const st of dateStages) {
      const d = n[st.dateField!] as string | null
      if (d && d <= asOf) confirmed.push({ stageId: st.id, date: d })
    }
    if (n.stage_date && (n.stage_date as string) <= asOf)
      confirmed.push({ stageId: lead.stageId, date: n.stage_date as string })
    for (const c of confirmed) events.push({ ...base, stageId: c.stageId, eventSource: "confirmed", eventDate: c.date })
    const currentConfirmed = confirmed.some((c) => c.stageId === lead.stageId)

    const prev = prevSnap.get(lead.id)
    const isNewSinceLastImport = !!prevBatch && lead.enquiryDate > prevBatch.reportingDate
    if (prev) {
      // Observed change between two imports. Dated at this import; precision = the interval.
      if (prev.stageId !== lead.stageId && prev.asOf < asOf && !currentConfirmed)
        events.push({ ...base, stageId: lead.stageId, eventSource: "observed", eventDate: asOf, observedFrom: prev.asOf })
    } else if (!withHistory.has(lead.id)) {
      // First time we see this lead: baseline (date unknown, never counted as reached in a period).
      if (!isNewSinceLastImport) events.push({ ...base, stageId: lead.stageId, eventSource: "baseline", eventDate: asOf })
      // Lead appeared after the previous import, so its current stage was reached in between.
      else if (!currentConfirmed)
        events.push({ ...base, stageId: lead.stageId, eventSource: "observed", eventDate: asOf, observedFrom: lead.enquiryDate })
    }
    results.push({
      id: r.id,
      result: action === "insert" ? "inserted" : action === "update" ? "updated" : "unchanged",
      matchedRecordId: lead.id,
    })
  })
  await tx.insert(s.leadSnapshots).values(snapshots).onConflictDoNothing()
  if (events.length) await tx.insert(s.leadStageEvents).values(events).onConflictDoNothing()
  await saveResults(tx, results, stats)
}

async function commitIncome(tx: Tx, batch: Batch, rows: Row[], applyUpdates: boolean, stats: Stats) {
  const mapped = new Set(Object.keys(batch.columnMap))
  const work = await setAside(tx, rows, applyUpdates, stats)
  if (!work.length) return
  const relatedIds = [...new Set(work.flatMap((w) => (w.n.related_record_external_id ? [w.n.related_record_external_id as string] : [])))]
  const related = relatedIds.length
    ? await tx
        .select({ id: s.leads.id, externalId: s.leads.externalId, leadType: s.leads.leadType })
        .from(s.leads)
        .where(and(eq(s.leads.organisationId, batch.organisationId), inArray(s.leads.externalId, relatedIds)))
    : []
  type Entry = { id: string; externalId: string; currency: string }
  const entries = new Map<string, Entry>(
    (
      await tx
        .select({ id: s.incomeEntries.id, externalId: s.incomeEntries.externalId, currency: s.incomeEntries.currency })
        .from(s.incomeEntries)
        .where(
          and(
            eq(s.incomeEntries.organisationId, batch.organisationId),
            inArray(s.incomeEntries.externalId, [...new Set(work.map((w) => w.r.externalId!))]),
          ),
        )
    ).map((e) => [e.externalId, e]),
  )
  const inserts = new Map<string, typeof s.incomeEntries.$inferInsert>()
  const updates = new Map<string, Record<string, unknown>>()
  const payments: (typeof s.incomePayments.$inferInsert)[] = []
  const results: RowResult[] = []
  const updatedAt = new Date().toISOString()

  for (const { r, action, n } of work) {
    const relatedExt = (n.related_record_external_id as string | null) ?? null
    const candidates = relatedExt ? related.filter((l) => l.externalId === relatedExt) : []
    const values = {
      incomeDate: n.income_date as string,
      incomeType: n.income_type as string,
      status: n.status as string,
      amount: n.amount as number,
      currency: n.currency as string,
      invoiceDate: (n.invoice_date as string | null) ?? null,
      relatedExternalId: relatedExt,
      relatedLeadId: (candidates.find((l) => l.leadType === n.income_type) ?? candidates[0])?.id ?? null,
      ...(mapped.has("notes") ? { notes: (n.notes as string | null) ?? null } : {}),
      ...(mapped.has("consultant_email") ? { consultantId: (n.consultant_id as string | null) ?? null } : {}),
    }
    const externalId = r.externalId!
    let entry = entries.get(externalId)
    let result: RowResult["result"]
    if (!entry) {
      entry = { id: randomUUID(), externalId, currency: values.currency }
      entries.set(externalId, entry)
      inserts.set(externalId, {
        id: entry.id,
        organisationId: batch.organisationId,
        ...values,
        externalId,
        extra: (n.extra as Record<string, unknown>) ?? {},
        isDemo: batch.isDemo,
        createdBatchId: batch.id,
        updatedBatchId: batch.id,
      })
      result = "inserted"
    } else if (action === "update" || action === "insert") {
      if (entry.currency !== values.currency)
        throw new ImportError(`Row ${r.rowNumber}: currency differs from the existing record ${entry.externalId}.`)
      // Several rows of one record (one per payment): the last row's details count, as when they were written one by one.
      const pending = inserts.get(externalId)
      if (pending) Object.assign(pending, Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null)))
      else updates.set(externalId, { id: entry.id, ...values, updatedBatchId: batch.id, updatedAt })
      // A further payment of a new record was shown as new, so it is counted as added.
      result = action === "insert" ? "inserted" : "updated"
    } else result = "unchanged"
    const pk = paymentKey(n)
    if (pk && action !== "touch")
      payments.push({
        organisationId: batch.organisationId,
        incomeEntryId: entry.id,
        paymentDate: n.paid_date as string,
        amount: n.paid_amount as number,
        currency: entry.currency,
        reference: (n.payment_reference as string | null) ?? null,
        dedupeKey: pk,
        batchId: batch.id,
      })
    results.push({ id: r.id, result, matchedRecordId: entry.id })
  }
  if (inserts.size) await tx.insert(s.incomeEntries).values([...inserts.values()])
  if (updates.size) {
    const list = [...updates.values()]
    await tx
      .update(s.incomeEntries)
      .set({
        ...keepWhenEmpty(s.incomeEntries, Object.keys(list[0]).filter((k) => k !== "id")),
        // The link follows the related ID: a new ID that matches no lead must not keep pointing at the old lead.
        relatedLeadId: sql`case when v.related_external_id is null then ${s.incomeEntries.relatedLeadId} else v.related_lead_id end`,
      })
      .from(valueRows(s.incomeEntries, list))
      .where(and(sql`${s.incomeEntries.id} = v.id`, eq(s.incomeEntries.organisationId, batch.organisationId)))
  }
  if (payments.length) await tx.insert(s.incomePayments).values(payments).onConflictDoNothing()
  await saveResults(tx, results, stats)
}

async function commitTargets(tx: Tx, batch: Batch, rows: Row[], applyUpdates: boolean, userId: string, stats: Stats) {
  const mapped = new Set(Object.keys(batch.columnMap))
  const work = await setAside(tx, rows, applyUpdates, stats)
  const noteKeys = [
    ["notes", "notes"],
    ["shortfall_reason", "shortfallReason"],
    ["improvement_suggestion", "improvementSuggestion"],
  ].filter(([field]) => mapped.has(field))
  const results: RowResult[] = work.filter((w) => w.action === "touch").map((w) => ({ id: w.r.id, result: "unchanged" }))
  const write = work.filter((w) => w.action !== "touch")
  if (write.length) {
    const key = (t: { periodType?: string | null; periodStart: string; incomeType: string; currency: string }) =>
      [t.periodType, t.periodStart, t.incomeType, t.currency].join("|")
    const values = write.map(({ n }) => ({
      organisationId: batch.organisationId,
      periodType: n.period_type as string,
      periodStart: n.period_start as string,
      incomeType: n.income_type as string,
      currency: n.currency as string,
      targetAmount: n.target_amount as number,
      ...Object.fromEntries(noteKeys.map(([field, col]) => [col, (n[field] as string | null) ?? null])),
      isDemo: batch.isDemo,
      batchId: batch.id,
      updatedBy: userId,
    }))
    const saved = await tx
      .insert(s.targets)
      .values(values)
      .onConflictDoUpdate({
        target: [s.targets.organisationId, s.targets.periodType, s.targets.periodStart, s.targets.incomeType, s.targets.currency],
        set: {
          ...fromExcluded(s.targets, ["targetAmount", "batchId", "updatedBy"]),
          ...keepWhenExcludedEmpty(s.targets, noteKeys.map(([, col]) => col)),
          updatedAt: new Date(),
        },
      })
      .returning({
        id: s.targets.id,
        periodType: s.targets.periodType,
        periodStart: s.targets.periodStart,
        incomeType: s.targets.incomeType,
        currency: s.targets.currency,
      })
    const ids = new Map(saved.map((t) => [key(t), t.id]))
    write.forEach(({ r }, i) =>
      results.push({ id: r.id, result: r.status === "update" ? "updated" : "inserted", matchedRecordId: ids.get(key(values[i])) ?? null }),
    )
  }
  await saveResults(tx, results, stats)
}

/** Discards an upload that is waiting for confirmation: the batch and its preview rows go; the audit log keeps the cancel. */
// ───────────────────────────── undo a committed import
export const UNDO_WINDOW_DAYS = 30

/** Pure eligibility check, unit-tested. Returns an error message, or null when undo is allowed. */
export function undoEligibility(
  batch: { status: string; dataType: string; committedAt: Date | null },
  now: Date = new Date(),
): string | null {
  if (batch.status === "undone") return "This import has already been undone."
  if (batch.status !== "committed" || !batch.committedAt) return "Only a saved import can be undone."
  if (!isLeadType(batch.dataType as DataType))
    return "Undo is available for candidate, employer and HR service imports. Business Development, income and target imports cannot be undone here."
  if (now.getTime() - new Date(batch.committedAt).getTime() > UNDO_WINDOW_DAYS * 24 * 60 * 60 * 1000)
    return `Imports can be undone within ${UNDO_WINDOW_DAYS} days. This one is older, so clean it up manually.`
  return null
}

/** Pure kept/archived decision for one created lead, unit-tested. */
export function leadTouchedSinceImport(input: {
  batchId: string
  updatedBatchId: string | null
  updatedAt: Date
  committedAt: Date
  hasPayment: boolean
  hasStageEventAfter: boolean
  hasSubmission: boolean
}): boolean {
  if (input.hasPayment || input.hasStageEventAfter || input.hasSubmission) return true
  if (input.updatedBatchId && input.updatedBatchId !== input.batchId) return true
  // Manual edits bump updatedAt; import inserts land just before committedAt, so allow a grace window.
  return new Date(input.updatedAt).getTime() > new Date(input.committedAt).getTime() + 2 * 60 * 1000
}

async function undoPlan(tx: DbOrTx, batch: Batch) {
  const created = await tx
    .select({ id: s.leads.id, updatedBatchId: s.leads.updatedBatchId, updatedAt: s.leads.updatedAt })
    .from(s.leads)
    .where(
      and(
        eq(s.leads.organisationId, batch.organisationId),
        eq(s.leads.createdBatchId, batch.id),
        isNull(s.leads.archivedAt),
      ),
    )
  if (!created.length) return { archiveIds: [] as string[], kept: 0 }
  const ids = created.map((r) => r.id)
  const payments = await tx
    .select({ leadId: s.incomeEntries.relatedLeadId })
    .from(s.incomeEntries)
    .where(and(eq(s.incomeEntries.organisationId, batch.organisationId), inArray(s.incomeEntries.relatedLeadId, ids)))
  const stageEvents = await tx
    .select({ leadId: s.leadStageEvents.leadId })
    .from(s.leadStageEvents)
    .where(
      and(
        eq(s.leadStageEvents.organisationId, batch.organisationId),
        inArray(s.leadStageEvents.leadId, ids),
        or(isNull(s.leadStageEvents.batchId), ne(s.leadStageEvents.batchId, batch.id)),
        gt(s.leadStageEvents.createdAt, new Date(batch.committedAt!)),
      ),
    )
  const submissions = await tx
    .select({ candidateLeadId: s.candidateSubmissions.candidateLeadId, employerLeadId: s.candidateSubmissions.employerLeadId })
    .from(s.candidateSubmissions)
    .where(
      and(
        eq(s.candidateSubmissions.organisationId, batch.organisationId),
        or(inArray(s.candidateSubmissions.candidateLeadId, ids), inArray(s.candidateSubmissions.employerLeadId, ids)),
      ),
    )
  const paySet = new Set(payments.map((r) => r.leadId))
  const stageSet = new Set(stageEvents.map((r) => r.leadId))
  const subSet = new Set(submissions.flatMap((r) => [r.candidateLeadId, r.employerLeadId]))
  const archiveIds: string[] = []
  let kept = 0
  for (const lead of created) {
    const touched = leadTouchedSinceImport({
      batchId: batch.id,
      updatedBatchId: lead.updatedBatchId,
      updatedAt: lead.updatedAt,
      committedAt: batch.committedAt!,
      hasPayment: paySet.has(lead.id),
      hasStageEventAfter: stageSet.has(lead.id),
      hasSubmission: subSet.has(lead.id),
    })
    if (touched) kept++
    else archiveIds.push(lead.id)
  }
  return { archiveIds, kept }
}

async function loadUndoableBatch(tx: DbOrTx, batchId: string, orgId: string, lock: boolean) {
  const q = tx.select().from(s.importBatches).where(eq(s.importBatches.id, batchId))
  const [batch] = lock ? await q.for("update") : await q
  if (!batch || batch.organisationId !== orgId) throw new ImportError("This import was not found.")
  const problem = undoEligibility(batch, new Date())
  if (problem) throw new ImportError(problem)
  return batch
}

/** Counts for the confirmation dialog, without changing anything. */
export async function undoImportPreview(db: Db, o: { batchId: string; orgId: string }) {
  const batch = await loadUndoableBatch(db, o.batchId, o.orgId, false)
  const plan = await undoPlan(db, batch)
  return { filename: batch.originalFilename, dataType: batch.dataType, archived: plan.archiveIds.length, kept: plan.kept }
}

/**
 * Undo a saved lead import: archive only records this batch created and nobody has worked on since.
 * Records the batch updated, and created records touched since (edit, stage move, payment, submission),
 * are kept. Batch status becomes "undone" (text status, no migration). Admin-gated at the action layer.
 */
export async function undoImportBatch(db: Db, o: { batchId: string; orgId: string; userId: string; userEmail?: string | null }) {
  return db.transaction(async (tx) => {
    const batch = await loadUndoableBatch(tx, o.batchId, o.orgId, true)
    const plan = await undoPlan(tx, batch)
    if (plan.archiveIds.length)
      await tx
        .update(s.leads)
        .set({
          archivedAt: new Date(),
          archivedBy: o.userId,
          archiveReason: `${UNDO_REASON}${batch.originalFilename}`.slice(0, 255),
        })
        .where(and(eq(s.leads.organisationId, batch.organisationId), inArray(s.leads.id, plan.archiveIds)))
    await tx.update(s.importBatches).set({ status: "undone" }).where(eq(s.importBatches.id, batch.id))
    await audit(
      {
        organisationId: batch.organisationId,
        userId: o.userId,
        userEmail: o.userEmail,
        action: "import.undo",
        entity: "import_batch",
        entityId: batch.id,
        details: { dataType: batch.dataType, file: batch.originalFilename, archived: plan.archiveIds.length, kept: plan.kept },
      },
      tx,
    )
    return { archived: plan.archiveIds.length, kept: plan.kept }
  })
}

export async function cancelBatch(db: Db, batchId: string, userId: string) {
  const res = await db
    .delete(s.importBatches)
    .where(and(eq(s.importBatches.id, batchId), eq(s.importBatches.status, "staged")))
    .returning({ id: s.importBatches.id })
  if (!res.length) throw new ImportError("Only imports that are waiting for confirmation can be cancelled.")
  await audit({ userId, action: "import.cancel", entity: "import_batch", entityId: batchId }, db)
}
