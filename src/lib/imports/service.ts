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
 *  - New rows (no ID, or an ID not seen before) that look like an existing record or an earlier row of the file
 *    (same phone / email) are "possible duplicates" and are skipped unless the user explicitly includes them.
 *  - A batch can be committed once (status check inside the transaction) → idempotent.
 *  - Re-importing the same file finds every row "unchanged".
 */
import { and, asc, desc, eq, inArray, isNotNull, lt, lte, ne, sql } from "drizzle-orm"
import type { Db, DbOrTx, Tx } from "@/db"
import { requireCurrentOrgId } from "@/db/rls"
import * as s from "@/db/schema"
import { today as todayFn, type DateFormat, type ISODate, formatDate } from "@/lib/dates"
import { isLeadType, normaliseKey, type DataType, type LeadType, type Platform } from "@/lib/domain"
import { getConfig, getSettings } from "@/lib/settings"
import { audit } from "@/lib/audit"
import { FIELDS, isInstructionsSheet } from "./fields"
import { parseFile, type ParsedSheet } from "./parse"
import { hasErrors, validateRow, type Issue, type ValidationContext } from "./validate"
import { emailKey, phoneKey } from "@/lib/contact-keys"

export type RowStatus = "new" | "update" | "unchanged" | "duplicate_in_file" | "possible_duplicate" | "invalid"

export class ImportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ImportError"
  }
}

export type SheetSummary = { name: string; headers: string[]; rowCount: number; sample: Record<string, unknown>[]; truncated: boolean }

function plainSample(rows: ParsedSheet["rows"]) {
  return rows
    .slice(0, 5)
    .map((r) => Object.fromEntries(Object.entries(r.values).map(([k, v]) => [k, v instanceof Date ? v.toISOString().slice(0, 10) : v])))
}

export async function analyzeFile(filename: string, buf: Uint8Array, maxRows: number): Promise<SheetSummary[]> {
  const parsed = await parseFile(filename, buf, maxRows)
  return parsed.sheets.map((sh) => ({
    name: sh.name,
    headers: sh.headers,
    rowCount: sh.rows.length,
    sample: plainSample(sh.rows),
    truncated: sh.truncated,
  }))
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

/** Values of a normalised lead row in "comparable" form keyed by row field. Only mapped fields. */
function leadComparable(type: LeadType, n: Record<string, unknown>, mapped: Set<string>) {
  const out: Record<string, unknown> = {}
  const nameField = type === "candidate" ? "candidate_name" : "employer_name"
  for (const [field] of Object.entries(LEAD_COLUMNS)) {
    const src = field === "name" ? nameField : field
    if (mapped.has(src)) out[field] = n[field === "name" ? "name" : field] ?? null
  }
  if (mapped.has("source")) out.source = n.source_name ?? null
  if (mapped.has("current_stage")) out.stage = n.stage_label ?? null
  if (type !== "hr_service") for (const f of MILESTONE_FIELDS) if (mapped.has(f)) out[f] = n[f] ?? null
  if (type === "hr_service") for (const f of Object.keys(HR_COLUMNS)) if (mapped.has(f)) out[f] = n[f] ?? null
  return out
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
  const [cfg, settings] = await Promise.all([getConfig(db), getSettings(db)])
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

/** Validate + classify all rows (pure apart from reading existing records). Exported for tests. */
export async function classifyRows(
  db: DbOrTx,
  ctx: ValidationContext,
  columnMap: Record<string, string>,
  rows: ParsedSheet["rows"],
): Promise<StagedRow[]> {
  const mapped = new Set(
    Object.entries(columnMap)
      .filter(([, h]) => !!h)
      .map(([k]) => k),
  )
  const results: StagedRow[] = rows.map((r) => {
    const { normalized, issues } = validateRow(ctx, columnMap, r.values)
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
  const dt = ctx.dataType

  if (isLeadType(dt)) {
    const existing = await db.select().from(s.leads).where(eq(s.leads.leadType, dt))
    const hrRows = dt === "hr_service" && existing.length ? await db.select().from(s.hrServiceLeads) : []
    const hrMap = new Map(hrRows.map((h) => [h.leadId, h]))
    const byExt = new Map<string, ExistingLead>()
    const byPhone = new Map<string, ExistingLead>()
    const byEmail = new Map<string, ExistingLead>()
    for (const e of existing) {
      const x: ExistingLead = { ...e, hr: hrMap.get(e.id) ?? null }
      if (e.externalId) byExt.set(normaliseKey(e.externalId), x)
      const pk = phoneKey(e.phone),
        ek = emailKey(e.email)
      if (pk && !byPhone.has(pk)) byPhone.set(pk, x)
      if (ek && !byEmail.has(ek)) byEmail.set(ek, x)
    }
    const stageLabel = (id: number) => ctx.stages.find((st) => st.id === id)?.label ?? String(id)
    const sourceName = (id: number | null) => (id ? (ctx.sources.find((x) => x.id === id)?.name ?? null) : null)
    const seenExt = new Map<string, number>()
    const seenContact = new Map<string, number>()

    for (const r of results) {
      if (r.status === "invalid") continue
      const n = r.normalized
      const ext = r.externalId ? normaliseKey(r.externalId) : null
      const pKey = phoneKey(n.phone)
      const eKey = emailKey(n.email)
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
          r.changes = Object.keys(ch).length ? ch : null
          r.status = r.changes ? "update" : "unchanged"
          if (pKey) seenContact.set("p" + pKey, seenContact.get("p" + pKey) ?? r.rowNumber)
          if (eKey) seenContact.set("e" + eKey, seenContact.get("e" + eKey) ?? r.rowNumber)
          continue
        }
        // An ID we have not seen before is a new record – but it may still be a person we already have under another
        // (or no) ID: same contact check as rows without an ID (otherwise a silent duplicate is created).
      }
      // New row: look for a possible match by phone / email (database and earlier rows).
      const dbMatch = (pKey && byPhone.get(pKey)) || (eKey && byEmail.get(eKey)) || null
      const fileMatch = (pKey && seenContact.get("p" + pKey)) || (eKey && seenContact.get("e" + eKey)) || null
      if (dbMatch || fileMatch) {
        r.status = "possible_duplicate"
        r.matchedRecordId = dbMatch ? dbMatch.id : null
        r.issues.push({
          field: null,
          severity: "warning",
          code: "possible_duplicate",
          message: dbMatch
            ? `This may be the same as existing record "${dbMatch.name}"${dbMatch.externalId ? ` (ID ${dbMatch.externalId})` : ""}${dbMatch.archivedAt ? " (archived)" : ""} – same phone or email. Choose whether to import it.`
            : `This may be the same as row ${fileMatch} in this file (same phone or email). Choose whether to import it.`,
        })
      }
      if (pKey) seenContact.set("p" + pKey, seenContact.get("p" + pKey) ?? r.rowNumber)
      if (eKey) seenContact.set("e" + eKey, seenContact.get("e" + eKey) ?? r.rowNumber)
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
    for (const r of results) {
      if (r.status === "invalid" || !r.externalId) continue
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
        const ch = first ? {} : diff(entry, prev)
        const newPayment = !!pk && !payKeys.has(`${match.id}|${pk}`)
        if (newPayment) ch.payment = { from: null, to: `${n.paid_amount} on ${formatDate(String(n.paid_date))}` }
        r.changes = Object.keys(ch).length ? ch : null
        r.status = r.changes ? "update" : "unchanged"
      } else if (first) {
        r.status = "new"
        r.changes = { payment: { from: null, to: `${n.paid_amount} on ${formatDate(String(n.paid_date))}` } }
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
        for (const k of ["notes", "shortfall_reason", "improvement_suggestion"]) if (!columnMapHas(columnMap, k)) delete ch[k]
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

export async function stageImport(db: Db, p: StageParams) {
  const settings = await getSettings(db)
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

  const ctx = await buildContext(db, p.dataType, p.dateFormat, p.defaultCurrency, p.platformScope ?? null)
  const staged = await classifyRows(db, ctx, columnMap, sheet.rows)
  const counts = countStatuses(staged)
  const usedHeaders = new Set(Object.values(columnMap))
  const unmapped = sheet.headers.filter((h) => !usedHeaders.has(h))

  const [dupBatch] = await db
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

  const batchId = await db.transaction(async (tx) => {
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
            eq(s.importBatches.uploadedBy, p.userId),
            eq(s.importBatches.status, "staged"),
          ),
        )
      const [b] = await tx.insert(s.importBatches).values(batchValues).returning({ id: s.importBatches.id })
      id = b.id
    }
    for (let i = 0; i < staged.length; i += 500) {
      const chunk = staged.slice(i, i + 500)
      const inserted = await tx
        .insert(s.importRows)
        .values(
          chunk.map((r) => ({
            organisationId,
            batchId: id!,
            rowNumber: r.rowNumber,
            raw: r.raw,
            normalized: r.normalized,
            externalId: r.externalId,
            status: r.status,
            decision: r.status === "possible_duplicate" ? "exclude" : null,
            matchedRecordId: r.matchedRecordId,
            changes: r.changes,
          })),
        )
        .returning({ id: s.importRows.id, rowNumber: s.importRows.rowNumber })
      const issueValues = inserted.flatMap((row, j) =>
        chunk[j].issues.map((iss) => ({
          organisationId,
          batchId: id!,
          rowId: row.id,
          field: iss.field,
          severity: iss.severity,
          code: iss.code,
          message: iss.message,
          value: iss.value ?? null,
        })),
      )
      for (let k = 0; k < issueValues.length; k += 1000) await tx.insert(s.importRowIssues).values(issueValues.slice(k, k + 1000))
    }
    return id!
  })

  return { batchId, counts, unmapped, duplicateOfBatchId: dupBatch?.id ?? null }
}

// ───────────────────────────── commit
export type CommitOptions = {
  batchId: string
  userId: string
  userEmail?: string | null
  includeRowIds?: number[]
  applyUpdates?: boolean
  acknowledgeDuplicateFile?: boolean
}

export async function commitBatch(db: Db, o: CommitOptions) {
  const MAX_CHUNKS_PER_REQUEST = 5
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
    if (!isLeadType(dt) && dt !== "income" && dt !== "targets") throw new ImportError("This import type cannot be committed.")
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
        else if (dt === "income") await commitIncome(tx, current, rows, applyUpdates, stats)
        else await commitTargets(tx, current, rows, applyUpdates, o.userId, stats)
        return false
      })
      if (done) break
      if (++chunks >= MAX_CHUNKS_PER_REQUEST) {
        const remaining = await db
          .select({ id: s.importRows.id })
          .from(s.importRows)
          .where(and(eq(s.importRows.batchId, batch.id), sql`${s.importRows.result} is null`))
          .limit(1)
        if (remaining.length) {
          const completed = await db.select({ result: s.importRows.result }).from(s.importRows).where(eq(s.importRows.batchId, batch.id))
          return {
            inserted: completed.filter((x) => x.result === "inserted").length,
            updated: completed.filter((x) => x.result === "updated").length,
            unchanged: completed.filter((x) => x.result === "unchanged").length,
            skipped: completed.filter((x) => x.result === "skipped").length,
            rejected: completed.filter((x) => x.result === "rejected").length,
            complete: false,
          }
        }
      }
    }
    return await db.transaction(async (tx) => {
      const [current] = await tx.select().from(s.importBatches).where(eq(s.importBatches.id, batch.id)).for("update")
      if (!current || current.status !== "committing") throw new ImportError("This import is no longer in progress.")
      const rows = await tx.select({ result: s.importRows.result }).from(s.importRows).where(eq(s.importRows.batchId, batch.id))
      if (rows.some((r) => r.result === null))
        throw new ImportError("Some rows remain incomplete. The import was not marked successful; resume it from Import History.")
      const stats = {
        inserted: rows.filter((x) => x.result === "inserted").length,
        updated: rows.filter((x) => x.result === "updated").length,
        unchanged: rows.filter((x) => x.result === "unchanged").length,
        skipped: rows.filter((x) => x.result === "skipped").length,
        rejected: rows.filter((x) => x.result === "rejected").length,
      }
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
      .update(s.importBatches)
      .set({ errorMessage: e instanceof ImportError ? e.message.slice(0, 1000) : "Chunk failed; retry to resume." }) // never persist raw DB errors (may embed imported PII)
      .where(and(eq(s.importBatches.id, o.batchId), eq(s.importBatches.status, "committing")))
      .catch(() => {})
    throw e
  }
}

type Batch = typeof s.importBatches.$inferSelect
type Row = typeof s.importRows.$inferSelect
type Stats = { inserted: number; updated: number; unchanged: number; skipped: number; rejected: number }

function shouldWrite(r: Row, applyUpdates: boolean): "insert" | "update" | "touch" | "skip" | "reject" {
  if (r.status === "invalid" || r.status === "duplicate_in_file") return "reject"
  if (r.status === "possible_duplicate") return r.decision === "include" ? "insert" : "skip"
  if (r.status === "new") return "insert"
  if (r.status === "update") return applyUpdates ? "update" : "skip"
  return "touch" // unchanged: snapshot only
}

async function commitLeads(tx: Tx, batch: Batch, rows: Row[], type: LeadType, applyUpdates: boolean, stats: Stats) {
  const asOf = batch.reportingDate
  const mapped = new Set(Object.keys(batch.columnMap))
  const stages = await tx.select().from(s.stageDefinitions).where(eq(s.stageDefinitions.leadType, type))
  const dateStages = stages.filter((x) => x.dateField)
  // Most recent earlier committed import of this lead type (for "new since last import" detection).
  const [prevBatch] = await tx
    .select({ reportingDate: s.importBatches.reportingDate })
    .from(s.importBatches)
    .where(and(eq(s.importBatches.dataType, type), eq(s.importBatches.status, "committed"), lt(s.importBatches.reportingDate, asOf)))
    .orderBy(desc(s.importBatches.reportingDate))
    .limit(1)

  for (const r of rows) {
    const action = shouldWrite(r, applyUpdates)
    const n = r.normalized as Record<string, unknown>
    if (action === "reject") {
      stats.rejected++
      await tx.update(s.importRows).set({ result: "rejected" }).where(eq(s.importRows.id, r.id))
      continue
    }
    if (action === "skip") {
      stats.skipped++
      await tx.update(s.importRows).set({ result: "skipped" }).where(eq(s.importRows.id, r.id))
      continue
    }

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

    let leadId: string
    let existing: typeof s.leads.$inferSelect | undefined
    if (r.externalId) {
      ;[existing] = await tx
        .select()
        .from(s.leads)
        .where(and(eq(s.leads.leadType, type), eq(s.leads.externalId, r.externalId)))
        .limit(1)
    } else if (action !== "insert" && r.matchedRecordId) {
      ;[existing] = await tx.select().from(s.leads).where(eq(s.leads.id, r.matchedRecordId)).limit(1)
    }
    if (action === "insert" && existing) {
      throw new ImportError(
        `Record ID "${r.externalId}" was added by another import after this file was checked. Please check the file again before saving.`,
      )
    }

    if (action === "insert") {
      const [ins] = await tx
        .insert(s.leads)
        .values({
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
        .returning({ id: s.leads.id })
      leadId = ins.id
      stats.inserted++
    } else {
      if (!existing) throw new ImportError(`Row ${r.rowNumber}: the matching record no longer exists. Please check the file again.`)
      leadId = existing.id
      if (action === "update") {
        await tx
          .update(s.leads)
          .set({
            ...common,
            milestoneDates: { ...existing.milestoneDates, ...milestoneDates },
            extra: { ...existing.extra, ...((n.extra as Record<string, unknown>) ?? {}) },
            updatedBatchId: batch.id,
            updatedAt: new Date(),
            lastSeenOn: existing.lastSeenOn && existing.lastSeenOn > asOf ? existing.lastSeenOn : asOf,
          })
          .where(eq(s.leads.id, leadId))
        stats.updated++
      } else {
        await tx
          .update(s.leads)
          .set({ lastSeenOn: existing.lastSeenOn && existing.lastSeenOn > asOf ? existing.lastSeenOn : asOf })
          .where(eq(s.leads.id, leadId))
        stats.unchanged++
      }
    }

    if (type === "hr_service") {
      const hr: Partial<typeof s.hrServiceLeads.$inferInsert> = {}
      for (const [field, col] of Object.entries(HR_COLUMNS)) if (mapped.has(field)) (hr as Record<string, unknown>)[col] = n[field] ?? null
      if (action === "insert" || action === "update") {
        await tx
          .insert(s.hrServiceLeads)
          .values({ organisationId: batch.organisationId, leadId, ...hr })
          .onConflictDoUpdate({ target: s.hrServiceLeads.leadId, set: Object.keys(hr).length ? hr : { leadId } })
      }
    }

    // ── snapshot + stage history
    const [lead] = await tx.select().from(s.leads).where(eq(s.leads.id, leadId))
    const [prevSnap] = await tx
      .select()
      .from(s.leadSnapshots)
      .where(and(eq(s.leadSnapshots.leadId, leadId), lte(s.leadSnapshots.asOf, asOf), ne(s.leadSnapshots.batchId, batch.id)))
      .orderBy(desc(s.leadSnapshots.asOf), desc(s.leadSnapshots.id))
      .limit(1)
    await tx
      .insert(s.leadSnapshots)
      .values({
        organisationId: batch.organisationId,
        leadId,
        batchId: batch.id,
        asOf,
        stageId: lead.stageId,
        data: { stage: n.stage_label ?? null, nextFollowUp: lead.nextFollowUpDate, assignedTo: lead.assignedTo, platform: lead.platform },
      })
      .onConflictDoNothing()

    // Confirmed history: milestone date columns + "date current stage was reached".
    const confirmed: { stageId: number; date: string }[] = []
    for (const st of dateStages) {
      const d = n[st.dateField!] as string | null
      if (d && d <= asOf) confirmed.push({ stageId: st.id, date: d })
    }
    if (n.stage_date && (n.stage_date as string) <= asOf && n.stage_id)
      confirmed.push({ stageId: n.stage_id as number, date: n.stage_date as string })
    for (const c of confirmed) {
      await tx
        .insert(s.leadStageEvents)
        .values({
          organisationId: batch.organisationId,
          leadId,
          stageId: c.stageId,
          eventSource: "confirmed",
          eventDate: c.date,
          batchId: batch.id,
        })
        .onConflictDoNothing()
    }
    const currentConfirmed = confirmed.some((c) => c.stageId === lead.stageId)

    if (prevSnap) {
      // Observed change between two imports. Dated at this import; precision = the interval.
      if (prevSnap.stageId !== lead.stageId && prevSnap.asOf < asOf && !currentConfirmed) {
        await tx
          .insert(s.leadStageEvents)
          .values({
            organisationId: batch.organisationId,
            leadId,
            stageId: lead.stageId,
            eventSource: "observed",
            eventDate: asOf,
            observedFrom: prevSnap.asOf,
            batchId: batch.id,
          })
          .onConflictDoNothing()
      }
    } else {
      const [anyHistory] = await tx
        .select({ id: s.leadStageEvents.id })
        .from(s.leadStageEvents)
        .where(and(eq(s.leadStageEvents.leadId, leadId), ne(s.leadStageEvents.eventSource, "confirmed")))
        .limit(1)
      if (!anyHistory) {
        const isNewSinceLastImport = !!prevBatch && lead.enquiryDate > prevBatch.reportingDate
        if (isNewSinceLastImport && !currentConfirmed) {
          // Lead appeared after the previous import, so its current stage was reached in between.
          await tx
            .insert(s.leadStageEvents)
            .values({
              organisationId: batch.organisationId,
              leadId,
              stageId: lead.stageId,
              eventSource: "observed",
              eventDate: asOf,
              observedFrom: lead.enquiryDate,
              batchId: batch.id,
            })
            .onConflictDoNothing()
        } else if (!isNewSinceLastImport) {
          // First time we see this lead: baseline (date unknown, never counted as reached in a period).
          await tx
            .insert(s.leadStageEvents)
            .values({
              organisationId: batch.organisationId,
              leadId,
              stageId: lead.stageId,
              eventSource: "baseline",
              eventDate: asOf,
              batchId: batch.id,
            })
            .onConflictDoNothing()
        }
      }
    }
    await tx
      .update(s.importRows)
      .set({ result: action === "insert" ? "inserted" : action === "update" ? "updated" : "unchanged", matchedRecordId: leadId })
      .where(eq(s.importRows.id, r.id))
  }
}

async function commitIncome(tx: Tx, batch: Batch, rows: Row[], applyUpdates: boolean, stats: Stats) {
  const mapped = new Set(Object.keys(batch.columnMap))
  for (const r of rows) {
    const action = shouldWrite(r, applyUpdates)
    const n = r.normalized as Record<string, unknown>
    if (action === "reject" || action === "skip") {
      stats[action === "reject" ? "rejected" : "skipped"]++
      await tx
        .update(s.importRows)
        .set({ result: action === "reject" ? "rejected" : "skipped" })
        .where(eq(s.importRows.id, r.id))
      continue
    }
    const relatedExt = (n.related_record_external_id as string | null) ?? null
    let relatedLeadId: string | null = null
    if (relatedExt) {
      const [l] = await tx
        .select({ id: s.leads.id })
        .from(s.leads)
        .where(eq(s.leads.externalId, relatedExt))
        .orderBy(sql`case when ${s.leads.leadType} = ${n.income_type as string} then 0 else 1 end`)
        .limit(1)
      relatedLeadId = l?.id ?? null
    }
    const values = {
      incomeDate: n.income_date as string,
      incomeType: n.income_type as string,
      status: n.status as string,
      amount: n.amount as number,
      currency: n.currency as string,
      invoiceDate: (n.invoice_date as string | null) ?? null,
      relatedExternalId: relatedExt,
      relatedLeadId,
      ...(mapped.has("notes") ? { notes: (n.notes as string | null) ?? null } : {}),
      ...(mapped.has("consultant_email") ? { consultantId: (n.consultant_id as string | null) ?? null } : {}),
    }
    let [entry] = await tx.select().from(s.incomeEntries).where(eq(s.incomeEntries.externalId, r.externalId!)).limit(1)
    let result: string
    if (!entry) {
      ;[entry] = await tx
        .insert(s.incomeEntries)
        .values({
          organisationId: batch.organisationId,
          ...values,
          externalId: r.externalId!,
          extra: (n.extra as Record<string, unknown>) ?? {},
          isDemo: batch.isDemo,
          createdBatchId: batch.id,
          updatedBatchId: batch.id,
        })
        .returning()
      stats.inserted++
      result = "inserted"
    } else if (action === "update" || action === "insert") {
      if (entry.currency !== values.currency)
        throw new ImportError(`Row ${r.rowNumber}: currency differs from the existing record ${entry.externalId}.`)
      await tx
        .update(s.incomeEntries)
        .set({ ...values, updatedBatchId: batch.id, updatedAt: new Date() })
        .where(eq(s.incomeEntries.id, entry.id))
      stats.updated++
      result = "updated"
    } else {
      stats.unchanged++
      result = "unchanged"
    }
    const pk = paymentKey(n)
    if (pk && action !== "touch") {
      await tx
        .insert(s.incomePayments)
        .values({
          organisationId: batch.organisationId,
          incomeEntryId: entry.id,
          paymentDate: n.paid_date as string,
          amount: n.paid_amount as number,
          currency: entry.currency,
          reference: (n.payment_reference as string | null) ?? null,
          dedupeKey: pk,
          batchId: batch.id,
        })
        .onConflictDoNothing()
    }
    await tx.update(s.importRows).set({ result, matchedRecordId: entry.id }).where(eq(s.importRows.id, r.id))
  }
}

async function commitTargets(tx: Tx, batch: Batch, rows: Row[], applyUpdates: boolean, userId: string, stats: Stats) {
  const mapped = new Set(Object.keys(batch.columnMap))
  for (const r of rows) {
    const action = shouldWrite(r, applyUpdates)
    const n = r.normalized as Record<string, unknown>
    if (action === "reject" || action === "skip") {
      stats[action === "reject" ? "rejected" : "skipped"]++
      await tx
        .update(s.importRows)
        .set({ result: action === "reject" ? "rejected" : "skipped" })
        .where(eq(s.importRows.id, r.id))
      continue
    }
    if (action === "touch") {
      stats.unchanged++
      await tx.update(s.importRows).set({ result: "unchanged" }).where(eq(s.importRows.id, r.id))
      continue
    }
    const key = {
      periodType: n.period_type as string,
      periodStart: n.period_start as string,
      incomeType: n.income_type as string,
      currency: n.currency as string,
    }
    const notes = {
      ...(mapped.has("notes") ? { notes: (n.notes as string | null) ?? null } : {}),
      ...(mapped.has("shortfall_reason") ? { shortfallReason: (n.shortfall_reason as string | null) ?? null } : {}),
      ...(mapped.has("improvement_suggestion") ? { improvementSuggestion: (n.improvement_suggestion as string | null) ?? null } : {}),
    }
    const [row] = await tx
      .insert(s.targets)
      .values({
        organisationId: batch.organisationId,
        ...key,
        targetAmount: n.target_amount as number,
        ...notes,
        isDemo: batch.isDemo,
        batchId: batch.id,
        updatedBy: userId,
      })
      .onConflictDoUpdate({
        target: [s.targets.organisationId, s.targets.periodType, s.targets.periodStart, s.targets.incomeType, s.targets.currency],
        set: { targetAmount: n.target_amount as number, ...notes, batchId: batch.id, updatedBy: userId, updatedAt: new Date() },
      })
      .returning({ id: s.targets.id })
    if (r.status === "update") stats.updated++
    else stats.inserted++
    await tx
      .update(s.importRows)
      .set({ result: r.status === "update" ? "updated" : "inserted", matchedRecordId: row.id })
      .where(eq(s.importRows.id, r.id))
  }
}

/** Discards an upload that is waiting for confirmation: the batch and its preview rows go; the audit log keeps the cancel. */
export async function cancelBatch(db: Db, batchId: string, userId: string) {
  const res = await db
    .delete(s.importBatches)
    .where(and(eq(s.importBatches.id, batchId), eq(s.importBatches.status, "staged")))
    .returning({ id: s.importBatches.id })
  if (!res.length) throw new ImportError("Only imports that are waiting for confirmation can be cancelled.")
  await audit({ userId, action: "import.cancel", entity: "import_batch", entityId: batchId }, db)
}

/** Latest committed import per data type (data freshness). */
export async function lastImports(db: DbOrTx) {
  const rows = await db
    .select({
      dataType: s.importBatches.dataType,
      reportingDate: sql<string>`max(${s.importBatches.reportingDate})`,
      committedAt: sql<Date>`max(${s.importBatches.committedAt})`,
    })
    .from(s.importBatches)
    .where(and(eq(s.importBatches.status, "committed"), isNotNull(s.importBatches.committedAt)))
    .groupBy(s.importBatches.dataType)
  return rows
}
