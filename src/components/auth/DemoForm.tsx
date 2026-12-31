"use client"

import { useRef, useState } from "react"
import type { FormEvent } from "react"
import Link from "next/link"
import { Button } from "@ui-sdk/react/button"
import { Field, FieldError, FieldLabel } from "@ui-sdk/react/field"
import { Input } from "@ui-sdk/react/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@ui-sdk/react/select"
import { Tabs, TabsList, TabsTab } from "@ui-sdk/react/tabs"
import { Textarea } from "@ui-sdk/react/textarea"
import { Toggle } from "@ui-sdk/react/toggle"
import { Icon } from "@/components/site-ui/Icon"
import { siteConfig, formatInr } from "@/config/site"
import { useCurtainLink } from "@/lib/motion/curtain"
import { EMAIL_HINT, isEmail } from "@/lib/validation"
import { timeoutSignal } from "@/lib/request-timeout"

export type Intent = "demo" | "buy"
type Mods = { rec: boolean; hr: boolean; bd: boolean }

export const demoSide = (intent: Intent) => {
  const buy = intent === "buy"
  return {
    title: buy ? "Own your" : "See Meptor",
    light: buy ? "business software." : "working for you.",
    steps: [
      buy
        ? ["Your company", "Tell us who the licence is for and how many people will use it."]
        : ["All three modules", "Recruitment, HR services and business development, working together on sample data."],
      buy
        ? ["Your workspace", "How your hosted Meptor workspace will be set up for your team."]
        : ["Hosting", "How Meptor is hosted and how your data is kept private."],
      buy
        ? ["Your licence", `${formatInr(siteConfig.licencePrice)}, paid once.`]
        : ["The licence", `What the ${formatInr(siteConfig.licencePrice)} one-time licence includes.`],
    ],
  }
}

/** Side panel of the Request a Demo / Get Started screens; follows the intent chosen in the form. */
export function DemoSide({ intent }: { intent: Intent }) {
  const leave = useCurtainLink()
  const s = demoSide(intent)
  return (
    <>
      <div
        style={{ position: "relative", zIndex: 4, display: "flex", flexDirection: "column", justifyContent: "center", flex: 1, gap: 28 }}
      >
        <h2
          data-in=""
          style={{ margin: 0, maxWidth: "11ch", font: "700 clamp(40px, 4.4vw, 68px)/0.95 var(--font-display)", letterSpacing: "-0.045em" }}
        >
          {s.title} <span style={{ fontWeight: 250 }}>{s.light}</span>
        </h2>
        <ul className="expect">
          {s.steps.map(([b, small], i) => (
            <li data-in="" key={i}>
              <span>{String(i + 1).padStart(2, "0")}</span>
              <b>{b}</b>
              <small>{small}</small>
            </li>
          ))}
        </ul>
      </div>
      <div className="side-foot">
        <p>
          Already a customer?{" "}
          <Link href={siteConfig.routes.login} onClick={leave} style={{ color: "var(--signal-300)" }}>
            Login
          </Link>
        </p>
      </div>
    </>
  )
}

interface DemoFormProps {
  intent: Intent
  onIntent: (i: Intent) => void
  /** Shown under the heading, e.g. why self-serve sign-up is closed and accounts come by invitation. */
  notice?: React.ReactNode
}

/** The Request a Demo / Get Started form with its two intents, validation and thank-you state. */
export function DemoForm({ intent, onIntent, notice }: DemoFormProps) {
  const buy = intent === "buy"
  const leave = useCurtainLink()
  const [f, setF] = useState({ name: "", email: "", phone: "", company: "", size: "", msg: "" })
  const [errs, setErrs] = useState({ name: "", email: "", company: "" })
  const [mods, setMods] = useState<Mods>({ rec: true, hr: false, bd: false })
  const [busy, setBusy] = useState(false)
  const submissionId = useRef("")
  const [done, setDone] = useState<null | { emailStatus: "pending" | "sending" | "sent" | "failed"; what: string; first: string }>(null)
  const [error, setError] = useState("")

  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => {
    setF((s) => ({ ...s, [k]: e.target.value }))
    if (k in errs) setErrs((s) => ({ ...s, [k]: "" }))
  }
  const flip = (k: keyof Mods) => () => setMods((m) => ({ ...m, [k]: !m[k] }))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const next = {
      name: f.name.trim() ? "" : "Enter your name.",
      email: isEmail(f.email) ? "" : EMAIL_HINT,
      company: f.company.trim() ? "" : "Enter your company name.",
    }
    setErrs(next)
    setError("")
    if (next.name || next.email || next.company) return
    const form = e.currentTarget as HTMLFormElement
    const website = (form.elements.namedItem("website") as HTMLInputElement | null)?.value ?? ""
    setBusy(true)
    try {
      submissionId.current ||= crypto.randomUUID()
      const res = await fetch("/api/demo-request", {
        method: "POST",
        signal: timeoutSignal(30_000).signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ submissionId: submissionId.current, intent, ...f, modules: mods, website }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        emailStatus?: "pending" | "sending" | "sent" | "failed"
        error?: string
      }
      if (!res.ok || !data.ok) {
        setError(data.error ?? "We could not send your request. Please try again.")
        return
      }
      setDone({
        emailStatus: data.emailStatus ?? "pending",
        what: buy ? "licence request" : "demo request",
        first: f.name.trim().split(/\s+/)[0] || "there",
      })
    } catch {
      setError("We could not reach the server. Check your connection and try again.")
    } finally {
      setBusy(false)
    }
  }

  if (done) {
    return (
      <div className="form done done-confirmed" role="status">
        <span className="done-tick">
          <Icon name="check" size={28} />
        </span>
        <h1 className="form-h">Thanks, {done.first}.</h1>
        <p className="form-sub">
          {done.emailStatus === "sent"
            ? `Your ${done.what} is saved, and our team has been notified. We will follow up shortly.`
            : `Your ${done.what} is saved. The email notification to our team is pending, and we will follow up using the details you provided.`}
        </p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
          <Link className="mp-btn mp-btn--primary mp-btn--plain" href={siteConfig.routes.home} onClick={leave}>
            Back to the site
          </Link>
          <Button
            className="mp-btn mp-btn--ghost mp-btn--plain"
            type="button"
            onClick={() => {
              setDone(null)
              submissionId.current = ""
              setF({ name: "", email: "", phone: "", company: "", size: "", msg: "" })
            }}
          >
            Start again
          </Button>
        </div>
      </div>
    )
  }

  const text = (name: "name" | "email" | "phone" | "company", label: React.ReactNode, props: React.ComponentProps<typeof Input>) => (
    <Field name={name} className="field" invalid={name in errs && errs[name as keyof typeof errs] ? true : undefined}>
      <FieldLabel>{label}</FieldLabel>
      <div className="input">
        <Input value={f[name]} onValueChange={(v) => set(name)({ target: { value: v } })} {...props} />
      </div>
      {name in errs && errs[name as keyof typeof errs] && (
        <FieldError match className="fmsg">
          {errs[name as keyof typeof errs]}
        </FieldError>
      )}
    </Field>
  )
  const optional = <span style={{ color: "var(--ink-600)", fontWeight: 400 }}>(optional)</span>
  const sizes = [
    { value: "1-10", label: "1 to 10 people" },
    { value: "11-50", label: "11 to 50 people" },
    { value: "51-200", label: "51 to 200 people" },
    { value: "200+", label: "More than 200 people" },
  ]

  return (
    <form className="form form-wide" data-m="form" onSubmit={submit} aria-labelledby="demo-title" noValidate>
      <Tabs value={intent} onValueChange={(v) => onIntent(v === "buy" ? "buy" : "demo")}>
        <TabsList className="seg" aria-label="What would you like to do?" data-in="">
          <TabsTab value="demo">Book a demo</TabsTab>
          <TabsTab value="buy">Buy a licence</TabsTab>
        </TabsList>
      </Tabs>
      <div data-in="">
        <h1 className="form-h" id="demo-title">
          {buy ? "Get Started" : "Request a Demo"}
        </h1>
        <p className="form-sub" style={{ marginTop: 10 }}>
          {buy
            ? "Tell us about your company to start your one-time Meptor licence."
            : "Tell us about your company to arrange a walkthrough of Meptor."}
        </p>
      </div>
      {notice && (
        <p className="status info" data-in="" id="demo-form-notice">
          {notice}
        </p>
      )}
      <div className="grid2" data-in="">
        {text("name", "Full name", { type: "text", autoComplete: "name" })}
        {text("email", "Work email", { type: "text", autoComplete: "email", placeholder: "name@yourcompany.com" })}
        {text("phone", <>Phone {optional}</>, { type: "tel", autoComplete: "tel", placeholder: "+91" })}
        {text("company", "Company", { type: "text", autoComplete: "organization" })}
      </div>
      <Field name="size" className="field" data-in="">
        <FieldLabel>Team size</FieldLabel>
        <Select
          items={sizes}
          placeholder="Choose a range"
          value={f.size || null}
          onValueChange={(v) => set("size")({ target: { value: typeof v === "string" ? v : "" } })}
        >
          <SelectTrigger className="sel">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="sel-pop">
            {sizes.map((o) => (
              <SelectItem key={o.value} value={o.value} className="sel-item">
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <div className="field" data-in="">
        <span className="flabel" id="demo-mods-label">
          Modules you are interested in
        </span>
        <div className="pills" role="group" aria-labelledby="demo-mods-label">
          <Toggle className="pill" pressed={mods.rec} onPressedChange={flip("rec")}>
            <i aria-hidden="true" />
            Recruitment
          </Toggle>
          <Toggle className="pill hr" pressed={mods.hr} onPressedChange={flip("hr")}>
            <i aria-hidden="true" />
            HR Services
          </Toggle>
          <Toggle className="pill bd" pressed={mods.bd} onPressedChange={flip("bd")}>
            <i aria-hidden="true" />
            Business Development
          </Toggle>
        </div>
      </div>
      <Field name="msg" className="field" data-in="">
        <FieldLabel>Anything we should know? {optional}</FieldLabel>
        <Textarea value={f.msg} onValueChange={(v) => set("msg")({ target: { value: v } })} />
      </Field>
      <div className="form-honeypot" aria-hidden="true">
        <label htmlFor="demo-website">Website</label>
        <input id="demo-website" name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>
      <Button
        className="mp-btn mp-btn--primary submit"
        type="submit"
        data-in=""
        disabled={busy}
        style={{ justifyContent: "space-between", paddingLeft: 24 }}
      >
        <span>{busy ? "Sending" : buy ? "Request my licence" : "Send request"}</span>
        <span className="mp-disc">
          <Icon name="arrow-up-right" />
        </span>
      </Button>
      {error && (
        <p className="status info" role="alert">
          {error}
        </p>
      )}
      <p className="form-sub" data-in="" style={{ fontSize: 14 }}>
        We use these details only to reply to this request.
      </p>
    </form>
  )
}
