"use client"

/**
 * Excel import in three steps: Choose -> Look -> Done.
 * Every worksheet is recognised and matched by itself (known headings first, then the AI) and goes to its own section of the
 * MIS. A question is only asked when neither can tell. Nothing is saved until the one button on "Look" is pressed.
 */
import { useEffect, useEffectEvent, useState } from "react"
import { HoverLink as Link } from "@/components/hover-link"
import { AlertTriangleIcon, UploadCloudIcon } from "lucide-react"
import { toast } from "sonner"
import { Mascot } from "@/components/fun/mascot"
import { FileDropCover, useFileDrop } from "@/components/file-drop"
import { ImportStepper } from "@/components/import-stepper"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { showValue } from "@/lib/dates"
import { takeOver } from "@/lib/drop-to-fill/handoff"
import { isLeadType, type DataType } from "@/lib/domain"
import { formatInt } from "@/lib/format"
import { isInstructionsSheet, PRIMARY_FIELD, suggestMapping } from "@/lib/imports/fields"
import { showTip } from "@/lib/next-step-tip"
import { timeoutSignal } from "@/lib/request-timeout"
import { SaveTimeoutError, withSaveTimeout } from "@/lib/save-timeout"
import {
  analyzeUpload,
  cancelImport,
  commitImport,
  getBatchReview,
  getPreviewRows,
  requestUpload,
  resumeImport,
  validateImport,
  type PreviewRow,
} from "./actions"
import { ColumnEditor } from "./column-editor"
import { counts, inSaveOrder, openQuestion, planSection, WORDS, wordFor, type Analysis, type Section } from "./import-sections"
import { SectionCard, type SourceOption, type StageOption } from "./section-card"
import { UndoImportButton } from "./undo-import-button"

type Upload = { key: string; token: string; expiresAt: number; filename: string }
type Screen = { name: "upload" | "look" | "done" } | { name: "type" | "name" | "columns"; index: number }

const inTime = <T,>(work: Promise<T>): Promise<T> =>
  withSaveTimeout(work, 60_000).catch((e) => {
    throw e instanceof SaveTimeoutError ? new Error("The server did not answer in time. Nothing was saved. Please try again.") : e
  })
/** A large sheet takes long to add; past this the answer is lost and the server is asked what happened. */
const SAVE_LIMIT_MS = 5 * 60_000
/** A large file on a slow connection is still moving, so this is far above the other limits. */
const UPLOAD_LIMIT_MS = 10 * 60_000
const UPLOAD_FAILED = "The file could not be uploaded. Please try again."
const messageOf = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback)

/** The AI's reading of one sheet; the sheet as it was when it cannot help. Only fills what the headings left open. */
async function askAi(s: Section): Promise<Section> {
  const { headers, sample, name } = s.sheet
  const used = new Set(Object.values(s.map))
  if (s.type && headers.every((h) => used.has(h))) return s
  try {
    const cell = (v: unknown) => (typeof v === "string" ? v.slice(0, 500) : typeof v === "number" || typeof v === "boolean" ? v : null)
    const res = await fetch("/api/imports/match-columns", {
      method: "POST",
      signal: timeoutSignal(35_000).signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        dataType: s.type,
        sheetName: name.slice(0, 200),
        headers: headers.slice(0, 80).map((h) => h.slice(0, 200)),
        sampleRows: sample.map((r) => headers.slice(0, 80).map((h) => cell(r[h]))),
        base: s.map,
      }),
    })
    if (!res.ok) return s
    const reply = (await res.json()) as { dataType: DataType | null; mapping: Record<string, string> }
    if (!reply.dataType) return s
    // Known headings win over the AI's guess.
    const map = s.type ? { ...s.map } : suggestMapping(reply.dataType, headers)
    for (const [field, header] of Object.entries(reply.mapping))
      if (!map[field] && headers.includes(header) && !Object.values(map).includes(header)) map[field] = header
    return { ...s, type: reply.dataType, map }
  } catch {
    return s
  }
}

export function ImportWizard({
  today,
  stages,
  sources,
  types,
  canMapValues,
  canUndo,
  initialType,
  platformScope = null,
}: {
  today: string
  stages: StageOption[]
  sources: SourceOption[]
  /** Sections this user may import into. */
  types: DataType[]
  canMapValues: boolean
  canUndo: boolean
  initialType: DataType
  platformScope?: "meta" | "google" | null
}) {
  const [screen, setScreen] = useState<Screen>({ name: "upload" })
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [upload, setUpload] = useState<Upload | null>(null)
  const [analysis, setAnalysis] = useState<Analysis | null>(null)
  const [sections, setSections] = useState<Section[]>([])

  const replace = (index: number, change: Partial<Section>) =>
    setSections((list) => list.map((s, i) => (i === index ? { ...s, ...change } : s)))
  const discard = (batchId: string | null) => {
    if (batchId) void cancelImport(batchId).catch(() => {})
  }

  function reset() {
    setScreen({ name: "upload" })
    setUpload(null)
    setAnalysis(null)
    setSections([])
    setError(null)
  }

  /** Checks one sheet on the server. A problem stays with its own sheet, so the others can still be added. */
  async function check(s: Section, up: Upload): Promise<Section> {
    try {
      const res = await inTime(
        validateImport({
          ...up,
          batchId: s.batchId ?? undefined,
          dataType: s.type!,
          sheetName: s.sheet.name,
          columnMap: s.map,
          dateFormat: s.dateFormat,
          defaultCurrency: s.currency,
          platformScope: isLeadType(s.type!) ? platformScope : null,
          reportingDate: today,
        }),
      )
      if (!res.ok) throw new Error(res.error)
      const { rows: firstRows, batchId, ...review } = res.data
      let rows: PreviewRow[] = firstRows
      // A big file: the first page is mixed, so load the start of every group the screen can open.
      if (review.batch.total > rows.length)
        for (const status of ["new", "possible_duplicate", "invalid", "update"]) {
          const extra = await inTime(getPreviewRows({ batchId, status, offset: 0 }))
          if (!extra.ok) continue
          const have = new Set(rows.map((r) => r.id))
          rows = [...rows, ...extra.data.filter((r) => !have.has(r.id))]
        }
      return { ...s, batchId, review, rows, picked: new Set(), applyUpdates: true, error: null }
    } catch (e) {
      return { ...s, review: null, rows: [], error: messageOf(e, "This sheet could not be checked. Please try again.") }
    }
  }

  /** Checks whatever is ready, then shows the next open question or the "Look" step. */
  async function proceed(list: Section[], up: Upload) {
    setBusy("Looking for people we already know…")
    const next = [...list]
    for (const [i, s] of next.entries()) if (!s.review && !openQuestion(s)) next[i] = await check(s, up)
    setSections(next)
    const index = next.findIndex((s) => openQuestion(s))
    setScreen(index >= 0 ? { name: openQuestion(next[index])!, index } : { name: "look" })
    setBusy(null)
  }

  async function onFile(f: File) {
    setError(null)
    setBusy("Opening your file…")
    try {
      const req = await inTime(requestUpload({ filename: f.name, size: f.size, contentType: f.type }))
      if (!req.ok) throw new Error(req.error)
      const { url, method, headers } = req.data.upload
      const put = await fetch(url, { method, headers, body: f, signal: timeoutSignal(UPLOAD_LIMIT_MS).signal }).catch(() => {
        throw new Error(UPLOAD_FAILED)
      })
      if (!put.ok) throw new Error((await put.json().catch(() => null))?.error ?? UPLOAD_FAILED)
      const up = { key: req.data.key, token: req.data.token, expiresAt: req.data.expiresAt, filename: f.name }
      const res = await inTime(analyzeUpload(up))
      if (!res.ok) throw new Error(res.error)
      const sheets = res.data.sheets.filter((s) => s.rowCount > 0 && !isInstructionsSheet(s.name))
      if (!sheets.length) throw new Error("This file is empty. Please choose a file with a list in it.")
      setUpload(up)
      setAnalysis(res.data)
      setBusy("Working out what is in it…")
      const planned = sheets.map((s) => planSection(res.data, s, types, initialType, !!platformScope))
      await proceed(await Promise.all(planned.map(askAi)), up)
    } catch (e) {
      reset()
      setError(messageOf(e, "We could not open this file. Please choose another."))
      setBusy(null)
    }
  }

  // An Excel list dropped on a form comes here. After a tick, so that a page that is mounted twice opens it once.
  const openWaiting = useEffectEvent(() => {
    const file = takeOver("import")
    if (!file) return
    reset()
    void onFile(file)
  })
  useEffect(() => {
    const timer = setTimeout(() => openWaiting(), 0)
    return () => clearTimeout(timer)
  }, [])

  async function answer(index: number, change: Partial<Section>) {
    if (!upload) return
    setError(null)
    await proceed(
      sections.map((s, i) => (i === index ? { ...s, ...change, review: null } : s)),
      upload,
    )
  }

  async function chooseType(index: number, type: DataType) {
    const s = sections[index]
    // The check of the old choice is thrown away; the new one starts from the headings again.
    discard(s.batchId)
    setBusy("Working out what is in it…")
    const next = await askAi({ ...s, type, map: suggestMapping(type, s.sheet.headers), batchId: null, review: null })
    await answer(index, next)
  }

  async function skipSheet(index: number) {
    if (!upload) return
    discard(sections[index].batchId)
    await proceed(
      sections.filter((_, i) => i !== index),
      upload,
    )
  }

  /** Saves one checked sheet, large ones in several requests. */
  async function save(s: Section): Promise<Section> {
    const batchId = s.batchId!
    let res: Awaited<ReturnType<typeof commitImport>>
    try {
      res = await withSaveTimeout(
        commitImport({
          batchId,
          includeRowIds: [...s.picked],
          applyUpdates: s.applyUpdates,
          acknowledgeDuplicateFile: true,
        }),
        SAVE_LIMIT_MS,
      )
      while (res.ok && !res.data.complete) {
        const done = res.data.inserted + res.data.updated + res.data.unchanged + res.data.skipped + res.data.rejected
        setBusy(`Adding… ${formatInt(done)} of ${formatInt(s.review!.batch.total)}`)
        res = await withSaveTimeout(resumeImport(batchId), SAVE_LIMIT_MS)
      }
    } catch {
      // The answer was lost, which says nothing about the save: ask the server what happened.
      const now = await withSaveTimeout(getBatchReview(batchId), 15_000).catch(() => null)
      if (now?.ok && now.data.batch.status === "committed") {
        const { new: inserted, update: updated, unchanged, invalid: rejected, total } = now.data.batch
        return {
          ...s,
          error: null,
          result: { inserted, updated, unchanged, rejected, skipped: total - inserted - updated - unchanged - rejected },
        }
      }
      throw new Error("The connection was lost. Some may already be saved. Press the button again to finish: nobody is added twice.")
    }
    if (!res.ok) throw new Error(res.error)
    return { ...s, error: null, result: res.data }
  }

  async function onSave() {
    if (busy) return
    setError(null)
    setBusy("Adding…")
    let list = inSaveOrder(sections)
    try {
      for (const [i, s] of list.entries()) {
        const n = counts(s)
        if (s.result || !s.review || n.add + n.update === 0) continue
        const saved = await save(s)
        list = list.map((x, j) => (j === i ? saved : x))
      }
      for (const s of list) if (!s.result) discard(s.batchId)
      setScreen({ name: "done" })
      const type = list.find((s) => s.result?.inserted && isLeadType(s.type!))?.type
      const added = list.reduce((sum, s) => sum + (s.type === type ? (s.result?.inserted ?? 0) : 0), 0)
      if (type)
        showTip({
          flow: "import",
          done: `${formatInt(added)} ${wordFor(type, added)} imported`,
          next: "Check them and assign owners.",
          action: { label: `See ${WORDS[type].place.toLowerCase()}`, href: WORDS[type].href },
        })
    } catch (e) {
      setError(messageOf(e, "We could not add these. Please try again."))
    } finally {
      setSections(list)
      setBusy(null)
    }
  }

  function onCancel() {
    const saved = sections.some((s) => s.result)
    for (const s of sections) if (!s.result) discard(s.batchId)
    reset()
    toast(saved ? "Stopped. What was already added stays." : "Cancelled. Nothing was added.", { id: "import-cancel" })
  }

  const totals = sections.filter((s) => !s.result).map(counts)
  const add = totals.reduce((sum, n) => sum + n.add, 0)
  const update = totals.reduce((sum, n) => sum + n.update, 0)
  const onlyType = sections.length === 1 ? sections[0].type : null
  const noun = (n: number) => (onlyType ? wordFor(onlyType, n) : n === 1 ? "record" : "records")
  const saveLabel =
    add > 0
      ? `Add ${formatInt(add)} ${noun(add)}${update ? ` and update ${formatInt(update)}` : ""}`
      : `Update ${formatInt(update)} ${noun(update)}`
  const current = "index" in screen ? sections[screen.index] : null
  const sheetLabel = (s: Section) => (sections.length > 1 ? `Sheet "${s.sheet.name}"` : null)
  const step = screen.name === "upload" ? 0 : screen.name === "done" ? 2 : 1

  const drag = useFileDrop({ enabled: !busy && screen.name === "upload", onFile: (f) => void onFile(f), onReject: setError })

  const questionFooter = (index: number) => (
    <div className="flex flex-wrap gap-2 pt-2">
      {sections.length > 1 && (
        <Button variant="outline" className="min-h-11" onClick={() => void skipSheet(index)}>
          Skip this sheet
        </Button>
      )}
      <Button variant="outline" className="min-h-11" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  )

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4">
      <ImportStepper steps={["Choose", "Look", "Done"]} current={step} className="flex justify-center" />
      {error && (
        <Alert variant="destructive">
          <AlertTriangleIcon />
          <AlertTitle>Something needs a look</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {busy && (
        <Card>
          <CardContent role="status" aria-live="polite" className="flex flex-col items-center gap-3 py-10 text-center">
            <Mascot name="running-cat" size={140} plain play="loop" />
            <p className="text-section-title font-semibold">{busy}</p>
            <p className="text-sm text-muted-foreground">Please keep this page open.</p>
          </CardContent>
        </Card>
      )}

      {!busy && screen.name === "upload" && (
        <Card>
          <CardHeader className="text-center">
            <CardTitle className="text-section-title">Drop your Excel here</CardTitle>
            <CardDescription>
              Any list works. We put everything in the right place.
              {platformScope && ` Only ${platformScope === "meta" ? "Meta" : "Google"} Ads leads here.`}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <label
              htmlFor="file"
              className="relative flex min-h-56 cursor-pointer flex-col items-center justify-center gap-4 rounded-2xl border-2 border-dashed border-primary/40 bg-primary/5 px-6 py-10 text-center transition-colors duration-150 focus-within:ring-2 focus-within:ring-ring hover:bg-primary/10"
            >
              <span className="flex size-16 items-center justify-center rounded-full bg-primary text-primary-foreground">
                <UploadCloudIcon className="size-8" aria-hidden />
              </span>
              <span className="text-lg font-semibold">Drag your file here</span>
              <span className={buttonVariants({ size: "lg" })}>Choose file</span>
              <span className="flex flex-wrap justify-center gap-2 text-xs font-medium">
                <span className="rounded-full border bg-background px-3 py-1">Excel (.xlsx)</span>
                <span className="rounded-full border bg-background px-3 py-1">CSV (.csv)</span>
              </span>
              <FileDropCover drag={drag} />
              <input
                id="file"
                type="file"
                className="sr-only"
                accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ""
                  if (f) void onFile(f)
                }}
              />
            </label>
            <p className="text-center text-sm">
              <a href="/api/template" className="text-primary underline-offset-4 hover:underline">
                Get an empty sheet to fill in
              </a>
            </p>
          </CardContent>
        </Card>
      )}

      {!busy && screen.name === "type" && current && (
        <Card>
          <CardHeader>
            <CardTitle className="text-section-title">What is in this list?</CardTitle>
            <CardDescription>
              {sheetLabel(current) ?? upload?.filename} · {current.sheet.headers.slice(0, 5).join(", ")}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2">
            {types.map((t) => (
              <Button
                key={t}
                variant="outline"
                size="lg"
                className="min-h-14 justify-start text-base"
                onClick={() => void chooseType(screen.index, t)}
              >
                {WORDS[t].question}
              </Button>
            ))}
            {questionFooter(screen.index)}
          </CardContent>
        </Card>
      )}

      {!busy && screen.name === "name" && current && (
        <Card>
          <CardHeader>
            <CardTitle className="text-section-title">Tap the {current.type === "candidate" ? "person's" : "company's"} name</CardTitle>
            <CardDescription>{sheetLabel(current) ?? upload?.filename}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2">
            {current.sheet.headers.map((h) => {
              const examples = current.sheet.sample
                .map((r) => r[h])
                .filter((v) => v !== null && v !== undefined && v !== "")
                .slice(0, 2)
              if (!examples.length) return null
              return (
                <Button
                  key={h}
                  variant="outline"
                  size="lg"
                  className="h-auto min-h-14 justify-start whitespace-normal"
                  onClick={() =>
                    void answer(screen.index, {
                      map: {
                        ...Object.fromEntries(Object.entries(current.map).filter(([, v]) => v !== h)),
                        [PRIMARY_FIELD[current.type!]]: h,
                      },
                    })
                  }
                >
                  <span className="text-left">
                    <span className="block text-base font-medium">{examples.map((v) => showValue(v)).join(", ")}</span>
                    <span className="block text-xs font-normal text-muted-foreground">{h}</span>
                  </span>
                </Button>
              )
            })}
            <p className="text-sm text-muted-foreground">No names in this list? Add them in Excel, then upload it again.</p>
            {questionFooter(screen.index)}
          </CardContent>
        </Card>
      )}

      {!busy && screen.name === "columns" && current && analysis && (
        <>
          <ColumnEditor
            key={current.sheet.name}
            section={current}
            currencies={analysis.currencies}
            canSave={canMapValues}
            onBack={() => (current.review || current.error ? setScreen({ name: "look" }) : onCancel())}
            onDone={(change) => void answer(screen.index, change)}
          />
          {!current.review && questionFooter(screen.index)}
        </>
      )}

      {!busy && screen.name === "look" && (
        <>
          {sections.map((s, index) =>
            s.result ? null : (
              <SectionCard
                key={s.sheet.name}
                section={s}
                sheetLabel={sheetLabel(s)}
                stages={stages}
                sources={sources}
                canMapValues={canMapValues}
                onChange={(change) => replace(index, change)}
                onChangeType={platformScope ? null : () => setScreen({ name: "type", index })}
                onEditColumns={() => setScreen({ name: "columns", index })}
                onCheckAgain={() => void answer(index, {})}
              />
            ),
          )}
          {/* After the rows, not floating over them: a sticky bar covered the last row of the preview. */}
          <div className="flex flex-col-reverse gap-2 border-t pt-4 sm:flex-row sm:justify-between">
            <Button variant="outline" className="min-h-12" onClick={onCancel}>
              {add + update > 0 ? "Cancel" : "Choose another file"}
            </Button>
            {add + update > 0 && (
              <Button size="lg" className="min-h-14 text-base sm:min-w-64" onClick={() => void onSave()}>
                {saveLabel}
              </Button>
            )}
          </div>
        </>
      )}

      {!busy && screen.name === "done" && (
        <Card>
          <CardHeader className="items-center text-center">
            <Mascot name="laughing-cat" size={140} className="mx-auto mb-1" />
            <CardTitle className="text-section-title">All done!</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {sections.map((s) =>
              s.result ? (
                <div key={s.sheet.name} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
                  <div>
                    <p className="font-semibold">
                      {formatInt(s.result.inserted)} {wordFor(s.type!, s.result.inserted)} added
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {[
                        s.result.updated ? `${formatInt(s.result.updated)} updated` : null,
                        s.result.skipped + s.result.unchanged ? `${formatInt(s.result.skipped + s.result.unchanged)} skipped, seen before` : null,
                        s.result.rejected ? `${formatInt(s.result.rejected)} to fix` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    {s.result.rejected > 0 && (
                      <a href={`/api/imports/${s.batchId}/rejected`} className="text-sm text-primary underline underline-offset-4">
                        Download the rows to fix
                      </a>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {canUndo && isLeadType(s.type!) && <UndoImportButton batchId={s.batchId!} variant="ghost" onUndone={reset} />}
                    <Button nativeButton={false} className="min-h-11" render={<Link href={WORDS[s.type!].href} />}>
                      See {WORDS[s.type!].place}
                    </Button>
                  </div>
                </div>
              ) : null,
            )}
            <Button variant="outline" size="lg" className="min-h-12 w-full" onClick={reset}>
              Upload another file
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
