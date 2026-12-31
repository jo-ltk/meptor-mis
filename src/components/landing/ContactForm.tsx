"use client"

import { useRef, useState } from "react"
import type { FormEvent } from "react"
import { Button } from "@ui-sdk/react/button"
import { Field, FieldError, FieldLabel } from "@ui-sdk/react/field"
import { Input } from "@ui-sdk/react/input"
import { Textarea } from "@ui-sdk/react/textarea"
import { Icon } from "@/components/site-ui/Icon"
import { EMAIL_HINT, isEmail } from "@/lib/validation"
import { timeoutSignal } from "@/lib/request-timeout"

type Fields = { name: string; email: string; company: string; msg: string }
const EMPTY: Fields = { name: "", email: "", company: "", msg: "" }

/**
 * Contact page form. It posts to the same endpoint as Request a Demo (/api/demo-request) with intent "contact", so the
 * message is stored, rate limited and e-mailed to the Meptor team exactly like a demo request.
 */
export function ContactForm() {
  const [f, setF] = useState<Fields>(EMPTY)
  const [errs, setErrs] = useState({ name: "", email: "", msg: "" })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [done, setDone] = useState<null | { first: string; sent: boolean }>(null)
  const submissionId = useRef("")

  const set = (k: keyof Fields) => (v: string) => {
    setF((s) => ({ ...s, [k]: v }))
    if (k in errs) setErrs((s) => ({ ...s, [k]: "" }))
  }

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const next = {
      name: f.name.trim() ? "" : "Enter your name.",
      email: isEmail(f.email) ? "" : EMAIL_HINT,
      msg: f.msg.trim() ? "" : "Write your message.",
    }
    setErrs(next)
    setError("")
    if (next.name || next.email || next.msg) return
    const website = (e.currentTarget.elements.namedItem("website") as HTMLInputElement | null)?.value ?? ""
    setBusy(true)
    try {
      submissionId.current ||= crypto.randomUUID()
      const res = await fetch("/api/demo-request", {
        method: "POST",
        signal: timeoutSignal(30_000).signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ submissionId: submissionId.current, intent: "contact", ...f, website }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; emailStatus?: string; error?: string }
      if (!res.ok || !data.ok) {
        setError(data.error ?? "We could not send your message. Please try again.")
        return
      }
      setDone({ first: f.name.trim().split(/\s+/)[0] || "there", sent: data.emailStatus === "sent" })
    } catch {
      setError("We could not reach the server. Check your connection and try again.")
    } finally {
      setBusy(false)
    }
  }

  if (done) {
    return (
      <div className="form done done-confirmed" role="status" style={{ width: "100%" }}>
        <span className="done-tick">
          <Icon name="check" size={28} />
        </span>
        <h2 className="form-h" style={{ fontSize: "clamp(28px, 4vw, 40px)" }}>
          Thanks, {done.first}.
        </h2>
        <p className="form-sub">
          {done.sent
            ? "Your message is saved and our team has been notified. We will reply to the email you gave."
            : "Your message is saved. We will reply to the email you gave."}
        </p>
        <Button
          className="mp-btn mp-btn--ghost mp-btn--plain"
          type="button"
          onClick={() => {
            setDone(null)
            submissionId.current = ""
            setF(EMPTY)
          }}
        >
          Send another message
        </Button>
      </div>
    )
  }

  const text = (name: "name" | "email" | "company", label: React.ReactNode, props: React.ComponentProps<typeof Input>) => {
    const err = name === "company" ? "" : errs[name]
    return (
      <Field name={name} className="field" invalid={err ? true : undefined}>
        <FieldLabel>{label}</FieldLabel>
        <div className="input">
          <Input value={f[name]} onValueChange={set(name)} {...props} />
        </div>
        {err && (
          <FieldError match className="fmsg">
            {err}
          </FieldError>
        )}
      </Field>
    )
  }
  const optional = <span style={{ color: "var(--ink-600)", fontWeight: 400 }}>(optional)</span>

  return (
    <form className="form form-wide" onSubmit={submit} aria-label="Contact Meptor" noValidate style={{ width: "100%", maxWidth: 560 }}>
      <div className="grid2">
        {text("name", "Full name", { type: "text", autoComplete: "name", maxLength: 120 })}
        {text("email", "Work email", { type: "text", autoComplete: "email", maxLength: 200, placeholder: "name@yourcompany.com" })}
      </div>
      {text("company", <>Company {optional}</>, { type: "text", autoComplete: "organization", maxLength: 160 })}
      <Field name="msg" className="field" invalid={errs.msg ? true : undefined}>
        <FieldLabel>Message</FieldLabel>
        <Textarea value={f.msg} onValueChange={set("msg")} maxLength={1900} rows={5} />
        {errs.msg && (
          <FieldError match className="fmsg">
            {errs.msg}
          </FieldError>
        )}
      </Field>
      <div className="form-honeypot" aria-hidden="true">
        <label htmlFor="contact-website">Website</label>
        <input id="contact-website" name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>
      <Button
        className="mp-btn mp-btn--primary submit"
        type="submit"
        disabled={busy}
        style={{ justifyContent: "space-between", paddingLeft: 24 }}
      >
        <span>{busy ? "Sending" : "Send message"}</span>
        <span className="mp-disc">
          <Icon name="arrow-up-right" />
        </span>
      </Button>
      {error && (
        <p className="status info" role="alert">
          {error}
        </p>
      )}
      <p className="form-sub" style={{ fontSize: 14 }}>
        We use these details only to reply to your message.
      </p>
    </form>
  )
}
