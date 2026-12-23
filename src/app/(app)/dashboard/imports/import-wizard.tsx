"use client"

/**
 * Simple import flow: Upload -> (one question only if needed) -> Check -> Done.
 * The engine (analyze/validate/commit actions) is unchanged; this screen only
 * presents its counts in plain words. Duplicates are skipped by default, missing
 * details are filled by the engine, and nothing is saved until the one button.
 */
import { answerOf } from "@/lib/use-action"
import { useMemo, useRef, useState } from "react"
import Link from "next/link"
import { AlertTriangleIcon, CheckIcon, FileSpreadsheetIcon, SparklesIcon, UploadCloudIcon } from "lucide-react"
import { toast } from "sonner"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { BlockingOverlay } from "@/components/blocking-overlay"
import { Mascot } from "@/components/fun/mascot"
import { FIELDS, NAME_FIELD, TEMPLATE_SHEETS, isInstructionsSheet, suggestMapping } from "@/lib/imports/fields"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatDate, showValue } from "@/lib/dates"
import { formatInt } from "@/lib/format"
import { DATA_TYPES, isLeadType, type DataType } from "@/lib/domain"
import { SaveTimeoutError, withSaveTimeout } from "@/lib/save-timeout"
import {
  analyzeUpload,
  cancelImport,
  commitImport,
  getPreviewRows,
  requestUpload,
  resumeImport,
  saveColumnMapping,
  saveValueMappings,
  validateImport,
  type BatchReview,
  type PreviewRow,
} from "./actions"
import { UndoImportButton } from "./undo-import-button"

type Analysis = Extract<Awaited<ReturnType<typeof analyzeUpload>>, { ok: true }>["data"]
type StageOpt = { id: number; leadType: string; label: string }
type SourceOpt = { id: number; name: string }
type Screen = "upload" | "question-type" | "question-name" | "check" | "columns" | "done"
type UploadInfo = { key: string; token: string; expiresAt: number }

const STEP_TIMEOUT = "The server did not answer in time. Nothing was changed in the MIS. Please try again."
const inTime = <T,>(work: Promise<T>): Promise<T> =>
  withSaveTimeout(work, 60_000).catch((e) => {
    throw e instanceof SaveTimeoutError ? new Error(STEP_TIMEOUT) : e
  })

const NONE = "__none__"

/** Plain words per type: [one, many, view label, view href]. */
const WORDS: Record<DataType, [string, string, string, string]> = {
  candidate: ["candidate", "candidates", "View candidates", "/dashboard/candidates"],
  employer: ["employer enquiry", "employer enquiries", "View employers", "/dashboard/employers"],
  hr_service: ["HR service enquiry", "HR service enquiries", "View HR services", "/dashboard/hr-services"],
  income: ["payment", "payments", "View income", "/dashboard/income"],
  targets: ["target", "targets", "View income", "/dashboard/income"],
}
const TYPE_QUESTION: Record<DataType, string> = {
  candidate: "Candidates looking for jobs",
  employer: "Employers looking for staff",
  hr_service: "Other HR services",
  income: "Payments received",
  targets: "Targets",
}
/** Field that must be found before we can check the file, per type. */
function primaryField(type: DataType): string {
  if (isLeadType(type)) return NAME_FIELD[type]
  return type === "income" ? "amount" : "target_amount"
}

/**
 * Guess the type from headers. Returns a type only on clear evidence;
 * "ask" when weak/tied and the starting type has no name column either.
 */
function detectType(headers: string[], sheetName: string, initial: DataType): DataType | "ask" | null {
  const template = TEMPLATE_SHEETS.find((t) => t.sheet.toLowerCase() === sheetName.trim().toLowerCase())
  if (template) return template.type
  const scored = DATA_TYPES.map((t) => {
    const map = suggestMapping(t, headers)
    return { t, score: Object.keys(map).length, primary: !!map[primaryField(t)] }
  }).sort((a, b) => b.score - a.score)
  const [top, second] = scored
  const strong =
    top.primary &&
    top.score > (second?.score ?? 0) &&
    (top.t === "income" || top.t === "targets" ? top.score >= 3 : top.score >= 2)
  if (strong) return top.t
  const start = scored.find((s) => s.t === initial)
  if (start?.primary && start.score >= 2) return null // starting page wins
  return "ask"
}

export function ImportWizard({
  today,
  stages,
  sources,
  canMapValues,
  initialType,
  platformScope = null,
}: {
  today: string
  stages: StageOpt[]
  sources: SourceOpt[]
  canMapValues: boolean
  initialType: DataType
  platformScope?: "meta" | "google" | null
}) {
  const [screen, setScreen] = useState<Screen>("upload")
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dataType, setDataType] = useState<DataType>(initialType)
  const [fileName, setFileName] = useState<string | null>(null)
  const [upload, setUpload] = useState<UploadInfo | null>(null)
  const [analysis, setAnalysis] = useState<Analysis | null>(null)
  const [sheetName, setSheetName] = useState<string | null>(null)
  const [columnMap, setColumnMap] = useState<Record<string, string>>({})
  const [dateFormat, setDateFormat] = useState<"DMY" | "MDY" | "YMD">("DMY")
  const [defaultCurrency, setDefaultCurrency] = useState<string | null>(null)
  const [mappingName, setMappingName] = useState("")
  const [showAllFields, setShowAllFields] = useState(false)
  const [showAllPreview, setShowAllPreview] = useState(false)
  const [batchId, setBatchId] = useState<string | null>(null)
  const [review, setReview] = useState<BatchReview | null>(null)
  const [rows, setRows] = useState<PreviewRow[]>([])
  // Possible duplicates are added automatically (owner choice); this holds only the ones undone.
  const [excluded, setExcluded] = useState<Set<number>>(new Set())
  const [applyUpdates, setApplyUpdates] = useState(true)
  const [stageMap, setStageMap] = useState<Record<string, string>>({})
  const [sourceMap, setSourceMap] = useState<Record<string, string>>({})
  const [result, setResult] = useState<{ inserted: number; updated: number; unchanged: number; skipped: number; rejected: number } | null>(null)
  const touchedFields = useRef<Set<string>>(new Set())

  const sheet = useMemo(() => analysis?.sheets.find((s) => s.name === sheetName) ?? null, [analysis, sheetName])
  const fields = FIELDS[dataType]
  const [one, many, viewLabel, viewHref] = WORDS[dataType]
  const people = (n: number) => (n === 1 ? one : many)

  function reset() {
    setScreen("upload")
    setFileName(null)
    setUpload(null)
    setAnalysis(null)
    setSheetName(null)
    setColumnMap({})
    setBatchId(null)
    setReview(null)
    setRows([])
    setResult(null)
    setError(null)
    setExcluded(new Set())
    setApplyUpdates(true)
    setStageMap({})
    setSourceMap({})
    setShowAllPreview(false)
    setDataType(initialType)
  }

  async function analyze(type: DataType, up: UploadInfo, name: string): Promise<Analysis> {
    const an = await inTime(analyzeUpload({ key: up.key, token: up.token, expiresAt: up.expiresAt, filename: name, dataType: type }))
    if (!an.ok) throw new Error(an.error)
    return an.data
  }

  function pickSheet(a: Analysis, type: DataType) {
    const dataSheets = a.sheets.filter((s) => !isInstructionsSheet(s.name))
    const templateSheet = TEMPLATE_SHEETS.find((t) => t.type === type)?.sheet
    return (
      dataSheets.find((s) => s.name === templateSheet && s.rowCount > 0) ??
      dataSheets.find((s) => s.rowCount > 0) ??
      null
    )
  }

  /** Smart matching for still-unmatched columns; silent on any failure. */
  async function smartMatch(type: DataType, sh: Analysis["sheets"][number], base: Record<string, string>) {
    const used = new Set(Object.values(base))
    if (!sh.headers.some((h) => !used.has(h))) return base
    try {
      const res = await fetch("/api/imports/match-columns", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          dataType: type,
          headers: sh.headers,
          sampleRows: sh.sample.map((r) => sh.headers.map((h) => r[h] ?? null)),
          base,
        }),
      })
      const data = res.ok ? ((await res.json()) as { mapping?: Record<string, string> }) : null
      if (!data?.mapping) return base
      const next = { ...base }
      const taken = new Set(Object.values(next))
      for (const [field, header] of Object.entries(data.mapping)) {
        if (next[field] || touchedFields.current.has(field) || taken.has(header)) continue
        next[field] = header
        taken.add(header)
      }
      return next
    } catch {
      return base
    }
  }

  async function validateWith(opts: {
    type: DataType
    sheet: string | null
    map: Record<string, string>
    fmt: "DMY" | "MDY" | "YMD"
    currency: string | null
    up: UploadInfo | null
    name: string | null
    existingBatch?: string
  }) {
    setBusy("Checking who is already in MIS…")
    const res = await inTime(
      validateImport({
        key: opts.up?.key,
        token: opts.up?.token,
        expiresAt: opts.up?.expiresAt,
        filename: opts.name ?? undefined,
        batchId: opts.existingBatch,
        dataType: opts.type,
        sheetName: opts.sheet,
        columnMap: opts.map,
        dateFormat: opts.fmt,
        defaultCurrency: opts.currency,
        platformScope: isLeadType(opts.type) ? platformScope : null,
        reportingDate: today,
      }),
    )
    if (!res.ok) throw new Error(res.error)
    let allRows = res.data.rows
    // Big files: also load the groups the detail panels need (first page is all-status).
    if (res.data.batch.total > allRows.length) {
      for (const status of ["new", "possible_duplicate", "invalid", "update"]) {
        const extra = await getPreviewRows({ batchId: res.data.batchId, status, offset: 0 })
        if (extra.ok) {
          const seen = new Set(allRows.map((r) => r.id))
          allRows = [...allRows, ...extra.data.filter((r) => !seen.has(r.id))]
        }
      }
    }
    setBatchId(res.data.batchId)
    setReview(res.data)
    setRows(allRows)
    setExcluded(new Set())
    setApplyUpdates(true)
    setShowAllPreview(false)
    setScreen("check")
  }

  /** From an analysis + chosen type to Check (or the one name question). */
  async function prepare(a: Analysis, type: DataType, up: UploadInfo, name: string) {
    const sh = pickSheet(a, type)
    if (!sh) throw new Error("This file has headings but no details below them. Please choose another file.")
    setAnalysis(a)
    setDataType(type)
    setSheetName(sh.name)
    const saved = a.savedMappings.find((m) => m.id === sh.savedMappingId)
    const fmt = saved ? (saved.dateFormat as "DMY" | "MDY" | "YMD") : "DMY"
    const currency = saved ? saved.defaultCurrency : null
    setDateFormat(fmt)
    setDefaultCurrency(currency)
    setMappingName(saved ? saved.name : "")
    setShowAllFields(false)
    touchedFields.current = new Set()
    setBusy("Reading your file…")
    const map = await smartMatch(type, sh, saved ? saved.columnMap : sh.suggested)
    setColumnMap(map)
    if (isLeadType(type) && !map[primaryField(type)]) {
      setScreen("question-name")
      return
    }
    if (!map[primaryField(type)]) {
      setScreen("columns")
      return
    }
    await validateWith({ type, sheet: sh.name, map, fmt, currency, up, name })
  }

  async function onFile(f: File) {
    setError(null)
    setFileName(f.name)
    setBusy("Reading your file…")
    try {
      const req = await inTime(requestUpload({ filename: f.name, size: f.size, contentType: f.type }))
      if (!req.ok) throw new Error(req.error)
      const res = await inTime(fetch(req.data.upload.url, { method: req.data.upload.method, headers: req.data.upload.headers, body: f }))
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? "The upload failed. Please try again.")
      const up = { key: req.data.key, token: req.data.token, expiresAt: req.data.expiresAt }
      setUpload(up)
      let type = initialType
      let a = await analyze(type, up, f.name)
      const sh = pickSheet(a, type)
      if (!sh) throw new Error("This file has headings but no details below them. Please choose another file.")
      if (!platformScope) {
        const detected = detectType(sh.headers, sh.name, initialType)
        if (detected === "ask") {
          setAnalysis(a)
          setSheetName(sh.name)
          setScreen("question-type")
          return
        }
        if (detected && detected !== type) {
          type = detected
          a = await analyze(type, up, f.name)
        }
      }
      await prepare(a, type, up, f.name)
    } catch (e) {
      setError(e instanceof Error ? e.message : "We couldn't open this file. Please choose another.")
      setScreen("upload")
      setFileName(null)
    } finally {
      setBusy(null)
    }
  }

  async function chooseType(type: DataType) {
    if (!upload || !fileName) return reset()
    setError(null)
    setBusy("Reading your file…")
    try {
      // Changing type after a check: discard the staged check first.
      if (batchId) void cancelImport(batchId).catch(() => {})
      setBatchId(null)
      setReview(null)
      const a = await analyze(type, upload, fileName)
      await prepare(a, type, upload, fileName)
    } catch (e) {
      setError(e instanceof Error ? e.message : "We couldn't open this file. Please choose another.")
      setScreen("upload")
    } finally {
      setBusy(null)
    }
  }

  async function chooseNameColumn(header: string) {
    if (!upload || !fileName || !sheet) return
    const map = { ...columnMap }
    for (const [k, v] of Object.entries(map)) if (v === header) delete map[k]
    map[primaryField(dataType)] = header
    setColumnMap(map)
    setError(null)
    try {
      await validateWith({ type: dataType, sheet: sheet.name, map, fmt: dateFormat, currency: defaultCurrency, up: upload, name: fileName })
    } catch (e) {
      setError(e instanceof Error ? e.message : "The file could not be checked.")
    } finally {
      setBusy(null)
    }
  }

  async function updateList() {
    if (!sheet) return
    setError(null)
    try {
      await validateWith({
        type: dataType,
        sheet: sheet.name,
        map: columnMap,
        fmt: dateFormat,
        currency: defaultCurrency,
        up: upload,
        name: fileName,
        existingBatch: batchId ?? undefined,
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : "The file could not be checked.")
    } finally {
      setBusy(null)
    }
  }

  async function onSaveValueMappings() {
    if (!batchId) return
    setBusy("Checking again…")
    const res = await answerOf(
      () =>
        saveValueMappings({
          dataType,
          stages: Object.entries(stageMap).filter(([, v]) => v).map(([value, id]) => ({ value, stageId: Number(id) })),
          sources: Object.entries(sourceMap).filter(([, v]) => v).map(([value, id]) => ({ value, sourceId: Number(id) })),
        }),
      60_000,
    )
    if (!res.ok) {
      setBusy(null)
      return setError(res.error)
    }
    setStageMap({})
    setSourceMap({})
    try {
      await validateWith({
        type: dataType,
        sheet: sheetName,
        map: columnMap,
        fmt: dateFormat,
        currency: defaultCurrency,
        up: upload,
        name: fileName,
        existingBatch: batchId,
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : "The file could not be checked.")
    } finally {
      setBusy(null)
    }
  }

  async function onCommit() {
    if (!batchId || busy) return
    setBusy("Adding…")
    setError(null)
    let res: Awaited<ReturnType<typeof commitImport>>
    try {
      res = await commitImport({ batchId, includeRowIds: [], includeAllDuplicates: true, excludeRowIds: [...excluded], applyUpdates, acknowledgeDuplicateFile: true })
      while (res.ok && !res.data.complete) {
        setBusy("Adding a large file… please keep this page open.")
        res = await resumeImport(batchId)
      }
    } catch {
      setBusy(null)
      return setError("We couldn't add these. Nothing was saved. Please try again.")
    }
    setBusy(null)
    if (!res.ok) return setError(res.error)
    setResult(res.data)
    setScreen("done")
  }

  function onCancel() {
    const id = batchId
    reset()
    toast("Upload cancelled.", { id: "import-cancel", description: "Nothing was added." })
    if (id) void cancelImport(id).catch(() => {})
  }

  const b = review?.batch
  const addCount = b ? b.new + b.review - excluded.size : 0
  const updateCount = b && applyUpdates ? b.update : 0
  const skippedCount = b ? b.unchanged + b.duplicate + excluded.size : 0
  const nothingToSave = !!b && addCount === 0 && updateCount === 0
  const primaryLabel = nothingToSave
    ? "Done"
    : addCount > 0 && updateCount > 0
      ? `Add ${formatInt(addCount)} and update ${formatInt(updateCount)}`
      : addCount > 0
        ? `Add ${formatInt(addCount)} ${people(addCount)}`
        : `Update ${formatInt(updateCount)} ${people(updateCount)}`

  const newRows = rows.filter((r) => r.status === "new" || (r.status === "possible_duplicate" && !excluded.has(r.id)))
  const previewRows = showAllPreview ? newRows : newRows.slice(0, 3)
  const duplicateRows = rows
    .filter((r) => r.status === "possible_duplicate" || r.status === "duplicate_in_file")
    .sort((x, y) => Number(isDifferentName(y)) - Number(isDifferentName(x)))
  const invalidRows = rows.filter((r) => r.status === "invalid")
  const updateRows = rows.filter((r) => r.status === "update")
  const noteIssues = (review?.issueSummary ?? []).filter((i) => i.severity === "warning" && i.code !== "missing_id")
  const hasNotes = noteIssues.length > 0 || (b?.unmappedColumns?.length ?? 0) > 0

  function isDifferentName(r: PreviewRow) {
    const m = r.issues.map((i) => i.message).join(" ")
    const match = m.match(/existing record "([^"]+)"/)
    return !!match && !!r.name && match[1].trim().toLowerCase() !== r.name.trim().toLowerCase()
  }

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4">
      {error && (
        <Alert variant="destructive">
          <AlertTriangleIcon />
          <AlertTitle>Please check</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <BlockingOverlay open={!!busy} title={busy || ""} description="Please keep this page open." />

      {screen === "upload" && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="text-section-title">Upload Excel</CardTitle>
            <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary">
              <SparklesIcon className="size-3.5" aria-hidden /> AI Simplify
            </span>
          </div>
            <CardDescription>
              Choose your file. AI will sort out the columns for you — any Excel format works.
              {platformScope && ` This upload is for ${platformScope === "meta" ? "Meta" : "Google"} Ads leads only.`}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <label
              htmlFor="file"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                const f = e.dataTransfer.files?.[0]
                if (f && !busy) void onFile(f)
              }}
              className="flex min-h-44 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-input bg-card px-6 py-10 text-center text-body-sm text-muted-foreground transition-colors duration-150 hover:bg-accent/60"
            >
              <span className="mb-1 flex size-11 items-center justify-center rounded-full bg-secondary text-secondary-foreground">
                <UploadCloudIcon className="size-5" aria-hidden />
              </span>
              <span className="text-base font-semibold text-foreground">Choose file</span>
              <span className="text-xs">Excel or CSV. You can also drop the file here.</span>
            </label>
            <input
              id="file"
              type="file"
              className="sr-only"
              accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              disabled={!!busy}
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void onFile(f)
                e.target.value = ""
              }}
            />
            <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
              <Link href="/dashboard/imports/history" className="text-primary underline-offset-4 hover:underline">
                Past uploads
              </Link>
              <a href="/api/template" className="text-primary underline-offset-4 hover:underline">
                Need a blank sheet to start from?
              </a>
            </div>
          </CardContent>
        </Card>
      )}

      {screen === "question-type" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-section-title">What is in this file?</CardTitle>
            <CardDescription>{fileName}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2">
            {DATA_TYPES.map((t) => (
              <Button key={t} variant="outline" size="lg" className="min-h-12 justify-start" disabled={!!busy} onClick={() => void chooseType(t)}>
                {TYPE_QUESTION[t]}
              </Button>
            ))}
            <Button variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
          </CardContent>
        </Card>
      )}

      {screen === "question-name" && sheet && (
        <Card>
          <CardHeader>
            <CardTitle className="text-section-title">Which column has the name?</CardTitle>
            <CardDescription>{fileName}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2">
            {sheet.headers.map((h) => {
              const examples = sheet.sample.map((r) => r[h]).filter((v) => v !== null && v !== undefined && v !== "").slice(0, 2)
              return (
                <Button key={h} variant="outline" size="lg" className="min-h-12 justify-start whitespace-normal" disabled={!!busy} onClick={() => void chooseNameColumn(h)}>
                  <span className="text-left">
                    <span className="font-medium">{h}</span>
                    {examples.length > 0 && <span className="block text-xs font-normal text-muted-foreground">{examples.map((v) => showValue(v)).join(" · ")}</span>}
                  </span>
                </Button>
              )
            })}
            <p className="text-sm text-muted-foreground">None of these? Each row needs a name. Add a name column in Excel, then upload again.</p>
            <Button variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
          </CardContent>
        </Card>
      )}

      {screen === "columns" && analysis && sheet && (
        <Card>
          <CardHeader>
            <CardTitle className="flex min-w-0 items-center gap-2">
              <FileSpreadsheetIcon className="size-4 shrink-0" aria-hidden />
              <span className="truncate">Where should each column go?</span>
            </CardTitle>
            <CardDescription>Only the information in your file is shown. Change anything that is in the wrong place.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              {analysis.sheets.length > 1 && (
                <Field>
                  <FieldLabel>Worksheet</FieldLabel>
                  <Select
                    value={sheetName}
                    onValueChange={(v) => {
                      const sh = analysis.sheets.find((s) => s.name === v)
                      if (!sh) return
                      setSheetName(sh.name)
                      const saved = analysis.savedMappings.find((m) => m.id === sh.savedMappingId)
                      setColumnMap(saved ? saved.columnMap : sh.suggested)
                    }}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {analysis.sheets.map((s) => (
                        <SelectItem key={s.name} value={s.name}>
                          {s.name} ({s.rowCount})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}
              <Field>
                <FieldLabel>Date format in the file</FieldLabel>
                <Select value={dateFormat} onValueChange={(v) => setDateFormat(v as "DMY" | "MDY" | "YMD")}>
                  <SelectTrigger className="w-full">
                    <SelectValue>
                      {dateFormat === "MDY" ? "Month/Day/Year (11/18/2026)" : dateFormat === "YMD" ? "Year-Month-Day (2026-11-18)" : "Day/Month/Year (18/11/2026)"}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="DMY">Day/Month/Year (18/11/2026)</SelectItem>
                    <SelectItem value="MDY">Month/Day/Year (11/18/2026)</SelectItem>
                    <SelectItem value="YMD">Year-Month-Day (2026-11-18)</SelectItem>
                  </SelectContent>
                </Select>
                <FieldDescription>Real Excel dates are always read correctly.</FieldDescription>
              </Field>
              {(dataType === "income" || dataType === "targets") && (
                <Field>
                  <FieldLabel>Currency when the file has none</FieldLabel>
                  <Select value={defaultCurrency ?? NONE} onValueChange={(v) => setDefaultCurrency(v === NONE ? null : (v as string))}>
                    <SelectTrigger className="w-full">
                      <SelectValue>{defaultCurrency ?? "No default – required in the file"}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>No default – required in the file</SelectItem>
                      {analysis.currencies.map((c) => (
                        <SelectItem key={c} value={c}>
                          {c}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}
            </div>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>In MIS</TableHead>
                    <TableHead>Column in your file</TableHead>
                    <TableHead className="hidden md:table-cell">First value</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {fields
                    .filter((f) => showAllFields || columnMap[f.key] || f.required)
                    .map((f) => {
                      const header = columnMap[f.key]
                      const sample = header ? sheet.sample.find((r) => r[header] !== null && r[header] !== undefined)?.[header] : undefined
                      return (
                        <TableRow key={f.key}>
                          <TableCell className="align-top">
                            <div className="font-medium">
                              {f.label}
                              {f.required && <span className="text-destructive"> *</span>}
                            </div>
                          </TableCell>
                          <TableCell className="align-top">
                            <Select
                              value={header ?? NONE}
                              onValueChange={(v) => {
                                touchedFields.current.add(f.key)
                                setColumnMap((m) => {
                                  const next = { ...m }
                                  if (v === NONE) delete next[f.key]
                                  else next[f.key] = v as string
                                  return next
                                })
                              }}
                            >
                              <SelectTrigger className="w-full min-w-44" aria-label={`Column for ${f.label}`}>
                                <SelectValue>{header ?? "Keep as extra details"}</SelectValue>
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value={NONE}>Keep as extra details</SelectItem>
                                {sheet.headers.map((h) => (
                                  <SelectItem key={h} value={h}>
                                    {h}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </TableCell>
                          <TableCell className="hidden max-w-48 truncate align-top text-muted-foreground md:table-cell">
                            {sample === undefined ? "" : showValue(sample)}
                          </TableCell>
                        </TableRow>
                      )
                    })}
                </TableBody>
              </Table>
            </div>
            {fields.some((f) => !columnMap[f.key] && !f.required) && (
              <Button variant="ghost" size="sm" onClick={() => setShowAllFields((v) => !v)}>
                {showAllFields ? "Show only what's in my file" : "Show all fields"}
              </Button>
            )}
            <p className="text-caption text-muted-foreground">
              Columns not used above are kept with each person as extra details:{" "}
              {sheet.headers.filter((h) => !Object.values(columnMap).includes(h)).join(", ") || "none"}.
            </p>
            {canMapValues && (
              <div className="flex flex-wrap items-end gap-2">
                <Field className="max-w-xs">
                  <FieldLabel htmlFor="mapname">Remember these columns for next time (optional)</FieldLabel>
                  <Input id="mapname" placeholder="e.g. CRM weekly export" value={mappingName} onChange={(e) => setMappingName(e.target.value)} />
                </Field>
                <Button
                  variant="outline"
                  disabled={!mappingName.trim()}
                  onClick={async () => {
                    const res = await answerOf(() => saveColumnMapping({ dataType, name: mappingName, columnMap, dateFormat, defaultCurrency }))
                    if (res.ok) toast.success("Saved.", { description: "Future files with the same columns will match automatically." })
                    else toast.error(res.error)
                  }}
                >
                  Remember
                </Button>
              </div>
            )}
          </CardContent>
          <CardFooter className="justify-between gap-2">
            <Button variant="ghost" onClick={() => (review ? setScreen("check") : onCancel())}>
              Back
            </Button>
            <Button size="lg" className="min-h-12" disabled={!!busy || sheet.rowCount === 0} onClick={() => void updateList()}>
              {busy && <Spinner />}
              Update list
            </Button>
          </CardFooter>
        </Card>
      )}

      {screen === "check" && review && b && (
        <Card>
          <CardHeader>
            <CardTitle className="text-section-title">
              {nothingToSave ? `Everyone in this file is already in MIS` : `${formatInt(b.total)} ${people(b.total)} found`}
              {!platformScope && (
                <Button variant="ghost" size="sm" className="ml-2 align-middle" onClick={() => setScreen("question-type")}>
                  Change
                </Button>
              )}
            </CardTitle>
            <CardDescription>
              <span className="mb-1 flex items-center gap-1.5 font-medium text-primary">
                <SparklesIcon className="size-3.5" aria-hidden /> AI matched your columns for you
              </span>
              {fileName}
              {nothingToSave && analysis?.previousImport
                ? ` · You uploaded this file on ${formatDate(String(analysis.previousImport.committedAt))}. Nothing needs to be added.`
                : ""}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 pb-24 sm:pb-4">
            <ul className="space-y-1.5 text-base">
              {addCount > 0 && (
                <li className="flex items-center gap-2">
                  <CheckIcon className="size-4 text-success" aria-hidden /> {formatInt(addCount)} new
                </li>
              )}
              {b.update > 0 && (
                <li>
                  {formatInt(b.update)} will be updated{applyUpdates ? "" : " (switched off below)"}
                </li>
              )}
              {b.review - excluded.size > 0 && (
                <li className="text-muted-foreground">
                  {formatInt(b.review - excluded.size)} already in MIS — AI will add them again automatically
                </li>
              )}
              {skippedCount > 0 && <li className="text-muted-foreground">{formatInt(skippedCount)} already in MIS, skipped</li>}
              {(b.invalid > 0 || hasNotes) && (
                <li className="text-muted-foreground">
                  {b.invalid > 0 && hasNotes
                    ? `${formatInt(b.invalid)} left out · our recommendation filled in missing details`
                    : b.invalid > 0
                      ? `${formatInt(b.invalid)} ${b.invalid === 1 ? "row has" : "rows have"} no name and will be left out`
                      : "Our recommendation: we filled in the missing details for you"}
                </li>
              )}
              {addCount > 0 && b.update === 0 && skippedCount === 0 && b.invalid === 0 && !hasNotes && <li className="text-muted-foreground">All new</li>}
            </ul>

            {previewRows.length > 0 && (
              <div className="space-y-2">
                <p className="text-sm font-medium">First {Math.min(3, newRows.length)} {people(Math.min(3, newRows.length))}</p>
                {previewRows.map((r) => (
                  <div key={r.id} className="rounded-lg border p-3">
                    <div className="font-medium break-words">{r.name ?? "—"}</div>
                    <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 text-sm text-muted-foreground">
                      {r.phone && (
                        <>
                          <dt>Phone</dt>
                          <dd className="break-words">{r.phone}</dd>
                        </>
                      )}
                      {r.place && (
                        <>
                          <dt>Place</dt>
                          <dd className="break-words">{r.place}</dd>
                        </>
                      )}
                      {r.role && (
                        <>
                          <dt>Role</dt>
                          <dd className="break-words">{r.role}</dd>
                        </>
                      )}
                      {r.source && (
                        <>
                          <dt>Source</dt>
                          <dd className="break-words">{r.source}</dd>
                        </>
                      )}
                      {!r.phone && !r.place && !r.role && r.detail && (
                        <>
                          <dt>Details</dt>
                          <dd className="break-words">{r.detail}</dd>
                        </>
                      )}
                    </dl>
                  </div>
                ))}
                {newRows.length > 3 && (
                  <Button variant="ghost" size="sm" onClick={() => setShowAllPreview((v) => !v)}>
                    {showAllPreview ? "Show fewer" : `See all ${formatInt(newRows.length)}`}
                  </Button>
                )}
              </div>
            )}

            {duplicateRows.length > 0 && (
              <details className="rounded-lg border p-3">
                <summary className="min-h-11 cursor-pointer font-medium">Already in MIS — adding again ({formatInt(b.review)})</summary>
                <p className="mt-2 text-sm text-muted-foreground">✨ AI will add all of these automatically. Tap Undo on anyone you don&apos;t want added again.</p>
                <ul className="mt-2 space-y-2">
                  {duplicateRows.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span className="min-w-0 break-words">
                        <span className="font-medium">{r.name ?? "—"}</span>
                        {isDifferentName(r) && <span className="text-muted-foreground"> · Different name</span>}
                        <span className="block text-xs text-muted-foreground">{r.issues.find((i) => /same|already/i.test(i.message))?.message ?? "Same phone or email as someone in MIS"}</span>
                      </span>
                      {r.status === "possible_duplicate" && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="min-h-11"
                          onClick={() =>
                            setExcluded((s) => {
                              const n = new Set(s)
                              if (n.has(r.id)) n.delete(r.id)
                              else n.add(r.id)
                              return n
                            })
                          }
                        >
                          {excluded.has(r.id) ? "Skipped · Add" : "Will be added · Undo"}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </details>
            )}

            {updateRows.length > 0 && (
              <details className="rounded-lg border p-3">
                <summary className="min-h-11 cursor-pointer font-medium">Will be updated ({formatInt(b.update)})</summary>
                <div className="mt-2 flex items-center gap-2">
                  <Checkbox id="applyupd" checked={applyUpdates} onCheckedChange={(v) => setApplyUpdates(!!v)} />
                  <Label htmlFor="applyupd" className="font-normal">
                    Update these {formatInt(b.update)} {people(b.update)}
                  </Label>
                </div>
                <ul className="mt-2 space-y-2 text-sm">
                  {updateRows.map((r) => (
                    <li key={r.id}>
                      <span className="font-medium">{r.name ?? "—"}</span>
                      {r.changes &&
                        Object.entries(r.changes).map(([k, c]) => (
                          <span key={k} className="block text-muted-foreground">
                            {k.replace(/_/g, " ")}: {showValue(c.from ?? "empty")} → {showValue(c.to ?? "empty")}
                          </span>
                        ))}
                    </li>
                  ))}
                </ul>
              </details>
            )}

            {hasNotes && (
              <details className="rounded-lg border p-3">
                <summary className="min-h-11 cursor-pointer font-medium">✨ Our recommendation for missing details</summary>
                <ul className="mt-2 space-y-1.5 text-sm text-muted-foreground">
                  {noteIssues.map((i) => (
                    <li key={i.code + i.field + i.message}>
                      {i.message}
                      {i.n > 1 ? ` (${formatInt(i.n)})` : ""}
                    </li>
                  ))}
                  {(b.unmappedColumns?.length ?? 0) > 0 && (
                    <li>
                      {b.unmappedColumns.length} extra {b.unmappedColumns.length === 1 ? "column" : "columns"} will be kept with each person:{" "}
                      {b.unmappedColumns.join(", ")}
                    </li>
                  )}
                </ul>
                {(review.unknownStages.length > 0 || review.unknownSources.length > 0) && (
                  <div className="mt-3 space-y-3">
                    <p className="text-sm">
                      {canMapValues
                        ? "Some words in the file aren't recognised. Tell us what they mean, or just continue — defaults will be used."
                        : "Some words in the file aren't recognised. Defaults will be used; an admin can fix the words later."}
                    </p>
                    {review.unknownStages.map((u) => (
                      <div key={"st" + u.value} className="grid items-center gap-2 sm:grid-cols-2">
                        <span className="text-sm">
                          Stage &quot;{u.value}&quot; <span className="text-muted-foreground">({u.rows})</span>
                        </span>
                        <Select disabled={!canMapValues} value={stageMap[u.value] ?? ""} onValueChange={(v) => setStageMap((m) => ({ ...m, [u.value]: v as string }))}>
                          <SelectTrigger className="w-full">
                            <SelectValue placeholder="Choose our stage…" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              <SelectLabel>{WORDS[dataType][1]}</SelectLabel>
                              {stages
                                .filter((s) => s.leadType === dataType)
                                .map((s) => (
                                  <SelectItem key={s.id} value={String(s.id)}>
                                    {s.label}
                                  </SelectItem>
                                ))}
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </div>
                    ))}
                    {review.unknownSources.map((u) => (
                      <div key={"so" + u.value} className="grid items-center gap-2 sm:grid-cols-2">
                        <span className="text-sm">
                          Source &quot;{u.value}&quot; <span className="text-muted-foreground">({u.rows})</span>
                        </span>
                        <Select disabled={!canMapValues} value={sourceMap[u.value] ?? ""} onValueChange={(v) => setSourceMap((m) => ({ ...m, [u.value]: v as string }))}>
                          <SelectTrigger className="w-full">
                            <SelectValue placeholder="Choose our source…" />
                          </SelectTrigger>
                          <SelectContent>
                            {sources.map((s) => (
                              <SelectItem key={s.id} value={String(s.id)}>
                                {s.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    ))}
                    {canMapValues && (
                      <Button
                        variant="outline"
                        disabled={!!busy || (!Object.values(stageMap).some(Boolean) && !Object.values(sourceMap).some(Boolean))}
                        onClick={() => void onSaveValueMappings()}
                      >
                        Save these words and check again
                      </Button>
                    )}
                  </div>
                )}
              </details>
            )}

            {invalidRows.length > 0 && (
              <details className="rounded-lg border p-3">
                <summary className="min-h-11 cursor-pointer font-medium">Left out ({formatInt(b.invalid)})</summary>
                <p className="mt-2 text-sm text-muted-foreground">
                  These rows couldn&apos;t be added. Fix them in Excel and upload the file again — anyone already added will be skipped.
                </p>
                <ul className="mt-2 space-y-1.5 text-sm">
                  {invalidRows.map((r) => (
                    <li key={r.id}>
                      Excel row {r.rowNumber}
                      {r.name ? ` · ${r.name}` : ""}
                      {r.phone ? ` · ${r.phone}` : ""}
                      {r.place ? ` · ${r.place}` : ""}
                      <span className="block text-xs text-muted-foreground">
                        {r.issues.filter((i) => i.severity === "error").map((i) => i.message).join(" ")}
                      </span>
                    </li>
                  ))}
                </ul>
                <Button nativeButton={false} variant="outline" size="sm" className="mt-2" render={<a href={`/api/imports/${b.id}/rejected`} />}>
                  Download left-out rows (Excel)
                </Button>
              </details>
            )}

            <Button variant="ghost" size="sm" className="min-h-11" onClick={() => setScreen("columns")}>
              Something in the wrong place?
            </Button>
          </CardContent>
          <CardFooter className="sticky bottom-0 flex-col gap-2 border-t bg-card pb-[max(1rem,env(safe-area-inset-bottom))] sm:static sm:flex-row sm:justify-between">
            <Button variant="ghost" className="min-h-11" onClick={onCancel}>
              Cancel
            </Button>
            <Button
              size="lg"
              className="min-h-12 w-full sm:w-auto"
              disabled={!!busy}
              onClick={() => {
                if (!nothingToSave) return void onCommit()
                const id = batchId
                reset()
                if (id) void cancelImport(id).catch(() => {})
              }}
            >
              {busy && <Spinner />}
              {busy ? "Adding…" : primaryLabel}
            </Button>
          </CardFooter>
        </Card>
      )}

      {screen === "done" && result && (
        <Card>
          <CardHeader className="items-center text-center">
            <Mascot name="laughing-cat" size={120} className="mx-auto mb-1" />
            <CardTitle className="text-section-title">
              ✓ {formatInt(result.inserted)} {people(result.inserted)} added
            </CardTitle>
            <CardDescription>
              {result.updated > 0 && `${formatInt(result.updated)} updated. `}
              {result.skipped + result.rejected > 0 && `${formatInt(result.skipped + result.rejected)} already in MIS were skipped.`}
            </CardDescription>
          </CardHeader>
          <CardFooter className="flex-wrap justify-center gap-2">
            <Button nativeButton={false} size="lg" className="min-h-12" render={<Link href={viewHref} />}>
              {viewLabel}
            </Button>
            <Button variant="ghost" className="min-h-11" onClick={reset}>
              Upload another file
            </Button>
            {batchId && isLeadType(dataType) && <UndoImportButton batchId={batchId} variant="ghost" onUndone={reset} />}
          </CardFooter>
        </Card>
      )}
    </div>
  )
}
