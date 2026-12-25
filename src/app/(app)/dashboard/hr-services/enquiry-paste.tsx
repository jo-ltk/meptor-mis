"use client"

import { useEffect, useId, useRef, useState } from "react"
import { Textarea } from "@ui-sdk/react/textarea"
import { ClipboardPasteIcon, LoaderCircleIcon } from "lucide-react"
import { useFormFill, useFormValues, type FormValues } from "@/components/form/form-kit"
import { textareaClass } from "@/components/ui/control"
import { AI_FIELDS, ENQUIRY_FIELDS, ENQUIRY_LABEL, ENQUIRY_MAX, readEnquiry, type AiField } from "@/lib/enquiry-autofill/parse"

const FIELDS = [...ENQUIRY_FIELDS, "notes"] as const
/** A pause in the typing before the AI is asked; the instant reading does not wait. */
const PAUSE_MS = 700
const MIN_FOR_AI = 25

/**
 * Paste what the company sent and the form fills itself. Must sit inside <ValidatedForm>. What somebody typed is never replaced: only
 * empty fields, and those this box filled in itself, are written.
 */
export function EnquiryPaste({ services }: { services: string[] }) {
  const id = useId()
  const fill = useFormFill()
  const values = useFormValues()
  const [text, setText] = useState("")
  const [asking, setAsking] = useState(false)
  /** What this box wrote, for the code that runs later (ref) and for the line below it (state). */
  const mine = useRef<FormValues>({})
  const [wrote, setWrote] = useState<FormValues>({})
  const current = useRef(values)
  const pending = useRef<{ timer?: ReturnType<typeof setTimeout>; request?: AbortController }>({})
  useEffect(() => {
    current.current = values
  }, [values])
  const stop = () => {
    clearTimeout(pending.current.timer)
    pending.current.request?.abort()
    pending.current = {}
  }
  useEffect(() => stop, [])

  const free = (name: string) => {
    const now = current.current[name]?.trim() ?? ""
    return !now || now === mine.current[name]
  }
  function write(found: Record<string, string | null | undefined>) {
    const next = Object.fromEntries(FIELDS.flatMap((k) => (k in found && free(k) ? [[k, found[k] ?? ""]] : [])))
    mine.current = { ...mine.current, ...next }
    setWrote(mine.current)
    fill(next)
  }

  function read(typed: string) {
    setText(typed)
    stop()
    setAsking(false)
    const message = typed.trim()
    const found = message ? readEnquiry(message, services) : Object.fromEntries(ENQUIRY_FIELDS.map((k) => [k, null]))
    write({ ...found, notes: message })
    const missing = AI_FIELDS.filter((k) => !found[k] && free(k))
    if (message.length < MIN_FOR_AI || !missing.length) return
    pending.current.timer = setTimeout(() => void askRest(message, missing), PAUSE_MS)
  }

  async function askRest(message: string, missing: AiField[]) {
    const request = new AbortController()
    pending.current.request = request
    setAsking(true)
    // No answer is no problem: the instant reading is already in the form.
    const answer = (await fetch("/api/hr-services/read-enquiry", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: message, missing, services }),
      signal: request.signal,
    })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)) as { fields?: Record<string, string> } | null
    if (request.signal.aborted) return
    setAsking(false)
    if (answer?.fields) write(answer.fields)
  }

  const isIn = (k: (typeof ENQUIRY_FIELDS)[number]) => !!values[k]?.trim()
  const filled = ENQUIRY_FIELDS.filter((k) => isIn(k) && values[k].trim() === wrote[k])
  const missing = ENQUIRY_FIELDS.filter((k) => !isIn(k))
  const names = (list: readonly (typeof ENQUIRY_FIELDS)[number][]) => list.map((k) => ENQUIRY_LABEL[k]).join(", ")

  return (
    <div className="grid gap-2 rounded-2xl border border-dashed border-primary/40 bg-primary/5 p-4">
      <label htmlFor={id} className="flex items-center gap-2 text-label font-semibold">
        <ClipboardPasteIcon aria-hidden className="size-4 text-primary" />
        Paste the enquiry
      </label>
      <Textarea
        id={id}
        autoFocus
        value={text}
        maxLength={ENQUIRY_MAX}
        rows={text ? 5 : 3}
        aria-describedby={`${id}-state`}
        placeholder="Paste the WhatsApp message, e-mail or ad form here. The form below fills itself."
        className={textareaClass}
        onChange={(e) => read(e.target.value)}
      />
      <p id={`${id}-state`} role="status" className="text-caption text-muted-foreground">
        {!text.trim() ? (
          "No message? Just type below."
        ) : (
          <>
            {filled.length > 0 && <span className="font-medium text-foreground">Filled in: {names(filled)}. </span>}
            {asking ? (
              <span className="inline-flex items-center gap-1">
                <LoaderCircleIcon aria-hidden className="size-3 animate-spin motion-reduce:animate-none" />
                Looking for the rest…
              </span>
            ) : missing.length > 0 ? (
              `Not in the message: ${names(missing)}.`
            ) : (
              "Check it and save."
            )}
          </>
        )}
      </p>
    </div>
  )
}
