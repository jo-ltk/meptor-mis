"use server"

import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { z } from "zod"
import { getDb } from "@/db"
import * as s from "@/db/schema"
import { runAction, runLongAction } from "@/lib/api"
import { audit } from "@/lib/audit"
import { isISODate } from "@/lib/dates"
import { DATA_TYPES, isLeadType, normaliseKey, type DataType } from "@/lib/domain"
import { importableTypes, requireImportable } from "@/lib/imports/access"
import { FIELDS } from "@/lib/imports/fields"
import { CANONICAL_MIME, FileRejectedError, checkDeclaredMime } from "@/lib/imports/parse"
import { analyzeFile, cancelBatch, commitBatch, ImportError, stageImport, undoImportBatch, undoImportPreview } from "@/lib/imports/service"
import { requirePermission } from "@/lib/session"
import { getSettings } from "@/lib/settings"
import { requireCurrentOrgId } from "@/db/rls"
import { getStorage, newStorageKey, sha256, UPLOADED_FILE_MS, uploadToken, verifyUploadToken } from "@/lib/storage"
import { enforceRateLimit } from "@/lib/rate-limit"

const dataType = z.enum(DATA_TYPES)
/** A Vercel function refuses request bodies above 4.5 MB, so larger files go straight to the private storage. */
const MAX_THROUGH_SERVER = 4 * 1024 * 1024

// ───────────────────────────── 1. upload
export async function requestUpload(input: { filename: string; size: number; contentType: string }) {
  return runLongAction(async (steps) => {
    const user = await requirePermission("imports:manage")
    const { organisationId, settings } = await steps.transaction(async (tx) => {
      const organisationId = requireCurrentOrgId()
      await enforceRateLimit(`upload:user:${user.id}:org:${organisationId}`, 30, 600)
      return { organisationId, settings: await getSettings(tx) }
    })
    const name = String(input.filename ?? "").slice(0, 255)
    const lower = name.toLowerCase()
    const ext = lower.endsWith(".xlsx") ? "xlsx" : lower.endsWith(".csv") ? "csv" : null
    if (!ext)
      throw new FileRejectedError(
        "Only Excel (.xlsx) and CSV (.csv) files can be uploaded. Old .xls and macro files (.xlsm) are not accepted.",
      )
    if (!(input.size > 0)) throw new FileRejectedError("The file is empty.")
    if (input.size > settings.maxUploadMb * 1024 * 1024)
      throw new FileRejectedError(`The file is larger than ${settings.maxUploadMb} MB. Please split it or remove unused columns.`)
    checkDeclaredMime(ext, input.contentType)
    const key = newStorageKey(organisationId, ext)
    const expiresAt = Date.now() + 300_000
    // Uploads pass through our server so the five-minute, user-bound token is enforced before storage is written.
    // A provider-signed upload URL can have a longer lifetime than the user-bound import token.
    const token = uploadToken(key, user.id, expiresAt)
    // Nothing is read from a directly uploaded file without this token either (readUpload).
    if (input.size > MAX_THROUGH_SERVER) {
      const url = await getStorage().createSignedUpload(key)
      if (url) return { key, expiresAt, token, upload: { url, method: "PUT" as const, headers: { "content-type": CANONICAL_MIME[ext] } as Record<string, string> } }
    }
    const q = new URLSearchParams({ key, exp: String(expiresAt) })
    const upload = {
      url: `/api/storage/upload?${q}`,
      method: "PUT" as const,
      headers: { "content-type": CANONICAL_MIME[ext], "x-upload-token": token } as Record<string, string>,
    }
    return { key, expiresAt, token, upload }
  })
}

async function readUpload(key: string, token: string, expiresAt: number, userId: string, maxUploadMb: number) {
  if (!verifyUploadToken(key, userId, expiresAt, token, Date.now(), UPLOADED_FILE_MS))
    throw new ImportError("This upload link has expired or is invalid. Please choose the file again.")
  const buf = await getStorage().read(key)
  if (buf.byteLength > maxUploadMb * 1024 * 1024) throw new FileRejectedError(`The file is larger than ${maxUploadMb} MB.`)
  return buf
}

// ───────────────────────────── 2. analyse
export async function analyzeUpload(input: { key: string; token: string; expiresAt: number; filename: string }) {
  return runLongAction(async (steps) => {
    const user = await requirePermission("imports:manage")
    const { types, settings } = await steps.transaction(async (tx) => ({ types: await importableTypes(user), settings: await getSettings(tx) }))
    const buf = await readUpload(input.key, input.token, input.expiresAt, user.id, settings.maxUploadMb)
    const sheets = await analyzeFile(input.filename, buf, settings.maxImportRows)
    const hash = sha256(buf)
    const { saved, previous } = await steps.transaction(async (tx) => {
      const saved = await tx
        .select()
        .from(s.importMappings)
        .where(inArray(s.importMappings.dataType, types))
        .orderBy(desc(s.importMappings.updatedAt))
      const [previous] = await tx
        .select({ id: s.importBatches.id, committedAt: s.importBatches.committedAt, filename: s.importBatches.originalFilename })
        .from(s.importBatches)
        .where(and(eq(s.importBatches.fileHash, hash), eq(s.importBatches.status, "committed")))
        .limit(1)
      return { saved, previous }
    })
    return {
      // A saved mapping applies when every column it uses exists in the sheet.
      sheets: sheets.map((sh) => ({
        ...sh,
        savedMappingIds: saved.filter((m) => Object.values(m.columnMap).every((h) => sh.headers.includes(h))).map((m) => m.id),
      })),
      savedMappings: saved.map((m) => ({
        id: m.id,
        dataType: m.dataType as DataType,
        name: m.name,
        columnMap: m.columnMap,
        dateFormat: m.dateFormat,
        defaultCurrency: m.defaultCurrency,
      })),
      currencies: settings.currencies,
      previousImport: previous ?? null,
    }
  })
}

// ───────────────────────────── 3. validate + stage
const validateSchema = z.object({
  key: z.string().optional(),
  token: z.string().optional(),
  expiresAt: z.number().int().optional(),
  filename: z.string().optional(),
  batchId: z.uuid().optional(),
  dataType,
  sheetName: z.string().nullable(),
  columnMap: z.record(z.string(), z.string()),
  dateFormat: z.enum(["DMY", "MDY", "YMD"]),
  defaultCurrency: z.string().nullable(),
  platformScope: z.enum(["meta", "google"]).nullable().optional(),
  reportingDate: z.string().refine(isISODate, "Choose the date of the export."),
})

export async function validateImport(input: z.infer<typeof validateSchema>) {
  return runLongAction(async (steps) => {
    const user = await requirePermission("imports:manage")
    const p = validateSchema.parse(input)
    const { earlier, maxUploadMb } = await steps.transaction(async (tx) => {
      await requireImportable(user, p.dataType)
      const [earlier] = p.batchId ? await tx.select().from(s.importBatches).where(eq(s.importBatches.id, p.batchId)) : []
      return { earlier, maxUploadMb: (await getSettings(tx)).maxUploadMb }
    })
    let key: string
    let filename: string
    let buf: Uint8Array
    if (p.batchId) {
      if (!earlier || earlier.status !== "staged") throw new ImportError("This import can no longer be changed.")
      key = earlier.storageKey
      filename = earlier.originalFilename
      buf = await getStorage().read(key)
    } else {
      if (!p.key || !p.token || !p.expiresAt || !p.filename) throw new ImportError("Please choose a file first.")
      key = p.key
      filename = p.filename
      buf = await readUpload(p.key, p.token, p.expiresAt, user.id, maxUploadMb)
    }
    const res = await stageImport(steps, {
      dataType: p.dataType,
      filename,
      storageKey: key,
      buffer: buf,
      fileHash: sha256(buf),
      sheetName: p.sheetName,
      columnMap: p.columnMap,
      dateFormat: p.dateFormat,
      defaultCurrency: p.defaultCurrency,
      platformScope: p.platformScope ?? null,
      reportingDate: p.reportingDate,
      userId: user.id,
      batchId: p.batchId,
    })
    return steps.transaction(async (tx) => {
      if (!p.batchId)
        await audit(
          {
            userId: user.id,
            userEmail: user.email,
            action: "import.upload",
            entity: "import_batch",
            entityId: res.batchId,
            details: { dataType: p.dataType, filename, ...res.counts },
          },
          tx,
        )
      const review = await batchReview(res.batchId)
      // The rows the review opens with, in the same answer: one request less before anything is on screen.
      return { batchId: res.batchId, ...review, rows: await previewRows(res.batchId, null, 0) }
    })
  })
}

export async function getBatchReview(batchId: string) {
  return runAction(async () => {
    await requirePermission("reports:view")
    return batchReview(z.uuid().parse(batchId))
  })
}

/** Summary + unknown values + issue summary for the review step (internal – callers check permissions). */
async function batchReview(batchId: string) {
  const db = getDb()
  const [batch] = await db.select().from(s.importBatches).where(eq(s.importBatches.id, batchId))
  if (!batch) throw new ImportError("This import was not found.")
  const unknown = await db
    .select({ code: s.importRowIssues.code, value: s.importRowIssues.value, n: count() })
    .from(s.importRowIssues)
    .where(and(eq(s.importRowIssues.batchId, batchId), inArray(s.importRowIssues.code, ["unknown_stage", "unknown_source"])))
    .groupBy(s.importRowIssues.code, s.importRowIssues.value)
    .orderBy(desc(count()))
  const issueSummary = await db
    .select({
      severity: s.importRowIssues.severity,
      message: sql<string>`min(${s.importRowIssues.message})`,
      code: s.importRowIssues.code,
      field: s.importRowIssues.field,
      n: count(),
    })
    .from(s.importRowIssues)
    .where(eq(s.importRowIssues.batchId, batchId))
    .groupBy(s.importRowIssues.severity, s.importRowIssues.code, s.importRowIssues.field)
    .orderBy(desc(count()))
  return {
    batch: {
      id: batch.id,
      dataType: batch.dataType,
      status: batch.status,
      filename: batch.originalFilename,
      sheetName: batch.sheetName,
      reportingDate: batch.reportingDate,
      total: batch.totalRows,
      new: batch.newRows,
      update: batch.updatedRows,
      unchanged: batch.unchangedRows,
      duplicate: batch.duplicateRows,
      review: batch.reviewRows,
      invalid: batch.rejectedRows,
      warnings: batch.warningRows,
      unmappedColumns: batch.unmappedColumns,
      duplicateOfBatchId: batch.duplicateOfBatchId,
    },
    /** Rows that are already in the MIS (or earlier in this file) and stay out unless picked. */
    alreadyHere: issueSummary.filter((i) => i.code === "already_here").reduce((sum, i) => sum + i.n, 0),
    unknownStages: unknown.filter((u) => u.code === "unknown_stage").map((u) => ({ value: u.value ?? "", rows: u.n })),
    unknownSources: unknown.filter((u) => u.code === "unknown_source").map((u) => ({ value: u.value ?? "", rows: u.n })),
    issueSummary,
  }
}
export type BatchReview = Awaited<ReturnType<typeof batchReview>>

export async function getPreviewRows(input: { batchId: string; status: string | null; offset?: number }) {
  return runAction(async () => {
    await requirePermission("reports:view")
    return previewRows(z.uuid().parse(input.batchId), input.status, input.offset ?? 0)
  })
}
export type PreviewRow = Awaited<ReturnType<typeof previewRows>>[number]

/** One page of the review table (internal – callers check permissions). */
async function previewRows(batchId: string, status: string | null, offset: number) {
    const db = getDb()
    const where = status
      ? and(eq(s.importRows.batchId, batchId), eq(s.importRows.status, status))
      : eq(s.importRows.batchId, batchId)
    const rows = await db
      .select({
        id: s.importRows.id,
        rowNumber: s.importRows.rowNumber,
        status: s.importRows.status,
        decision: s.importRows.decision,
        result: s.importRows.result,
        externalId: s.importRows.externalId,
        normalized: s.importRows.normalized,
        changes: s.importRows.changes,
      })
      .from(s.importRows)
      .where(where)
      .orderBy(asc(s.importRows.rowNumber))
      .limit(200)
      .offset(offset)
    const issues = rows.length
      ? await db
          .select({ rowId: s.importRowIssues.rowId, code: s.importRowIssues.code, severity: s.importRowIssues.severity, message: s.importRowIssues.message })
          .from(s.importRowIssues)
          .where(
            inArray(
              s.importRowIssues.rowId,
              rows.map((r) => r.id),
            ),
          )
      : []
    const issuesOf = Map.groupBy(issues, (i) => i.rowId)
    return rows.map((r) => {
      const n = r.normalized as Record<string, unknown>
      return {
        id: r.id,
        rowNumber: r.rowNumber,
        status: r.status,
        decision: r.decision,
        result: r.result,
        externalId: r.externalId,
        name: (n.name ?? n.employer_name ?? n.company_name ?? n.candidate_name ?? n.income_type ?? null) as string | null,
        date: (n.enquiry_date ?? n.income_date ?? n.period_start ?? null) as string | null,
        stage: (n.stage_label ?? n.status ?? null) as string | null,
        phone: (n.phone ?? null) as string | null,
        place: (n.location ?? n.address ?? null) as string | null,
        role: (n.job_role ?? n.service_type ?? n.description ?? n.service_name ?? null) as string | null,
        alreadyHere: (issuesOf.get(r.id) ?? []).some((i) => i.code === "already_here"),
        source: (n.source_name ?? null) as string | null,
        detail: (n.source_name ??
          (n.amount !== undefined
            ? `${n.amount ?? ""} ${n.currency ?? ""}`
            : n.target_amount !== undefined
              ? `${n.target_amount ?? ""} ${n.currency ?? ""}`
              : null)) as string | null,
        changes: r.changes,
        issues: (issuesOf.get(r.id) ?? []).map((i) => ({ code: i.code, severity: i.severity, message: i.message })),
      }
    })
}

// ───────────────────────────── 4. value mapping (unknown stages / sources)
export async function saveValueMappings(input: {
  dataType: string
  stages: { value: string; stageId: number }[]
  sources: { value: string; sourceId: number }[]
}) {
  return runAction(async () => {
    const user = await requirePermission("mappings:manage")
    const dt = dataType.parse(input.dataType)
    const organisationId = requireCurrentOrgId()
    const db = getDb()
    await db.transaction(async (tx) => {
      for (const m of input.stages) {
        if (!isLeadType(dt)) break
        const [st] = await tx
          .select()
          .from(s.stageDefinitions)
          .where(and(eq(s.stageDefinitions.id, m.stageId), eq(s.stageDefinitions.leadType, dt)))
        if (!st) throw new ImportError("Please choose a valid stage.")
        await tx
          .insert(s.stageAliases)
          .values({ organisationId, leadType: dt, alias: normaliseKey(m.value), stageId: m.stageId })
          .onConflictDoUpdate({
            target: [s.stageAliases.organisationId, s.stageAliases.leadType, s.stageAliases.alias],
            set: { stageId: m.stageId },
          })
      }
      for (const m of input.sources) {
        const [src] = await tx.select().from(s.leadSources).where(eq(s.leadSources.id, m.sourceId))
        if (!src) throw new ImportError("Please choose a valid source.")
        await tx
          .insert(s.sourceAliases)
          .values({ organisationId, alias: normaliseKey(m.value), sourceId: m.sourceId })
          .onConflictDoUpdate({ target: [s.sourceAliases.organisationId, s.sourceAliases.alias], set: { sourceId: m.sourceId } })
      }
    })
    await audit({
      userId: user.id,
      userEmail: user.email,
      action: "mapping.values",
      entity: dt,
      details: { stages: input.stages, sources: input.sources },
    })
    return true
  }, { deadlineMs: null })
}

export async function saveColumnMapping(input: {
  dataType: string
  name: string
  columnMap: Record<string, string>
  dateFormat: string
  defaultCurrency: string | null
}) {
  return runAction(async () => {
    const user = await requirePermission("mappings:manage")
    const dt = dataType.parse(input.dataType)
    const name = input.name.trim().slice(0, 80)
    if (!name) throw new ImportError("Please give the mapping a name.")
    const keys = new Set(FIELDS[dt].map((f) => f.key))
    const columnMap = Object.fromEntries(Object.entries(input.columnMap).filter(([k, v]) => keys.has(k) && v))
    const organisationId = requireCurrentOrgId()
    await getDb()
      .insert(s.importMappings)
      .values({
        dataType: dt,
        name,
        columnMap,
        dateFormat: input.dateFormat,
        defaultCurrency: input.defaultCurrency,
        createdBy: user.id,
        organisationId,
      })
      .onConflictDoUpdate({
        target: [s.importMappings.organisationId, s.importMappings.dataType, s.importMappings.name],
        set: { columnMap, dateFormat: input.dateFormat, defaultCurrency: input.defaultCurrency, updatedAt: new Date() },
      })
    await audit({ userId: user.id, userEmail: user.email, action: "mapping.columns", entity: dt, details: { name } })
    return true
  }, { deadlineMs: null })
}

// ───────────────────────────── 5. commit / cancel
const rowIds = z.array(z.number().int()).max(100_000)
const commitSchema = z.object({
  batchId: z.uuid(),
  includeRowIds: rowIds,
  applyUpdates: z.boolean(),
  acknowledgeDuplicateFile: z.boolean(),
})

export async function commitImport(input: {
  batchId: string
  includeRowIds: number[]
  applyUpdates: boolean
  acknowledgeDuplicateFile: boolean
}) {
  return runLongAction(async (steps) => {
    const user = await requirePermission("imports:manage")
    input = commitSchema.parse(input)
    await steps.transaction(async (tx) => {
      const [batch] = await tx.select({ dataType: s.importBatches.dataType }).from(s.importBatches).where(eq(s.importBatches.id, input.batchId))
      if (batch) await requireImportable(user, batch.dataType)
    })
    const stats = await commitBatch(steps, { ...input, userId: user.id, userEmail: user.email })
    revalidatePath("/dashboard", "layout")
    return stats
  })
}

/** Resume a chunked commit after a timeout/interruption; completed rows are durably marked and skipped on retry. */
export async function resumeImport(batchId: string) {
  return runLongAction(async (steps) => {
    const user = await requirePermission("imports:manage")
    const id = z.uuid().parse(batchId)
    const batch = await steps.transaction(async (tx) => {
      const [found] = await tx.select().from(s.importBatches).where(eq(s.importBatches.id, id))
      if (!found || found.status !== "committing") throw new ImportError("This import has no interrupted commit to resume.")
      await requireImportable(user, found.dataType)
      return found
    })
    const stats = await commitBatch(steps, {
      batchId: id,
      userId: user.id,
      userEmail: user.email,
      applyUpdates: batch.applyUpdates,
      acknowledgeDuplicateFile: true,
    })
    revalidatePath("/dashboard/imports/history")
    revalidatePath(`/dashboard/imports/${id}`)
    revalidatePath("/dashboard")
    return stats
  })
}

export async function cancelImport(batchId: string) {
  return runAction(async () => {
    const user = await requirePermission("imports:manage")
    await cancelBatch(getDb(), batchId, user.id)
    revalidatePath("/dashboard/imports/history")
    return true
  })
}

/** Undo counts for the confirmation dialog. Admin only (records:archive). */
export async function previewUndoImport(batchId: string) {
  return runAction(async () => {
    await requirePermission("records:archive")
    const id = z.uuid().parse(batchId)
    return undoImportPreview(getDb(), { batchId: id, orgId: requireCurrentOrgId() })
  }, { deadlineMs: null })
}

/** Undo a saved import: archive records it created that nobody has worked on since. Admin only. */
export async function undoImport(batchId: string) {
  return runAction(async () => {
    const user = await requirePermission("records:archive")
    const id = z.uuid().parse(batchId)
    const result = await undoImportBatch(getDb(), {
      batchId: id,
      orgId: requireCurrentOrgId(),
      userId: user.id,
      userEmail: user.email,
    })
    revalidatePath("/dashboard", "layout")
    return result
  }, { deadlineMs: null })
}
