"use client"

/**
 * "Auto-fill from CV" for the candidate form (create page and the candidate edit popup). Must sit inside <ValidatedForm>.
 *
 * Staff drop or choose a CV (PDF, DOC, DOCX); the server reads it and the AI suggests values. Nothing reaches the form
 * until staff check every value in the verify popup and press "Apply to form"; nothing is saved until they submit the
 * form as usual. Any failure shows a message and leaves the form as it was.
 */
import { useEffect, useRef, useState } from "react"
import { AlertCircleIcon, FileTextIcon, LoaderCircleIcon, SparklesIcon, UploadIcon, XIcon } from "lucide-react"
import { toast } from "sonner"
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@ui-sdk/react/dialog"
import { Button } from "@/components/ui/button"
import { controlClass, textareaClass } from "@/components/ui/control"
import { useFormFill, useFormValue } from "@/components/form/form-kit"
import {
  CV_ACCEPT,
  CV_FIELD_LABELS,
  CV_FIELD_MAX,
  CV_FIELDS,
  CV_MAX_BYTES,
  cvBlockingFields,
  cvFieldCounts,
  cvFieldCountText,
  cvFieldProblem,
  type CvConfidence,
  type CvExtraction,
  type CvFieldKey,
} from "@/lib/cv-autofill/fields"
import { cn } from "@/lib/utils"
import { DroppedCv } from "./cv-drop"

export type CvAutofillAvailability = { enabled: true } | { enabled: false; reason: string }

const BY_HAND = "You can still fill in the details by hand."

/** Checks in the browser before anything is sent (the server checks again, by file signature). */
function fileProblem(file: File) {
  if (!/\.(pdf|docx?)$/i.test(file.name))
    return "Only PDF or DOCX files can be used for auto-fill. Old DOC files: save as PDF or DOCX first."
  if (file.size === 0) return "The file is empty."
  if (file.size > CV_MAX_BYTES) return `The CV is larger than ${CV_MAX_BYTES / 1024 / 1024} MB. Please use a smaller file. ${BY_HAND}`
  return null
}

export function CvAutofill({ availability, className }: { availability: CvAutofillAvailability; className?: string }) {
  const fill = useFormFill()
  const currentNotes = useFormValue("notes")
  const inputRef = useRef<HTMLInputElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  const [dragging, setDragging] = useState(false)
  const [busyFile, setBusyFile] = useState<string | null>(null)
  const [stage, setStage] = useState<string>("Reading the CV…")
  const [aiPending, setAiPending] = useState(false)
  const touchedRef = useRef<Set<CvFieldKey>>(new Set())
  const [busySeconds, setBusySeconds] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<CvExtraction | null>(null)
  const [draft, setDraft] = useState<Record<CvFieldKey, string>>({ name: "", phone: "", email: "", jobRole: "", location: "", notes: "" })

  useEffect(() => () => abortRef.current?.abort(), [])

  if (!availability.enabled) {
    return (
      <div
        className={cn(
          "flex items-start gap-3 rounded-2xl border border-dashed border-border bg-muted/40 px-4 py-3 text-body-sm",
          className,
        )}
      >
        <SparklesIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <p className="text-muted-foreground">
          <span className="font-medium text-foreground">Auto-fill from CV is unavailable.</span> {availability.reason}
        </p>
      </div>
    )
  }

  async function read(file: File) {
    const problem = fileProblem(file)
    setError(problem)
    if (problem) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setBusyFile(file.name)
    setBusySeconds(0)
    const started = Date.now()
    const ticker = setInterval(() => setBusySeconds(Math.floor((Date.now() - started) / 1000)), 1000)
    // AI extraction can hang on a slow free model: stop after 55s with a clear message instead of spinning forever.
    const timeout = setTimeout(() => controller.abort(), 20_000)
    setStage("Reading the CV…")
    setAiPending(false)
    touchedRef.current = new Set()
    try {
      const body = new FormData()
      body.append("file", file)
      const res = await fetch("/api/candidates/extract-cv", {
        method: "POST",
        body,
        signal: controller.signal,
        headers: { Accept: "application/x-ndjson" },
      })
      if (!res.ok || !res.body) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null
        setError(data?.error ?? `The CV could not be read. ${BY_HAND}`)
        return
      }
      // NDJSON progress: instant fields open the verify popup straight away; the AI
      // top-up (only for missing fields) merges in when it lands, without overwriting
      // anything staff have already edited.
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
      let buffer = ""
      let sawResult = false
      const handle = (line: string) => {
        if (!line.trim()) return
        const msg = JSON.parse(line) as { stage: string; result?: CvExtraction; error?: string }
        if (msg.stage === "error") throw new Error(msg.error ?? `The CV could not be read. ${BY_HAND}`)
        if (msg.stage === "ai") {
          setStage("Checking the missing details…")
          setAiPending(true)
        }
        if (msg.result && (msg.stage === "instant" || msg.stage === "done")) {
          sawResult = true
          const data = msg.result
          setDraft(
            (d) =>
              Object.fromEntries(CV_FIELDS.map((k) => [k, touchedRef.current.has(k) ? d[k] : (data.fields[k] ?? "")])) as Record<
                CvFieldKey,
                string
              >,
          )
          setResult(data)
          if (msg.stage === "done") setAiPending(false)
        }
      }
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += value
        let nl: number
        while ((nl = buffer.indexOf("\n")) >= 0) {
          handle(buffer.slice(0, nl))
          buffer = buffer.slice(nl + 1)
        }
      }
      if (buffer.trim()) handle(buffer)
      if (!sawResult) setError(`The CV could not be read. ${BY_HAND}`)
    } catch (e) {
      setAiPending(false)
      if (e instanceof Error && e.message && !controller.signal.aborted) setError(e.message)
      else if (Date.now() - started >= 20_000)
        setError(`The AI took too long to read this CV. Please try again, or fill in the details by hand.`)
      else if (!controller.signal.aborted) setError(`The CV could not be sent. Check your connection and try again. ${BY_HAND}`)
    } finally {
      clearInterval(ticker)
      clearTimeout(timeout)
      if (abortRef.current === controller) {
        abortRef.current = null
        setBusyFile(null)
      }
    }
  }

  function apply() {
    if (cvBlockingFields(draft).length) return
    const values: Record<string, string> = {}
    for (const key of CV_FIELDS) {
      const v = draft[key].trim().slice(0, CV_FIELD_MAX[key])
      if (!v) continue // an empty suggestion never clears what is already in the form
      if (key === "notes") {
        const existing = currentNotes?.trim() ?? ""
        values.notes = existing && !existing.includes(v) ? `${existing}\n\n${v}`.slice(0, CV_FIELD_MAX.notes) : v
      } else values[key] = v
    }
    fill(values)
    setResult(null)
    toast.success("Details added to the form.", { description: "Check them, then save the candidate as usual." })
  }

  const busy = busyFile !== null
  const counts = result ? cvFieldCounts(draft, result) : { filled: 0, confident: 0, toCheck: 0 }
  const blocking = cvBlockingFields(draft)

  return (
    <div className={className}>
      <DroppedCv onFile={(file) => void read(file)} />
      <div
        onDragOver={(e) => {
          if (busy) return
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          const file = e.dataTransfer.files[0]
          if (file && !busy) void read(file)
        }}
        aria-busy={busy}
        className={cn(
          "grid gap-3 rounded-2xl border border-dashed border-border bg-card p-4 transition-colors sm:flex sm:items-center sm:justify-between",
          dragging && "border-primary bg-primary/5",
        )}
      >
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
            {busy ? <LoaderCircleIcon aria-hidden className="size-4 animate-spin" /> : <SparklesIcon aria-hidden className="size-4" />}
          </span>
          <div className="min-w-0">
            <p className="text-label font-medium">{busy ? `${stage} ${busySeconds}s` : "Drop the CV here ✨"}</p>
            <p className="text-caption text-muted-foreground">
              {busy ? (
                <span className="inline-flex max-w-full items-center gap-1">
                  <FileTextIcon aria-hidden className="size-3.5 shrink-0" />
                  <span className="truncate">{busyFile}</span>
                  {busySeconds >= 5 && <span>· nearly there</span>}
                </span>
              ) : (
                <>PDF or DOCX, up to {CV_MAX_BYTES / 1024 / 1024} MB. You check before it&apos;s used.</>
              )}
            </p>
            <p className="mt-1 text-caption text-muted-foreground">Reads instantly. File isn&apos;t stored.</p>
          </div>
        </div>
        <div className="flex shrink-0 gap-2">
          {busy && (
            <Button type="button" variant="ghost" size="sm" onClick={() => abortRef.current?.abort()}>
              Cancel
            </Button>
          )}
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => inputRef.current?.click()}>
            <UploadIcon aria-hidden />
            Choose CV
          </Button>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept={CV_ACCEPT}
          hidden
          aria-label="Choose a CV file"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ""
            if (file) void read(file)
          }}
        />
      </div>
      {error && (
        <p role="alert" className="mt-2 flex items-start gap-1.5 text-caption text-destructive">
          <AlertCircleIcon aria-hidden className="mt-px size-3.5 shrink-0" />
          <span>{error}</span>
        </p>
      )}

      <Dialog open={!!result} onOpenChange={(o) => !o && setResult(null)}>
        <DialogBackdrop className="fixed inset-0 z-[60] bg-foreground/30 transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none" />
        <DialogContent
          className={cn(
            "fixed top-1/2 left-1/2 z-[60] m-0 flex max-h-[calc(100dvh-1rem)] w-[min(640px,calc(100vw-1rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-border bg-card p-0 text-card-foreground shadow-pop sm:max-h-[min(820px,calc(100dvh-2rem))]",
            "transition-[opacity,scale] duration-200 data-ending-style:scale-96 data-ending-style:opacity-0 data-starting-style:scale-96 data-starting-style:opacity-0 motion-reduce:transition-none",
          )}
        >
          <div className="flex items-start gap-3 border-b border-border px-5 pt-4 pb-3">
            <div className="min-w-0 flex-1">
              <DialogTitle className="text-section-title">Check the details from the CV</DialogTitle>
              <DialogDescription className="mt-0.5 text-body-sm text-muted-foreground">
                <span className="inline-flex max-w-full items-center gap-1">
                  <FileTextIcon aria-hidden className="size-3.5 shrink-0" />
                  <span className="truncate">{result?.sourceName}</span>
                </span>
                <br />
                Suggestions from the CV – edit anything that is wrong. Empty fields are left as they are in the form.
              </DialogDescription>
            </div>
            <DialogClose render={<Button type="button" variant="ghost" size="icon" aria-label="Close" />}>
              <XIcon />
            </DialogClose>
          </div>
          <div className="grid gap-3 overflow-y-auto px-5 py-4">
            {result &&
              CV_FIELDS.map((key) => (
                <VerifyField
                  key={key}
                  field={key}
                  value={draft[key]}
                  confidence={draft[key].trim() ? (result.fields[key] === draft[key] ? result.confidence[key] : "high") : "missing"}
                  onChange={(v) => {
                    touchedRef.current.add(key)
                    setDraft((d) => ({ ...d, [key]: v }))
                  }}
                />
              ))}
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-border px-5 py-3">
            <p className="text-caption text-muted-foreground">
              {cvFieldCountText(counts)}
              {blocking.length ? (
                <span className="text-destructive">
                  {" "}
                  Correct or clear {blocking.map((k) => CV_FIELD_LABELS[k].toLowerCase()).join(" and ")} to apply.
                </span>
              ) : aiPending ? (
                " Checking the missing details…"
              ) : (
                " Nothing is saved until you save the candidate."
              )}
            </p>
            <div className="ms-auto flex gap-2">
              <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
              <Button
                type="button"
                onClick={apply}
                disabled={!counts.filled || blocking.length > 0}
                title={blocking.length ? "Fix the highlighted field first" : undefined}
              >
                Apply to form
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function VerifyField({
  field,
  value,
  confidence,
  onChange,
}: {
  field: CvFieldKey
  value: string
  confidence: CvConfidence
  onChange: (v: string) => void
}) {
  const id = `cv-verify-${field}`
  const problem = cvFieldProblem(field, value)
  const flag =
    confidence === "missing"
      ? "Not found in the CV"
      : field === "notes"
        ? "Summary – check it"
        : confidence === "low"
          ? field === "name"
            ? "Guessed from the layout – check it"
            : "Not found word for word – check it"
          : null
  const props = {
    id,
    value,
    maxLength: CV_FIELD_MAX[field],
    "aria-invalid": !!problem || undefined,
    "aria-describedby": flag || problem ? `${id}-note` : undefined,
    // The popup can sit inside the candidate <form>: Enter must not submit it.
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "Enter" && field !== "notes") e.preventDefault()
    },
    className: cn(field === "notes" ? textareaClass : controlClass, flag && !problem && "border-warning/60 bg-warning-soft/40"),
  }
  return (
    <div className="grid gap-1">
      <label htmlFor={id} className="text-label">
        {CV_FIELD_LABELS[field]}
      </label>
      {field === "notes" ? (
        <textarea {...props} rows={4} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input
          {...props}
          type={field === "email" ? "email" : field === "phone" ? "tel" : "text"}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {(problem || flag) && (
        <p id={`${id}-note`} className={cn("text-caption", problem ? "text-destructive" : "text-warning")}>
          {problem ?? flag}
        </p>
      )}
    </div>
  )
}
