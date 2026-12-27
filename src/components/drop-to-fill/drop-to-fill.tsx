"use client"

import { useEffect, useEffectEvent, useId, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { AlertCircleIcon, CameraIcon, FileUpIcon, LoaderCircleIcon } from "lucide-react"
import { FileInput, FileInputDropzone, FileInputTrigger } from "@ui-sdk/react/file-input"
import { Textarea } from "@ui-sdk/react/textarea"
import { AppDropdown } from "@/components/ui/app-dropdown"
import { Button } from "@/components/ui/button"
import { controlClass } from "@/components/ui/control"
import { handOver } from "@/lib/drop-to-fill/handoff"
import { looksLikeBankMessage } from "@/lib/drop-to-fill/private"
import type { Reading, Values } from "@/lib/drop-to-fill/readers"
import { optionFor, rowName, rowText, rowValues, type Choice } from "@/lib/drop-to-fill/sheet-row"
import {
  acceptOf,
  COULD_NOT_READ,
  kindOfFile,
  kindsText,
  MAX_FILE_BYTES,
  MAX_PICTURE_BYTES,
  MAX_TEXT,
  section,
  type ReadAnswer,
  type SectionId,
  type Sheet,
} from "@/lib/drop-to-fill/sections"
import { cn } from "@/lib/utils"

export type Source = { text: string; picture?: boolean }
export type DropToFillProps = {
  section: SectionId
  /** The section's own local reading. It runs at once, also while something is being pasted. */
  read: (source: Source) => Reading | Promise<Reading>
  /** For a sheet whose rows all belong to this one record. */
  readSheet?: (sheet: Sheet) => Reading
  /** What the form holds now. A field with something in it is never written, unless this box put it there. */
  current: Values
  /** Values the form chose by itself, such as today's date: these may be replaced. */
  replaceable?: Values
  /** The options of the form's dropdowns, by field. */
  choices?: Record<string, readonly Choice[]>
  /** `check` lists the doubtful ones; `back` holds fields that return to what they were before this box wrote them. */
  onFill: (values: Record<string, string>, check: string[], back: Record<string, string>) => void
  /** A file dropped on the page before. */
  waiting?: () => File | null
  autoFocus?: boolean
  /** In a small popup. */
  compact?: boolean
  className?: string
}

const PAUSE_MS = 700
const MIN_FOR_AI = 25
const FILE_TIMEOUT_MS = 30_000
const PICTURE_TIMEOUT_MS = 90_000
/** Below this a picture is hardly readable; between the two every value is marked "Please check". */
const POOR_PICTURE = 35
const CLEAR_PICTURE = 85

/** Ctrl+V outside a text box goes to the box that came on screen last. */
const boxes: symbol[] = []
const trimmed = (v: string | null | undefined) => v?.trim() ?? ""
const mb = (bytes: number) => `${bytes / 1024 / 1024} MB`

class Refused extends Error {}

export function DropToFill({
  section: id,
  read,
  readSheet,
  current,
  replaceable = {},
  choices = {},
  onFill,
  waiting,
  autoFocus,
  compact,
  className,
}: DropToFillProps) {
  const rule = section(id)
  const textId = useId()
  const router = useRouter()
  const root = useRef<HTMLDivElement>(null)
  const [text, setText] = useState("")
  const [busy, setBusy] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [sheet, setSheet] = useState<{ data: Sheet; file: File; row: string } | null>(null)
  /** What this box wrote, and what stood there before. */
  const mine = useRef<Record<string, { value: string; before: string }>>({})
  const [wrote, setWrote] = useState<Record<string, string>>({})
  const job = useRef<AbortController | null>(null)
  const pause = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const latest = useRef({ current, replaceable, choices, onFill, read, readSheet })
  useEffect(() => {
    latest.current = { current, replaceable, choices, onFill, read, readSheet }
  })

  function stop() {
    clearTimeout(pause.current)
    job.current?.abort()
    job.current = null
    setAsking(false)
    setBusy(null)
  }
  useEffect(
    () => () => {
      clearTimeout(pause.current)
      job.current?.abort()
      job.current = null
    },
    [],
  )

  const isFree = (name: string) => {
    const now = trimmed(latest.current.current[name])
    return !now || now === mine.current[name]?.value || now === trimmed(latest.current.replaceable[name])
  }

  /** Writes what was found. `whole`: a new reading, so what the one before it had found and this one has not is taken out again. */
  function write(values: Values, check: readonly string[] = [], whole = false) {
    const next: Record<string, string> = {}
    for (const [name, found] of Object.entries(values)) {
      const value = trimmed(found)
      if (!value || !isFree(name)) continue
      next[name] = value
      mine.current[name] = { value, before: mine.current[name]?.before ?? latest.current.current[name] ?? "" }
    }
    const back = whole ? takeBack(Object.keys(mine.current).filter((name) => !(name in next))) : {}
    if (Object.keys(next).length || Object.keys(back).length) latest.current.onFill(next, [...check], back)
    setWrote(Object.fromEntries(Object.entries(mine.current).map(([name, m]) => [name, m.value])))
    return Object.keys(next).length
  }
  function takeBack(names: string[]) {
    const back: Record<string, string> = {}
    for (const name of names) {
      const { value, before } = mine.current[name]
      if (trimmed(latest.current.current[name]) === value) back[name] = before
      delete mine.current[name]
    }
    return back
  }
  function clear() {
    stop()
    write({}, [], true)
    setText("")
    setNote(null)
    setError(null)
    setSheet(null)
  }

  async function show(reading: Reading | Promise<Reading>, all: { picture?: boolean; unclear?: boolean } = {}) {
    const found = await reading
    const check = all.unclear ? Object.keys(found.values) : found.check
    const names = Object.keys(found.values).filter((k) => trimmed(found.values[k]) && k in rule.labels)
    const count = write(found.values, check, true)
    setNote(
      found.note ??
        (!names.length
          ? "Nothing was found in this for the form. Please fill the form."
          : !count
            ? "The form already has these details. Nothing was changed."
            : null),
    )
    return found
  }

  /** Free AI for what is still empty. Not for money sections, not for anything that may be a bank message, not for a blurred picture. */
  async function askRest(from: string, found: Values, request: AbortController) {
    if (!rule.ai || from.length < MIN_FOR_AI || looksLikeBankMessage(from)) return
    const { choices } = latest.current
    const missing = Object.keys(rule.ai.fields).filter(
      (k) => !trimmed(found[k]) && isFree(k) && (!rule.ai!.fields[k].choice || choices[k]?.length),
    )
    if (!missing.length) return
    setAsking(true)
    // No answer is no problem: the local reading is already in the form.
    const answer = (await fetch("/api/drop-to-fill/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        section: id,
        text: from.slice(0, MAX_TEXT),
        missing,
        choices: Object.fromEntries(missing.filter((k) => choices[k]).map((k) => [k, choices[k].map((c) => c.label).slice(0, 200)])),
      }),
      signal: request.signal,
    })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)) as { fields: Record<string, string>; check: string[] } | null
    if (request.signal.aborted) return
    setAsking(false)
    if (!answer) return
    const values = Object.fromEntries(Object.entries(answer.fields).map(([k, v]) => [k, choices[k] ? optionFor(choices[k], v)?.value : v]))
    if (write(values, answer.check)) setNote(null)
  }

  async function takeText(typed: string) {
    stop()
    setText(typed)
    setError(null)
    setSheet(null)
    const message = typed.trim()
    if (!message) {
      write({}, [], true)
      return setNote(null)
    }
    const request = new AbortController()
    job.current = request
    const reading = latest.current.read({ text: message })
    const found = await reading
    if (request.signal.aborted) return
    await show(found)
    pause.current = setTimeout(() => void askRest(message, found.values, request), PAUSE_MS)
  }

  async function takeFile(file: File) {
    stop()
    setText("")
    setError(null)
    setNote(null)
    setSheet(null)
    const kind = kindOfFile(file)
    if (!kind || !rule.files.includes(kind)) return setError(`This type of file can't be used here. ${kindsText(id)} only.`)
    const most = kind === "image" ? MAX_PICTURE_BYTES : MAX_FILE_BYTES
    if (!file.size) return setError("This file is empty.")
    if (file.size > most) return setError(`This file is larger than ${mb(most)}. Please use a smaller file, or fill the form.`)
    const request = new AbortController()
    job.current = request
    let late = false
    const limit = (ms: number) =>
      setTimeout(() => {
        late = true
        request.abort()
      }, ms)
    let timer = limit(kind === "image" ? PICTURE_TIMEOUT_MS : FILE_TIMEOUT_MS)
    setBusy(`Reading ${file.name}`)
    try {
      let answer: ReadAnswer | null = null
      if (kind !== "image") {
        const body = new FormData()
        body.append("file", file)
        const res = await fetch(`/api/drop-to-fill/read?section=${id}`, { method: "POST", body, signal: request.signal })
        const reply = (await res.json().catch(() => null)) as (ReadAnswer & { error?: string }) | null
        if (!res.ok || !reply) throw new Refused(reply?.error ?? COULD_NOT_READ)
        answer = reply
      }
      if (answer && "sheet" in answer) return void (await takeSheet(answer.sheet, file))
      if (answer && "text" in answer) {
        const found = await show(latest.current.read({ text: answer.text }))
        return void askRest(answer.text, found.values, request)
      }
      clearTimeout(timer)
      timer = limit(PICTURE_TIMEOUT_MS)
      setBusy(kind === "image" ? "Reading the picture" : "Reading the scanned pages")
      const { readPicture, readScan } = await import("@/lib/drop-to-fill/read-picture")
      const { text: seen, confidence } = await (kind === "image" ? readPicture : readScan)(file, request.signal)
      if (confidence < POOR_PICTURE || (seen.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < 8) throw new Refused(COULD_NOT_READ)
      const unclear = confidence < CLEAR_PICTURE
      const found = await show(latest.current.read({ text: seen, picture: true }), { unclear })
      if (!unclear) void askRest(seen, found.values, request)
    } catch (e) {
      if (request.signal.aborted && !late) return
      setError(e instanceof Refused ? e.message : COULD_NOT_READ)
    } finally {
      clearTimeout(timer)
      if (job.current === request) setBusy(null)
    }
  }

  async function takeSheet(data: Sheet, file: File) {
    if (rule.wholeSheet && latest.current.readSheet) return show(latest.current.readSheet(data))
    if (data.rows.length === 1) return takeRow(data, 0)
    write({}, [], true)
    setSheet({ data, file, row: "" })
  }
  async function takeRow(data: Sheet, index: number) {
    const row = data.rows[index]
    const known = rowValues(id, data, row, latest.current.choices)
    const read = await latest.current.read({ text: rowText(data, row) })
    // The row's own text is no note: every cell of it is in the form or was left out on purpose.
    const rest = { ...read.values, notes: undefined }
    return show({ ...read, values: { ...rest, ...known }, check: read.check?.filter((k) => !(k in known)) })
  }

  const take = useEffectEvent((what: File | string) => void (typeof what === "string" ? takeText(what.slice(0, MAX_TEXT)) : takeFile(what)))
  const nextWaiting = useEffectEvent(() => waiting?.() ?? null)
  useEffect(() => {
    // After a tick: a development double mount would otherwise stop the reading it just started.
    const timer = setTimeout(() => {
      const file = nextWaiting()
      if (file) take(file)
    })
    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    const me = Symbol()
    boxes.push(me)
    const onPaste = (e: ClipboardEvent) => {
      const box = root.current
      if (boxes.at(-1) !== me || !box?.checkVisibility() || e.defaultPrevented || !e.clipboardData) return
      const target = e.target instanceof Element ? e.target : null
      if (target && box.contains(target) && !e.clipboardData.files.length) return
      const field = target?.closest<HTMLElement>("input, textarea, [contenteditable]")
      if (field && !(box.closest("form") ?? box).contains(field)) return
      const file = e.clipboardData.files[0]
      const pasted = e.clipboardData.getData("text/plain").trim()
      // Text goes into the field the cursor is in, unless it is plainly a whole message in a one-line field.
      if (
        field &&
        !file &&
        !(
          field instanceof HTMLInputElement &&
          field.maxLength > 0 &&
          (pasted.length > field.maxLength || (field.maxLength <= 180 && pasted.includes("\n")))
        )
      )
        return
      if (!file && !pasted) return
      e.preventDefault()
      e.stopPropagation()
      take(file ?? pasted)
    }
    document.addEventListener("paste", onPaste, true)
    return () => {
      boxes.splice(boxes.indexOf(me), 1)
      document.removeEventListener("paste", onPaste, true)
    }
  }, [])

  const filled = Object.keys(rule.labels).filter((k) => wrote[k] && trimmed(current[k]) === wrote[k])
  const some = Object.keys(wrote).some((k) => wrote[k] && trimmed(current[k]) === wrote[k])
  const pick = (files: File[]) => files[0] && void takeFile(files[0])

  return (
    // data-form-field: what is dropped or pasted here is not a value of the form, so it does not count as unsaved typing.
    <div ref={root} data-form-field="" data-testid="drop-to-fill" className={cn("min-w-0", className)}>
      <FileInput
        accept={acceptOf(id)}
        value={[]}
        onValueChange={pick}
        onReject={() => setError(`This type of file can't be used here. ${kindsText(id)} only.`)}
        announcement={() => null}
      >
        <FileInputDropzone
          aria-label={rule.title}
          aria-busy={!!busy}
          className={cn(
            "grid gap-3 rounded-2xl border-2 border-dashed border-primary/35 bg-primary/5 transition-colors data-drag-accept:border-primary data-drag-accept:bg-primary/15 data-drag-reject:border-destructive data-drag-reject:bg-destructive/5",
            compact ? "p-3" : "p-4 sm:p-5",
          )}
        >
          <div className="flex flex-wrap items-center gap-3">
            <span
              className={cn("grid shrink-0 place-items-center rounded-full bg-primary/10 text-primary", compact ? "size-9" : "size-11")}
            >
              {busy ? (
                <LoaderCircleIcon aria-hidden className="size-5 animate-spin motion-reduce:animate-none" />
              ) : (
                <FileUpIcon aria-hidden className="size-5" />
              )}
            </span>
            <div className="min-w-0 flex-1 basis-40">
              <p className={cn("font-medium break-words", !compact && "text-base")}>{busy ? <Working what={busy} /> : rule.title}</p>
              <p className="text-caption text-muted-foreground">
                {busy ? "You can type in the form meanwhile." : `${kindsText(id)}. The file is not kept.`}
              </p>
            </div>
            <div className="flex flex-wrap gap-2 max-sm:w-full">
              {busy ? (
                <Button type="button" variant="outline" size="sm" className="max-sm:min-h-11 max-sm:flex-1" onClick={stop}>
                  Cancel
                </Button>
              ) : (
                <>
                  <FileInputTrigger
                    render={<Button type="button" variant="outline" size="sm" className="bg-card max-sm:min-h-11 max-sm:flex-1" />}
                  >
                    Choose file
                  </FileInputTrigger>
                  {rule.files.includes("image") && (
                    <FileInput accept="image/*" capture="environment" value={[]} onValueChange={pick} announcement={() => null}>
                      <FileInputTrigger
                        render={
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="hidden bg-card max-sm:min-h-11 max-sm:flex-1 pointer-coarse:inline-flex"
                          />
                        }
                      >
                        <CameraIcon aria-hidden />
                        Take photo
                      </FileInputTrigger>
                    </FileInput>
                  )}
                </>
              )}
            </div>
          </div>
          <Textarea
            id={textId}
            aria-label={rule.paste}
            autoFocus={autoFocus}
            rows={text ? 4 : 1}
            value={text}
            maxLength={MAX_TEXT}
            placeholder={`${rule.paste}…`}
            onValueChange={(v) => void takeText(v)}
            className={cn(controlClass, "h-auto min-h-11 resize-y bg-card py-2.5 max-sm:placeholder-shown:min-h-18 sm:h-auto sm:min-h-10")}
          />
        </FileInputDropzone>
      </FileInput>

      {sheet && (
        <div className="mt-2 grid gap-3 rounded-xl border border-border bg-card p-3">
          <p className="font-medium">This file has {sheet.data.total} rows.</p>
          {sheet.data.bulk && (
            <Button
              type="button"
              className="justify-self-start"
              onClick={() => {
                handOver("import", sheet.file)
                router.push(`/dashboard/imports?type=${rule.sheet!.type}`)
              }}
            >
              Add all {sheet.data.total} with Excel import
            </Button>
          )}
          <div className="grid gap-1.5">
            <p className="text-body-sm">{sheet.data.bulk ? "Or fill this form from one row:" : "Which row is this form for?"}</p>
            <AppDropdown
              aria-label="Row to fill the form from"
              placeholder="Choose a row"
              value={sheet.row}
              onChange={(row) => {
                setSheet({ ...sheet, row })
                void takeRow(sheet.data, Number(row))
              }}
              options={sheet.data.rows.map((row, i) => ({ value: String(i), label: rowName(sheet.data, row) }))}
            />
            {sheet.data.total > sheet.data.rows.length && (
              <p className="text-caption text-muted-foreground">Only the first {sheet.data.rows.length} rows are in this list.</p>
            )}
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-2 flex items-start gap-1.5 text-body-sm text-destructive">
          <AlertCircleIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}
      <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm text-muted-foreground not-empty:mt-2">
        {note && <span>{note}</span>}
        {filled.length > 0 && (
          <span>
            <span className="font-medium text-foreground">{`Filled in: ${filled.map((k) => rule.labels[k]).join(", ")}.`}</span>
            {" Check it, then save."}
          </span>
        )}
        {asking && (
          <span className="inline-flex items-center gap-1">
            <LoaderCircleIcon aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />
            Looking for the rest…
          </span>
        )}
        {some && (
          <button
            type="button"
            onClick={clear}
            className="rounded-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/45"
          >
            Clear auto-fill
          </button>
        )}
      </div>
    </div>
  )
}

function Working({ what }: { what: string }) {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const started = Date.now()
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [])
  return (
    <>
      {what}… {seconds > 0 && <span className="tabular-nums">{seconds}s</span>}
    </>
  )
}
