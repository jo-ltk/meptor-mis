"use client"

import { answerOf } from "@/lib/use-action"
import { DayInput } from "@/components/form/day-input"
import { useCallback, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { AlertTriangleIcon, DownloadIcon, FileSpreadsheetIcon, InfoIcon, UploadCloudIcon } from "lucide-react"
import { toast } from "sonner"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { confirmDialog } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import { ImportStepper } from "@/components/import-stepper"
import { ROW_STATUS_TONE, StatusBadge } from "@/components/status-badge"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { BlockingOverlay } from "@/components/blocking-overlay"
import { Mascot } from "@/components/fun/mascot"
import { isInstructionsSheet } from "@/lib/imports/fields"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { formatDate, showValue } from "@/lib/dates"
import { formatInt, showingLabel } from "@/lib/format"
import { DATA_TYPE_DESCRIPTION, DATA_TYPE_LABEL, DATA_TYPES, isLeadType, type DataType } from "@/lib/domain"
import { FIELDS } from "@/lib/imports/fields"
import { READ_TIMEOUT_MS } from "@/lib/request-timeout"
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

type Analysis = Extract<Awaited<ReturnType<typeof analyzeUpload>>, { ok: true }>["data"]
type StageOpt = { id: number; leadType: string; label: string }
type SourceOpt = { id: number; name: string }

/** Checking a large file takes a while, but the "please wait" screen must always end. Every step before saving can be repeated safely. */
const STEP_TIMEOUT = "The server did not answer in time. Nothing was changed in the MIS. Please try this step again."
const inTime = <T,>(work: Promise<T>): Promise<T> =>
  withSaveTimeout(work, 60_000).catch((e) => {
    throw e instanceof SaveTimeoutError ? new Error(STEP_TIMEOUT) : e
  })

const NONE = "__none__"
const STEPS = ["Choose file", "Match columns", "Review", "Done"]

const STATUS_LABEL: Record<string, string> = {
  new: "New",
  update: "Will update",
  unchanged: "Unchanged",
  possible_duplicate: "Needs decision",
  duplicate_in_file: "Duplicate in file",
  invalid: "Has errors",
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
  /** Opened from Meta Ads / Google Ads: only that platform's leads can be imported. */
  platformScope?: "meta" | "google" | null
}) {
  const [step, setStep] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // step 1
  const [dataType, setDataType] = useState<DataType>(initialType)
  const [reportingDate, setReportingDate] = useState(today)
  const [file, setFile] = useState<File | null>(null)
  const [upload, setUpload] = useState<{ key: string; token: string; expiresAt: number } | null>(null)
  const [analysis, setAnalysis] = useState<Analysis | null>(null)

  // step 2
  const [sheetName, setSheetName] = useState<string | null>(null)
  const [columnMap, setColumnMap] = useState<Record<string, string>>({})
  const [dateFormat, setDateFormat] = useState<"DMY" | "MDY" | "YMD">("DMY")
  const [defaultCurrency, setDefaultCurrency] = useState<string | null>(null)
  const [mappingName, setMappingName] = useState("")
  const [showAllFields, setShowAllFields] = useState(false)
  // Fields the user changed by hand: background smart matching must never touch them.
  const touchedFields = useRef<Set<string>>(new Set())

  // step 3
  const [batchId, setBatchId] = useState<string | null>(null)
  const [review, setReview] = useState<BatchReview | null>(null)
  const [tab, setTab] = useState<string>("all")
  const [rows, setRows] = useState<PreviewRow[]>([])
  const [previewOffset, setPreviewOffset] = useState(0)
  const [include, setInclude] = useState<Set<number>>(new Set())
  const [applyUpdates, setApplyUpdates] = useState(true)
  const [ackDuplicate, setAckDuplicate] = useState(false)
  const [stageMap, setStageMap] = useState<Record<string, string>>({})
  const [sourceMap, setSourceMap] = useState<Record<string, string>>({})

  // step 4
  const [result, setResult] = useState<{ inserted: number; updated: number; unchanged: number; skipped: number; rejected: number } | null>(
    null,
  )

  const sheet = useMemo(() => analysis?.sheets.find((s) => s.name === sheetName) ?? null, [analysis, sheetName])
  const fields = FIELDS[dataType]

  function reset() {
    setStep(0)
    setFile(null)
    setUpload(null)
    setAnalysis(null)
    setBatchId(null)
    setReview(null)
    setRows([])
    setResult(null)
    setError(null)
    setInclude(new Set())
    setAckDuplicate(false)
    setStageMap({})
    setSourceMap({})
  }

  function applySheet(a: Analysis, name: string) {
    setSheetName(name)
    const sh = a.sheets.find((s) => s.name === name)
    if (!sh) return
    const saved = a.savedMappings.find((m) => m.id === sh.savedMappingId)
    if (saved) {
      setColumnMap(saved.columnMap)
      setDateFormat(saved.dateFormat as "DMY" | "MDY" | "YMD")
      setDefaultCurrency(saved.defaultCurrency)
      setMappingName(saved.name)
    } else {
      setColumnMap(sh.suggested)
      setMappingName("")
    }
    setShowAllFields(false)
    touchedFields.current = new Set()
    // Background: fill still-unmatched columns automatically. The screen is usable
    // immediately; suggestions only land in fields the user has not touched.
    const base = saved ? saved.columnMap : sh.suggested
    const usedHeaders = new Set(Object.values(base))
    if (sh.headers.some((h) => !usedHeaders.has(h))) {
      void fetch("/api/imports/match-columns", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          dataType,
          headers: sh.headers,
          sampleRows: sh.sample.map((r) => sh.headers.map((h) => r[h] ?? null)),
          base,
        }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { mapping?: Record<string, string> } | null) => {
          if (!data?.mapping) return
          setColumnMap((current) => {
            const next = { ...current }
            const taken = new Set(Object.values(next))
            for (const [field, header] of Object.entries(data.mapping!)) {
              if (next[field] || touchedFields.current.has(field) || taken.has(header)) continue
              next[field] = header
              taken.add(header)
            }
            return next
          })
        })
        .catch(() => {})
    }
  }

  async function onFile(f: File) {
    setError(null)
    setFile(f)
    setBusy("Uploading the file securely…")
    try {
      const req = await inTime(requestUpload({ filename: f.name, size: f.size, contentType: f.type }))
      if (!req.ok) throw new Error(req.error)
      const res = await inTime(
        fetch(req.data.upload.url, { method: req.data.upload.method, headers: req.data.upload.headers, body: f }),
      )
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? "The upload failed. Please try again.")
      setUpload({ key: req.data.key, token: req.data.token, expiresAt: req.data.expiresAt })
      setBusy("Reading the worksheets…")
      const an = await inTime(
        analyzeUpload({
          key: req.data.key,
          token: req.data.token,
          expiresAt: req.data.expiresAt,
          filename: f.name,
          dataType,
        }),
      )
      if (!an.ok) throw new Error(an.error)
      setAnalysis(an.data)
      // The template's "Instructions" sheet is help text, never data: don't pick it.
      const dataSheets = an.data.sheets.filter((s) => !isInstructionsSheet(s.name))
      // Prefer a worksheet named like the data type (template workbooks have one sheet per type).
      const named = dataSheets.find(
        (s) => s.name.toLowerCase().includes(DATA_TYPE_LABEL[dataType].split(" ")[0].toLowerCase()) && s.rowCount > 0,
      )
      const best = named ?? dataSheets.find((s) => s.rowCount > 0)
      if (!best)
        throw new Error(
          `No data found in this file. Type or paste your ${DATA_TYPE_LABEL[dataType].toLowerCase()} into the matching worksheet (not "Instructions") and upload it again.`,
        )
      applySheet(an.data, best.name)
      setStep(1)
    } catch (e) {
      setError(e instanceof Error ? e.message : "The file could not be read.")
      setFile(null)
    } finally {
      setBusy(null)
    }
  }

  const loadRows = useCallback(async (id: string, status: string, offset = 0) => {
    try {
      const res = await withSaveTimeout(getPreviewRows({ batchId: id, status: status === "all" ? null : status, offset }), READ_TIMEOUT_MS)
      if (!res.ok) throw new Error(res.error)
      setRows(res.data)
      setError(null)
    } catch {
      setError("These rows could not be loaded. Choose the tab again to retry.")
    }
  }, [])

  async function runValidation(existingBatch?: string) {
    setError(null)
    setBusy("Checking every row…")
    try {
      const res = await inTime(validateImport({
        key: upload?.key,
        token: upload?.token,
        expiresAt: upload?.expiresAt,
        filename: file?.name,
        batchId: existingBatch,
        dataType,
        sheetName,
        columnMap,
        dateFormat,
        defaultCurrency,
        platformScope: isLeadType(dataType) ? platformScope : null,
        reportingDate,
      }))
      if (!res.ok) throw new Error(res.error)
      setBatchId(res.data.batchId)
      setReview(res.data)
      setInclude(new Set())
      setTab(res.data.firstTab)
      setRows(res.data.rows)
      setPreviewOffset(0)
      setStep(2)
    } catch (e) {
      setError(e instanceof Error ? e.message : "The data could not be checked.")
    } finally {
      setBusy(null)
    }
  }

  async function onSaveValueMappings() {
    if (!batchId) return
    setBusy("Saving the mappings and checking again…")
    const res = await answerOf(() => saveValueMappings({
      dataType,
      stages: Object.entries(stageMap)
        .filter(([, v]) => v)
        .map(([value, id]) => ({ value, stageId: Number(id) })),
      sources: Object.entries(sourceMap)
        .filter(([, v]) => v)
        .map(([value, id]) => ({ value, sourceId: Number(id) })),
    }), 60_000)
    setBusy(null)
    if (!res.ok) return setError(res.error)
    toast.success("Mappings saved.", { description: "They will be used for future imports too." })
    setStageMap({})
    setSourceMap({})
    await runValidation(batchId)
  }

  async function onCommit() {
    if (!batchId) return
    setBusy("Saving to the MIS…")
    setError(null)
    let res: Awaited<ReturnType<typeof commitImport>>
    try {
      res = await commitImport({ batchId, includeRowIds: [...include], applyUpdates, acknowledgeDuplicateFile: ackDuplicate })
      while (res.ok && !res.data.complete) {
        setBusy(
          `Saving a large import… ${res.data.inserted + res.data.updated + res.data.unchanged + res.data.skipped + res.data.rejected} rows processed. Please keep this page open.`,
        )
        res = await resumeImport(batchId)
      }
    } catch {
      setBusy(null)
      return setError(
        "The connection was interrupted while saving. Completed chunks are preserved. Resume this import from Import history.",
      )
    }
    setBusy(null)
    if (!res.ok) return setError(res.error)
    setResult(res.data)
    setStep(3)
    toast.success("Import saved.", { description: "Dashboards now include this data." })
    // No router.refresh(): the action's revalidatePath already sends this page's fresh content back with its response (double refresh = slow save).
  }

  // Leave the preview at once: waiting for the server first left the screen unchanged (server actions queue behind any
  // request still running, and a failure was written above the fold), so "Cancel import" looked dead.
  function onCancel() {
    const id = batchId
    reset()
    if (!id) return
    toast("Import cancelled.", { id: "import-cancel", description: "Nothing was saved." })
    void cancelImport(id)
      .then((res) => {
        if (!res.ok) toast.error(res.error, { id: "import-cancel" })
      })
      .catch(() => toast.error("The upload could not be discarded on the server. Nothing was imported.", { id: "import-cancel" }))
  }

  const b = review?.batch
  const willSave = b ? b.new + (applyUpdates ? b.update : 0) + include.size : 0
  const blocking = !!b?.duplicateOfBatchId && !ackDuplicate

  return (
    <div className="space-y-6">
      <Card data-print="hide" className="py-4">
        <CardContent className="px-5">
          <ImportStepper
            steps={STEPS}
            current={step}
            states={error ? { [step]: "error" } : step === STEPS.length - 1 ? { [step]: "done" } : undefined}
          />
        </CardContent>
      </Card>

      {error && (
        <Alert variant="destructive">
          <AlertTriangleIcon />
          <AlertTitle>Please check</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <BlockingOverlay
        open={!!busy}
        title={busy || ""}
        description="This can take a few seconds for large files. Please keep this page open."
      />

      {step === 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Upload your Excel file</CardTitle>
            <CardDescription>
              We will check the data before saving it. Nothing changes in the MIS until you confirm.
              {platformScope &&
                ` This import is for ${platformScope === "meta" ? "Meta" : "Google"} Ads only: rows from any other source are refused.`}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <FieldSet>
                <FieldLegend>1. What does the file contain?</FieldLegend>
                <RadioGroup
                  value={dataType}
                  onValueChange={(v) => setDataType(v as DataType)}
                  className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
                >
                  {DATA_TYPES.map((t) => (
                    <FieldLabel key={t} htmlFor={`dt-${t}`}>
                      <Field orientation="horizontal">
                        <RadioGroupItem value={t} id={`dt-${t}`} />
                        <div className="grid gap-1">
                          <span className="font-medium">{DATA_TYPE_LABEL[t]}</span>
                          <FieldDescription className="text-xs">{DATA_TYPE_DESCRIPTION[t]}</FieldDescription>
                        </div>
                      </Field>
                    </FieldLabel>
                  ))}
                </RadioGroup>
              </FieldSet>
              <Field className="max-w-xs">
                <FieldLabel htmlFor="asof">2. Date of the export (data &quot;as of&quot;)</FieldLabel>
                <DayInput id="asof" max={today} value={reportingDate} onChange={setReportingDate} />
                <FieldDescription>Usually today. Used to work out which stage changes happened between two uploads.</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="file">3. Choose the file (.xlsx or .csv)</FieldLabel>
                <label
                  htmlFor="file"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault()
                    const f = e.dataTransfer.files?.[0]
                    if (f && !busy) void onFile(f)
                  }}
                  className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-input bg-card px-6 py-10 text-center text-body-sm text-muted-foreground transition-colors duration-150 hover:bg-accent/60 has-[+input:focus-visible]:ring-2 has-[+input:focus-visible]:ring-ring"
                >
                  <span className="mb-1 flex size-11 items-center justify-center rounded-full bg-secondary text-secondary-foreground">
                    <UploadCloudIcon className="size-5" aria-hidden />
                  </span>
                  <span>
                    <span className="font-semibold text-foreground">Click to choose</span> or drag the file here
                  </span>
                  <span className="text-xs">Excel workbooks (.xlsx) or CSV. Formulas are not calculated.</span>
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
              </Field>
            </FieldGroup>
          </CardContent>
          <CardFooter className="justify-between gap-2 text-body-sm text-muted-foreground">
            <span>Not sure about the columns?</span>
            <Button nativeButton={false} variant="outline" size="sm" render={<a href="/api/template" />}>
              <DownloadIcon />
              Download the template
            </Button>
          </CardFooter>
        </Card>
      )}

      {step === 1 && analysis && (
        <Card>
          <CardHeader>
            <CardTitle className="flex min-w-0 items-center gap-2">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <FileSpreadsheetIcon className="size-3.5" aria-hidden />
              </span>
              <span className="truncate">{file?.name}</span>
            </CardTitle>
            <CardDescription>
              We matched your columns automatically — just check them and continue. Only the information in your file is shown.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            {analysis.previousImport && (
              <Alert variant="info">
                <InfoIcon />
                <AlertTitle>This exact file was imported before</AlertTitle>
                <AlertDescription>
                  {analysis.previousImport.filename} was saved on {formatDate(String(analysis.previousImport.committedAt))}.
                  Importing it again will usually change nothing.
                </AlertDescription>
              </Alert>
            )}
            <div className="grid gap-4 md:grid-cols-3">
              {analysis.sheets.length > 1 && (
                <Field>
                  <FieldLabel>Worksheet</FieldLabel>
                  <Select value={sheetName} onValueChange={(v) => applySheet(analysis, v as string)}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {analysis.sheets.map((s) => (
                        <SelectItem key={s.name} value={s.name}>
                          {s.name} ({s.rowCount} rows)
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
            {sheet && sheet.rowCount === 0 && (
              <Alert variant="destructive">
                <AlertDescription>This worksheet has no data rows under the header row. Choose another worksheet or file.</AlertDescription>
              </Alert>
            )}
            {sheet && (
              <div>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>MIS field</TableHead>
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
                            {f.help && <div className="max-w-sm text-caption whitespace-normal text-muted-foreground">{f.help}</div>}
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
                                <SelectValue>{header ?? "— Not in this file —"}</SelectValue>
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value={NONE}>— Not in this file —</SelectItem>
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
            )}
            {sheet && fields.some((f) => !columnMap[f.key] && !f.required) && (
              <Button variant="ghost" size="sm" onClick={() => setShowAllFields((v) => !v)}>
                {showAllFields ? "Show only what's in my file" : "Show all fields"}
              </Button>
            )}
            {sheet && (
              <p className="text-caption text-muted-foreground">
                Columns not used above are kept with each record as extra information:{" "}
                {sheet.headers.filter((h) => !Object.values(columnMap).includes(h)).join(", ") || "none"}.
              </p>
            )}
            {canMapValues && (
              <div className="flex flex-wrap items-end gap-2">
                <Field className="max-w-xs">
                  <FieldLabel htmlFor="mapname">Save this column matching for next time (optional)</FieldLabel>
                  <Input
                    id="mapname"
                    placeholder="e.g. CRM weekly export"
                    value={mappingName}
                    onChange={(e) => setMappingName(e.target.value)}
                  />
                </Field>
                <Button
                  variant="outline"
                  disabled={!mappingName.trim()}
                  onClick={async () => {
                    const res = await answerOf(() => saveColumnMapping({ dataType, name: mappingName, columnMap, dateFormat, defaultCurrency }))
                    if (res.ok)
                      toast.success("Column matching saved.", {
                        description: "Future imports with the same columns will match them automatically.",
                      })
                    else toast.error(res.error)
                  }}
                >
                  Save matching
                </Button>
              </div>
            )}
          </CardContent>
          <CardFooter className="justify-between gap-2">
            <Button variant="ghost" onClick={reset}>
              Back
            </Button>
            <Button disabled={!!busy || !sheet || sheet.rowCount === 0} onClick={() => runValidation()}>
              {busy && <Spinner />}
              Check the data
            </Button>
          </CardFooter>
        </Card>
      )}

      {step === 2 && review && b && (
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Validation summary</CardTitle>
              <CardDescription>{b.total} rows checked. Nothing is saved until you confirm.</CardDescription>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {(
                  [
                    ["New", b.new, "Will be added", "success"],
                    ["Updates", b.update, "Existing records with changes", "neutral"],
                    ["Unchanged", b.unchanged, "Already up to date", "neutral"],
                    ["Needs decision", b.review, "Possible duplicates", "warning"],
                    ["Duplicates", b.duplicate, "Repeated in this file", "destructive"],
                    ["Errors", b.invalid, "Will not be imported", "destructive"],
                  ] as const
                ).map(([label, n, hint, tone]) => (
                  <div key={label} className="rounded-lg bg-muted p-4">
                    <dt className="flex items-center gap-1.5 text-caption text-muted-foreground">
                      {n > 0 && tone !== "neutral" && (
                        <span
                          aria-hidden
                          className={
                            tone === "success"
                              ? "size-1.5 rounded-full bg-success"
                              : tone === "warning"
                                ? "size-1.5 rounded-full bg-warning"
                                : "size-1.5 rounded-full bg-destructive"
                          }
                        />
                      )}
                      {label}
                    </dt>
                    <dd className="mt-1 text-kpi-sm tabular-nums">{formatInt(n)}</dd>
                    <dd className="mt-0.5 text-caption text-muted-foreground">{hint}</dd>
                  </div>
                ))}
              </dl>
            </CardContent>
          </Card>

          {b.duplicateOfBatchId && (
            <Alert variant="warning">
              <AlertTriangleIcon />
              <AlertTitle>This exact file has already been imported</AlertTitle>
              <AlertDescription>
                <div className="flex items-center gap-2 pt-1">
                  <Checkbox id="ackdup" checked={ackDuplicate} onCheckedChange={(v) => setAckDuplicate(!!v)} />
                  <Label htmlFor="ackdup">I understand – import it again (for example as a new weekly snapshot).</Label>
                </div>
              </AlertDescription>
            </Alert>
          )}

          {(review.unknownStages.length > 0 || review.unknownSources.length > 0) && (
            <Card>
              <CardHeader>
                <CardTitle>Values we do not recognise</CardTitle>
                <CardDescription>
                  {canMapValues
                    ? "Tell us what these values mean. We will remember them for future imports and check the file again."
                    : "Ask an MIS Manager or Administrator to map these values. Rows that use them cannot be imported yet."}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {review.unknownStages.map((u) => (
                  <div key={"st" + u.value} className="grid items-center gap-2 sm:grid-cols-[1fr_1fr]">
                    <div className="text-sm">
                      Stage <span className="font-medium">&quot;{u.value}&quot;</span>{" "}
                      <span className="text-muted-foreground">({u.rows} rows)</span>
                    </div>
                    <Select
                      disabled={!canMapValues}
                      value={stageMap[u.value] ?? ""}
                      onValueChange={(v) => setStageMap((m) => ({ ...m, [u.value]: v as string }))}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Choose our stage…" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectLabel>{isLeadType(dataType) ? DATA_TYPE_LABEL[dataType] : ""}</SelectLabel>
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
                  <div key={"so" + u.value} className="grid items-center gap-2 sm:grid-cols-[1fr_1fr]">
                    <div className="text-sm">
                      Source <span className="font-medium">&quot;{u.value}&quot;</span>{" "}
                      <span className="text-muted-foreground">({u.rows} rows)</span>
                    </div>
                    <Select
                      disabled={!canMapValues}
                      value={sourceMap[u.value] ?? ""}
                      onValueChange={(v) => setSourceMap((m) => ({ ...m, [u.value]: v as string }))}
                    >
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
              </CardContent>
              {canMapValues && (
                <CardFooter>
                  <Button
                    disabled={!!busy || (!Object.values(stageMap).some(Boolean) && !Object.values(sourceMap).some(Boolean))}
                    onClick={onSaveValueMappings}
                  >
                    Save and check again
                  </Button>
                </CardFooter>
              )}
            </Card>
          )}

          {review.issueSummary.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Problems found</CardTitle>
                <CardDescription>Errors stop a row from being imported. Warnings are imported but worth checking.</CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="space-y-1.5 text-sm">
                  {review.issueSummary.slice(0, 12).map((i) => (
                    <li key={i.severity + i.code + i.field} className="flex gap-2">
                      <StatusBadge tone={i.severity === "error" ? "destructive" : "warning"} className="shrink-0">
                        {i.severity === "error" ? "Error" : "Warning"} × {formatInt(i.n)}
                      </StatusBadge>
                      <span>{i.message}</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
              {(b.invalid > 0 || b.duplicate > 0) && (
                <CardFooter>
                  <Button nativeButton={false} variant="outline" size="sm" render={<a href={`/api/imports/${b.id}/rejected`} />}>
                    <DownloadIcon />
                    Download rows with errors (Excel)
                  </Button>
                </CardFooter>
              )}
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Preview</CardTitle>
              <CardDescription>
                {b.total} rows read from {b.sheetName ? `worksheet "${b.sheetName}"` : "the file"}, data as of {formatDate(b.reportingDate)}
                .
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <Tabs
                value={tab}
                onValueChange={(v) => {
                  setTab(v as string)
                  setPreviewOffset(0)
                  if (batchId) void loadRows(batchId, v as string, 0)
                }}
              >
                <TabsList className="flex h-auto flex-wrap">
                  <TabsTrigger value="all">All ({b.total})</TabsTrigger>
                  {(["new", "update", "unchanged", "possible_duplicate", "duplicate_in_file", "invalid"] as const).map((st) => {
                    const n = {
                      new: b.new,
                      update: b.update,
                      unchanged: b.unchanged,
                      possible_duplicate: b.review,
                      duplicate_in_file: b.duplicate,
                      invalid: b.invalid,
                    }[st]
                    return n ? (
                      <TabsTrigger key={st} value={st}>
                        {STATUS_LABEL[st]} ({n})
                      </TabsTrigger>
                    ) : null
                  })}
                </TabsList>
              </Tabs>
              <div className="max-h-[480px] overflow-auto">
                <Table>
                  <TableHeader className="sticky top-0 z-10">
                    <TableRow>
                      <TableHead className="w-16">Row</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Record</TableHead>
                      <TableHead className="hidden lg:table-cell">Date</TableHead>
                      <TableHead className="hidden md:table-cell">Stage / status</TableHead>
                      <TableHead>Details</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell className="align-top tabular-nums">{r.rowNumber}</TableCell>
                        <TableCell className="align-top">
                          <StatusBadge tone={ROW_STATUS_TONE[r.status] ?? "neutral"}>{STATUS_LABEL[r.status] ?? r.status}</StatusBadge>
                          {r.status === "possible_duplicate" && (
                            <div className="mt-2 flex items-center gap-2">
                              <Checkbox
                                id={`inc-${r.id}`}
                                checked={include.has(r.id)}
                                onCheckedChange={(v) =>
                                  setInclude((s) => {
                                    const n = new Set(s)
                                    if (v) n.add(r.id)
                                    else n.delete(r.id)
                                    return n
                                  })
                                }
                              />
                              <Label htmlFor={`inc-${r.id}`} className="text-xs font-normal">
                                Import as new
                              </Label>
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="max-w-56 align-top whitespace-normal">
                          <div className="font-medium">{r.name ?? "—"}</div>
                          {r.externalId && r.externalId !== r.name && <div className="font-mono text-xs text-muted-foreground">{r.externalId}</div>}
                        </TableCell>
                        <TableCell className="hidden align-top lg:table-cell">{r.date ? formatDate(r.date) : "—"}</TableCell>
                        <TableCell className="hidden align-top md:table-cell">{r.stage ?? "—"}</TableCell>
                        <TableCell className="max-w-md align-top text-xs whitespace-normal">
                          {r.changes && (
                            <ul className="mb-1 space-y-0.5">
                              {Object.entries(r.changes).map(([k, c]) => (
                                <li key={k}>
                                  <span className="text-muted-foreground">{k.replace(/_/g, " ")}:</span> {showValue(c.from ?? "empty")} →{" "}
                                  <span className="font-medium">{showValue(c.to ?? "empty")}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                          {r.issues.map((i, j) => (
                            <div key={j} className={i.severity === "error" ? "text-destructive" : "text-muted-foreground"}>
                              {i.message}
                            </div>
                          ))}
                          {!r.changes && !r.issues.length && <span className="text-muted-foreground">{r.detail ?? ""}</span>}
                        </TableCell>
                      </TableRow>
                    ))}
                    {!rows.length && (
                      <TableRow className="hover:bg-transparent">
                        <TableCell colSpan={6} className="h-24 text-center text-muted-foreground">
                          No rows in this group.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
              {(() => {
                const total =
                  tab === "all"
                    ? b.total
                    : ((
                        {
                          new: b.new,
                          update: b.update,
                          unchanged: b.unchanged,
                          possible_duplicate: b.review,
                          duplicate_in_file: b.duplicate,
                          invalid: b.invalid,
                        } as Record<string, number>
                      )[tab] ?? 0)
                if (total <= 200) return null
                return (
                  <div className="flex items-center justify-between text-sm">
                    <span>
                      {showingLabel(`${formatInt(previewOffset + 1)}–${formatInt(Math.min(previewOffset + rows.length, total))}`, total, "rows")}
                    </span>
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={previewOffset === 0}
                        onClick={() => {
                          const n = Math.max(0, previewOffset - 200)
                          setPreviewOffset(n)
                          if (batchId) void loadRows(batchId, tab, n)
                        }}
                      >
                        Previous
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={previewOffset + 200 >= total}
                        onClick={() => {
                          const n = previewOffset + 200
                          setPreviewOffset(n)
                          if (batchId) void loadRows(batchId, tab, n)
                        }}
                      >
                        Next
                      </Button>
                    </div>
                  </div>
                )
              })()}
            </CardContent>
            <CardFooter className="flex-col items-stretch gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <Checkbox id="applyupd" checked={applyUpdates} onCheckedChange={(v) => setApplyUpdates(!!v)} disabled={!b.update} />
                <Label htmlFor="applyupd" className="font-normal">
                  Apply the {b.update} update{b.update === 1 ? "" : "s"} to existing records
                </Label>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="ghost" onClick={() => setStep(1)}>
                  Change columns
                </Button>
                <Button
                  variant="outline"
                  onClick={async () => {
                    const ok = await confirmDialog({
                      title: "Cancel this import?",
                      description: "Nothing from this file will be saved, and no Import History entry is kept.",
                      cancelLabel: "Keep reviewing",
                      confirmLabel: "Cancel import",
                      destructive: true,
                    })
                    if (ok) onCancel()
                  }}
                >
                  Cancel import
                </Button>
                <Button
                  disabled={!!busy || blocking || willSave + b.unchanged === 0}
                  onClick={async () => {
                    const ok = await confirmDialog({
                      title: "Save this import?",
                      cancelLabel: "Go back",
                      confirmLabel: "Save to MIS",
                      description: (
                        <>
                          <ul className="list-disc space-y-1 pl-5 text-left">
                            <li>{b.new + include.size} new records will be added.</li>
                            <li>
                              {applyUpdates ? b.update : 0} existing records will be updated
                              {!applyUpdates && b.update ? ` (${b.update} updates skipped)` : ""}.
                            </li>
                            <li>{b.unchanged} unchanged records are recorded in this snapshot.</li>
                            <li>
                              {b.invalid + b.duplicate + (b.review - include.size)} rows will not be imported (errors, duplicates,
                              undecided).
                            </li>
                          </ul>
                          <p className="mt-2">Everything is saved together – if anything fails, nothing is saved.</p>
                        </>
                      ),
                    })
                    if (ok) onCommit()
                  }}
                >
                  Save to MIS…
                </Button>
              </div>
            </CardFooter>
          </Card>
        </div>
      )}

      {step === 3 && result && (
        <Card>
          <CardHeader className="items-center text-center">
            <Mascot name="laughing-cat" size={120} className="mx-auto mb-1" />
            <CardTitle className="text-section-title">Import saved</CardTitle>
            <CardDescription>Your dashboards are up to date.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="mx-auto grid max-w-xl grid-cols-2 gap-3 text-center sm:grid-cols-5">
              {Object.entries({
                Added: result.inserted,
                Updated: result.updated,
                Unchanged: result.unchanged,
                Skipped: result.skipped,
                Rejected: result.rejected,
              }).map(([k, v]) => (
                <div key={k} className="rounded-lg bg-muted p-3">
                  <div className="text-kpi-sm tabular-nums">{formatInt(v)}</div>
                  <div className="text-caption text-muted-foreground">{k}</div>
                </div>
              ))}
            </div>
          </CardContent>
          <CardFooter className="flex-wrap justify-center gap-2">
            <Button nativeButton={false} render={<Link href="/dashboard" />}>
              Open the dashboard
            </Button>
            {batchId && (
              <Button nativeButton={false} variant="outline" render={<Link href={`/dashboard/imports/${batchId}`} />}>
                View import details
              </Button>
            )}
            <Button variant="ghost" onClick={reset}>
              Import another file
            </Button>
          </CardFooter>
        </Card>
      )}
    </div>
  )
}
