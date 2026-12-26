"use client"

import { useEffect, useId, useRef, useState } from "react"
import { timeoutSignal } from "@/lib/request-timeout"
import { useAction } from "@/lib/use-action"
import type { FormEvent, ReactNode } from "react"
import { useRouter } from "next/navigation"
import { AuthShell } from "@/components/auth/AuthShell"
import { SideCopy, SidePhoto } from "@/components/auth/SideStory"
import { Icon } from "@/components/site-ui/Icon"
import { advanceOnboardingAction, completeOnboardingAction, saveCompanyAction } from "@/app/(app)/dashboard/onboarding/actions"
import { saveBrandingAction } from "@/app/(app)/dashboard/admin/settings/branding/actions"
import { saveModulesAction } from "@/app/(app)/dashboard/admin/settings/modules/actions"
import { TeamStepBody, TeamSummaryText, type AddedMember } from "@/components/onboarding/team-step"
import { LogoTheme, WorkspacePreview } from "@/components/onboarding/logo-theme"
import { AssetRejectedError, validateAsset } from "@/lib/branding/assets"
import { assetUrl, brandingToInput, COLOUR_KEYS, DEFAULT_COLOURS, type Branding, type BrandingInput } from "@/lib/branding/model"
import { applyPreset, BRAND_PRESETS, DEFAULT_PRESET, matchPreset } from "@/lib/branding/presets"
import { moduleProblems, MODULE_IDS, MODULES, PARTS, partsOfModule } from "@/lib/modules/registry"
import type { ModulesConfig } from "@/lib/modules/config"
import {
  BUSINESS_TYPES,
  companyInputSchema,
  COUNTRIES,
  LAST_STEP,
  ONBOARDING_STEPS,
  timeZoneList,
  type CompanyInput,
} from "@/lib/onboarding/model"

/*
 * Workspace set-up of the Get Started sign-up, in the look of the public site rather than the dashboard. It saves through
 * the same server actions as /dashboard/onboarding (that page stays as it is), so progress made here continues there and back.
 */

export type DemoSetupData = {
  organisationName: string
  initialStep: number
  company: CompanyInput
  branding: Branding
  modules: ModulesConfig
}

const BLURBS: Record<(typeof ONBOARDING_STEPS)[number]["key"], string> = {
  welcome: "Name your workspace.",
  company: "Your company details.",
  branding: "A colour theme, your logo and a tagline.",
  modules: "The parts of Meptor you want to use.",
  preferences: "How the workspace looks for your team.",
  team: "The administrators and employees who will use it.",
  review: "Check everything, then open your dashboard.",
}
const LABELS: Record<(typeof ONBOARDING_STEPS)[number]["key"], string> = {
  welcome: "Workspace",
  company: "Company",
  branding: "Branding",
  modules: "Modules",
  preferences: "Preferences",
  team: "Team",
  review: "Review",
}
const DONE = LAST_STEP + 1

function toSlug(v: string) {
  return v
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
}

/** A new organisation still on the built-in colours starts from the default theme; nothing is saved until the person continues. */
function startingDraft(b: Branding): BrandingInput {
  const input = brandingToInput(b)
  return COLOUR_KEYS.every((k) => input.colours[k] === DEFAULT_COLOURS[k]) ? applyPreset(input, DEFAULT_PRESET) : input
}

function SetupSide({ step }: { step: number }) {
  const done = step > LAST_STEP
  const key = done ? null : ONBOARDING_STEPS[step].key
  return (
    <>
      <SidePhoto scene={key ?? "done"} />
      <SideCopy
        scene={key ?? "done"}
        eyebrow={key ? LABELS[key] : "Setup complete"}
        count={{ at: Math.min(step + 1, ONBOARDING_STEPS.length), of: ONBOARDING_STEPS.length }}
      />
    </>
  )
}

function Progress({ step }: { step: number }) {
  const at = Math.min(step, LAST_STEP)
  return (
    <nav className="setup-progress" aria-label="Setup progress" data-in="">
      <p>
        Step {at + 1} of {ONBOARDING_STEPS.length} · {LABELS[ONBOARDING_STEPS[at].key]}
      </p>
      <ol>
        {ONBOARDING_STEPS.map((s, i) => (
          <li key={s.key} data-state={i < step ? "done" : i === step ? "now" : "next"} />
        ))}
      </ol>
    </nav>
  )
}

function TextField(p: {
  label: string
  value: string
  onChange: (v: string) => void
  error?: string
  type?: string
  placeholder?: string
  maxLength?: number
  autoComplete?: string
  wide?: boolean
}) {
  const id = useId()
  return (
    <div className={p.error ? "field is-error" : "field"} style={p.wide ? { gridColumn: "1 / -1" } : undefined}>
      <label htmlFor={id}>{p.label}</label>
      <div className="input">
        <input
          id={id}
          type={p.type ?? "text"}
          value={p.value}
          placeholder={p.placeholder}
          maxLength={p.maxLength}
          autoComplete={p.autoComplete}
          aria-invalid={p.error ? true : undefined}
          onChange={(e) => p.onChange(e.target.value)}
        />
      </div>
      {p.error && (
        <p className="fmsg" role="alert">
          {p.error}
        </p>
      )}
    </div>
  )
}

function SelectField(p: {
  label: string
  value: string
  onChange: (v: string) => void
  options: { value: string; label: string }[]
  error?: string
}) {
  const id = useId()
  return (
    <div className={p.error ? "field is-error" : "field"}>
      <label htmlFor={id}>{p.label}</label>
      <div className="input setup-select">
        <select id={id} value={p.value} onChange={(e) => p.onChange(e.target.value)} aria-invalid={p.error ? true : undefined}>
          {p.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </div>
      {p.error && (
        <p className="fmsg" role="alert">
          {p.error}
        </p>
      )}
    </div>
  )
}

function Choice<T extends string>(p: { legend: string; value: T; onChange: (v: T) => void; options: { value: T; label: string }[] }) {
  return (
    <fieldset className="setup-choice">
      <legend>{p.legend}</legend>
      <div className="pills">
        {p.options.map((o) => (
          <button key={o.value} type="button" className="pill" aria-pressed={p.value === o.value} onClick={() => p.onChange(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

function PrimaryButton({
  children,
  busy,
  ...rest
}: { children: ReactNode; busy?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button className="mp-btn setup-next" disabled={busy} {...rest}>
      <span>{children}</span>
      <span className="mp-disc">{busy ? <span className="spin" aria-hidden="true" /> : <Icon name="arrow-up-right" />}</span>
    </button>
  )
}

/** Step 1 for an account without a workspace yet: creates the (demo) organisation, then the page reloads with its data. */
function WorkspaceStep({ onCreated }: { onCreated: () => void }) {
  const [name, setName] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const id = useId()

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (name.trim().length < 2) return setError("Enter your company or workspace name.")
    setBusy(true)
    setError("")
    const limit = timeoutSignal(30_000)
    try {
      // The web address is made from the name and never shown, so if another company already has it, retry with a short unique ending.
      const base = toSlug(name) || "workspace"
      let res: Response | null = null
      let data: { error?: string } = {}
      for (let attempt = 0; attempt < 3; attempt++) {
        const slug = attempt === 0 ? base : `${base.slice(0, 50)}-${Math.random().toString(36).slice(2, 6)}`
        res = await fetch("/api/organisations", {
          method: "POST",
          signal: limit.signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: name.trim(), slug }),
        })
        data = (await res.json().catch(() => ({}))) as { error?: string }
        if (res.status !== 409) break
      }
      if (!res || !res.ok) {
        setError(data.error ?? "We could not create your workspace. Please try again.")
        setBusy(false)
        return
      }
      onCreated()
    } catch {
      // A second try after a late success would make a second workspace, so ask for a look first.
      setError(
        limit.timedOut()
          ? "The server did not answer in time. Reload the page to see whether your workspace was created, then try again if it was not."
          : "We could not reach the server. Check your connection and try again.",
      )
      setBusy(false)
    } finally {
      limit.done()
    }
  }

  return (
    <form className="form" data-m="form" onSubmit={submit} aria-labelledby="setup-title" noValidate>
      <Progress step={0} />
      <div data-in="">
        <h1 className="form-h" id="setup-title" tabIndex={-1}>
          Your workspace
        </h1>
        <p className="form-sub" style={{ marginTop: 10 }}>
          What is your company called? Setup takes about 3 minutes, and you can come back any time.
        </p>
      </div>
      <div className={error ? "field is-error" : "field"} data-in="">
        <label htmlFor={id}>Company or workspace name</label>
        <div className="input">
          <input
            id={id}
            type="text"
            autoComplete="organization"
            placeholder="Acme Consulting"
            maxLength={100}
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              setError("")
            }}
            aria-invalid={error ? true : undefined}
          />
        </div>
        {error && (
          <p className="fmsg" role="alert">
            {error}
          </p>
        )}
      </div>
      {/* Phones: the dark panel's step list is hidden, so the free space shows what comes next. */}
      <div className="setup-peek auth-phone-only" data-in="">
        <p>Coming up</p>
        <ol>
          {ONBOARDING_STEPS.slice(1).map((s, i) => (
            <li key={s.key}>
              <span aria-hidden="true">{String(i + 2).padStart(2, "0")}</span>
              <b>{LABELS[s.key]}</b>
              <small>{BLURBS[s.key]}</small>
            </li>
          ))}
        </ol>
      </div>
      <PrimaryButton type="submit" busy={busy} data-in="">
        {busy ? "Creating your workspace" : "Next"}
      </PrimaryButton>
    </form>
  )
}

type Asset = { file: File | null; url: string | null; remove: boolean }
const NO_ASSET: Asset = { file: null, url: null, remove: false }

function Wizard({ data, step, setStep: changeStep }: { data: DemoSetupData; step: number; setStep: (s: number) => void }) {
  /** Every step change clears the message of the step being left. */
  const setStep = (s: number) => {
    setProblem("")
    changeStep(s)
  }
  const [furthest, setFurthest] = useState(Math.min(data.initialStep, LAST_STEP))
  const [company, setCompany] = useState(data.company)
  const [saved, setSaved] = useState(data.branding)
  const [draft, setDraft] = useState<BrandingInput>(() => startingDraft(data.branding))
  const [logo, setLogo] = useState<Asset>(NO_ASSET)
  const [logoError, setLogoError] = useState("")
  /** Colours last built from the logo, to show that theme as the one in use. */
  const [logoColours, setLogoColours] = useState<BrandingInput["colours"] | null>(null)
  const [enabled, setEnabled] = useState(data.modules.enabled)
  const [parts, setParts] = useState(data.modules.parts)
  const [team, setTeam] = useState<AddedMember[]>([])
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState("")
  const [leaving, setLeaving] = useState(false)
  const [pending, run] = useAction(60_000) // may carry an image file
  const urls = useRef<string[]>([])
  const heading = useRef<HTMLHeadingElement>(null)
  const [zones] = useState(timeZoneList)

  useEffect(() => {
    const made = urls.current
    return () => made.forEach((u) => URL.revokeObjectURL(u))
  }, [])
  useEffect(() => {
    heading.current?.focus()
  }, [step])

  const setC = <K extends keyof CompanyInput>(k: K, v: CompanyInput[K]) => setCompany((c) => ({ ...c, [k]: v }))
  const setB = <S extends keyof BrandingInput>(section: S, patch: Partial<BrandingInput[S]>) =>
    setDraft((d) => ({ ...d, [section]: { ...d[section], ...patch } }))
  const logoShown = logo.remove ? null : (logo.url ?? (saved.assets.logoKey ? assetUrl("logo", saved.assets.version) : null))
  const preset = matchPreset(draft.colours)
  const logoThemeOn = !!logoColours && COLOUR_KEYS.every((k) => draft.colours[k] === logoColours[k])
  const displayName = company.companyName.trim() || data.organisationName
  const selected = MODULE_IDS.filter((id) => enabled[id])

  /** Moves on once the server accepted the step; the server opens steps one at a time, so each skipped one is recorded in turn. */
  function go(to: number, work?: () => Promise<string | null>) {
    run(async () => {
      setProblem("")
      const failed = work ? await work() : null
      if (failed) return setProblem(failed)
      let reached = furthest
      while (to <= LAST_STEP && reached < to) {
        const r = await advanceOnboardingAction(reached + 1)
        if (!r.ok) return setProblem(r.error)
        reached = r.data
        setFurthest(reached)
      }
      setStep(to)
    })
  }

  const saveCompany = async () => {
    const parsed = companyInputSchema.safeParse(company)
    if (!parsed.success) {
      const out: Record<string, string> = {}
      for (const i of parsed.error.issues) out[String(i.path[0])] ??= i.message
      setErrors(out)
      return "Fix the highlighted fields first."
    }
    setErrors({})
    const r = await saveCompanyAction(parsed.data)
    if (!r.ok) return r.error
    setSaved(r.data.branding)
    setDraft(startingDraft(r.data.branding))
    return null
  }

  const saveBranding = async () => {
    const form = new FormData()
    form.set("settings", JSON.stringify(draft))
    if (logo.file) form.set("logo", logo.file)
    if (logo.remove) form.set("removeLogo", "1")
    const r = await saveBrandingAction(form)
    if (!r.ok) return r.error
    setSaved(r.data)
    setDraft(brandingToInput(r.data))
    setLogo(NO_ASSET)
    return null
  }

  const saveModules = async () => {
    if (!selected.length) return "Choose at least one module to start with."
    const problems = moduleProblems(enabled)
    if (problems.length) return problems[0]
    const emptied = MODULE_IDS.find((id) => enabled[id] && partsOfModule(id).length > 0 && partsOfModule(id).every((p) => !parts[p.id]))
    if (emptied) return `Choose at least one option under ${MODULES[emptied].name}, or turn it off.`
    const r = await saveModulesAction({ enabled, parts })
    return r.ok ? null : r.error
  }

  async function pickLogo(file: File | undefined) {
    if (!file) return
    try {
      validateAsset("logo", new Uint8Array(await file.arrayBuffer()))
    } catch (e) {
      return setLogoError(e instanceof AssetRejectedError ? e.message : "That file could not be read.")
    }
    setLogoError("")
    const url = URL.createObjectURL(file)
    urls.current.push(url)
    setLogo({ file, url, remove: false })
  }

  function complete() {
    run(async () => {
      setProblem("")
      const r = await completeOnboardingAction()
      if (!r.ok) return setProblem(r.error)
      setStep(DONE)
    })
  }

  function openDashboard() {
    setLeaving(true)
    // The dashboard is a different root layout: a full page load.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- intentional full page load across root layouts
    window.location.href = "/dashboard"
  }

  const back = (
    <button type="button" className="mp-btn mp-btn--ghost mp-btn--plain" disabled={pending} onClick={() => setStep(step - 1)}>
      Back
    </button>
  )
  const frame = (title: string, intro: string, body: ReactNode, footer: ReactNode, wide = false) => (
    <div className={wide ? "form form-wide setup-form" : "form setup-form"} data-m="form">
      <Progress step={step} />
      <div data-in="">
        <h1 ref={heading} tabIndex={-1} className="form-h setup-h">
          {title}
        </h1>
        <p className="form-sub" style={{ marginTop: 10 }}>
          {intro}
        </p>
      </div>
      {body}
      {problem && (
        <p className="status info" role="alert">
          {problem}
        </p>
      )}
      <div className="setup-foot">{footer}</div>
    </div>
  )
  const next = (label: string, to: number, work?: () => Promise<string | null>) => (
    <PrimaryButton type="button" busy={pending} onClick={() => go(to, work)}>
      {pending ? "Saving" : label}
    </PrimaryButton>
  )
  const row = (label: string, value: ReactNode, to: number) => (
    <li>
      <div>
        <small>{label}</small>
        <span>{value || "Not set"}</span>
      </div>
      <button type="button" className="link-btn" onClick={() => setStep(to)} aria-label={`Edit ${label}`}>
        Edit
      </button>
    </li>
  )

  if (step >= DONE) {
    return (
      <div className="done setup-form" role="status" data-m="form">
        <div className="done-tick" data-in="">
          <Icon name="check" size={28} />
        </div>
        <h1 ref={heading} tabIndex={-1} className="form-h setup-h">
          {displayName} is ready
        </h1>
        <p className="form-sub">
          Your workspace is set up with {selected.map((m) => MODULES[m].name).join(", ")}. You can change any of this later in Settings.
        </p>
        <PrimaryButton type="button" busy={leaving} onClick={openDashboard}>
          {leaving ? "Opening your dashboard" : "Go to your dashboard"}
        </PrimaryButton>
      </div>
    )
  }

  if (step <= 1) {
    return frame(
      "Company details",
      "Tell us about your company. Only the name, type and contact email are required.",
      <div className="grid2">
        <TextField
          label="Company name"
          value={company.companyName}
          onChange={(v) => setC("companyName", v)}
          error={errors.companyName}
          maxLength={80}
          autoComplete="organization"
        />
        <SelectField
          label="Business type"
          value={company.businessType}
          onChange={(v) => setC("businessType", v as CompanyInput["businessType"])}
          options={BUSINESS_TYPES.map((b) => ({ value: b, label: b }))}
          error={errors.businessType}
        />
        <TextField
          label="Industry (optional)"
          value={company.industry}
          onChange={(v) => setC("industry", v)}
          error={errors.industry}
          maxLength={80}
        />
        <TextField
          label="Contact email"
          type="email"
          value={company.contactEmail}
          onChange={(v) => setC("contactEmail", v)}
          error={errors.contactEmail}
          autoComplete="email"
        />
        <TextField
          label="Phone (optional)"
          type="tel"
          value={company.phone}
          onChange={(v) => setC("phone", v)}
          error={errors.phone}
          placeholder="+91 98470 12345"
          autoComplete="tel"
        />
        <TextField
          label="Website (optional)"
          value={company.website}
          onChange={(v) => setC("website", v)}
          error={errors.website}
          placeholder="https://"
          autoComplete="url"
        />
        <TextField
          label="Address (optional)"
          value={company.address}
          onChange={(v) => setC("address", v)}
          error={errors.address}
          maxLength={300}
          autoComplete="street-address"
          wide
        />
        <SelectField
          label="Country"
          value={company.country}
          onChange={(v) => setC("country", v)}
          options={COUNTRIES.map((c) => ({ value: c.code, label: c.name }))}
          error={errors.country}
        />
        <SelectField
          label="Time zone"
          value={company.timeZone}
          onChange={(v) => setC("timeZone", v)}
          options={zones.map((z) => ({ value: z, label: z.replace(/_/g, " ") }))}
          error={errors.timeZone}
        />
      </div>,
      <>
        <span />
        {next("Next", 2, saveCompany)}
      </>,
      true,
    )
  }

  if (step === 2) {
    return frame(
      "Branding",
      "Upload your logo and we'll build a colour theme from it, or pick one of ours. Nothing is applied until you continue.",
      <>
        <LogoTheme
          logoUrl={logoShown}
          file={logo.file}
          companyName={displayName}
          error={logoError}
          active={logoThemeOn}
          onPick={(file) => void pickLogo(file)}
          onRemove={() => {
            setLogoError("")
            setLogo({ file: null, url: null, remove: true })
          }}
          onTheme={(colours) => {
            setLogoColours(colours)
            setDraft((d) => ({ ...d, colours, theme: { ...d.theme, brandColours: true } }))
          }}
        />
        <fieldset className="setup-choice">
          <legend>Or pick a ready-made theme</legend>
          <div className="setup-cards setup-cards--themes">
            {BRAND_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                className="setup-card"
                aria-pressed={preset?.id === p.id}
                onClick={() => setDraft((d) => applyPreset(d, p))}
              >
                <span className="setup-swatch" aria-hidden="true">
                  <i style={{ background: p.colours.primary }} />
                  <i style={{ background: p.colours.secondary }} />
                  <i style={{ background: p.colours.background }} />
                </span>
                <b>{p.name}</b>
                <small>{p.description}</small>
              </button>
            ))}
          </div>
          {!preset && !logoThemeOn && (
            <p className="form-sub" style={{ fontSize: 14 }}>
              Using your own colours.
            </p>
          )}
        </fieldset>
        <TextField
          label="Tagline (optional)"
          value={draft.identity.tagline}
          onChange={(v) => setB("identity", { tagline: v })}
          maxLength={120}
          placeholder="What your company does, in a line"
        />
        <WorkspacePreview colours={draft.colours} logoUrl={logoShown} name={displayName} tagline={draft.identity.tagline} />
      </>,
      <>
        {back}
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <button type="button" className="link-btn" disabled={pending} onClick={() => go(3)}>
            Skip
          </button>
          {next("Next", 3, saveBranding)}
        </div>
      </>,
      true,
    )
  }

  if (step === 3) {
    return frame(
      "Modules",
      "Choose what your company uses. Turning a module off only hides it; you can change this any time.",
      <>
        <ul className="setup-modules" aria-label="Modules">
          {MODULE_IDS.map((id) => {
            const subs = partsOfModule(id)
            const on = enabled[id]
            return (
              <li key={id} className="setup-group" data-on={on ? "" : undefined}>
                <button
                  type="button"
                  role="switch"
                  className="setup-group-head"
                  aria-checked={on}
                  onClick={() => setEnabled((e) => ({ ...e, [id]: !e[id] }))}
                >
                  <span>
                    <b>{MODULES[id].name}</b>
                    <small>{MODULES[id].description}</small>
                  </span>
                  <span className="setup-switch" aria-hidden="true" />
                </button>
                {on && subs.length > 0 && (
                  <div className="setup-group-body">
                    <ul className="setup-subs" aria-label={`${MODULES[id].name} options`}>
                      {subs.map((p) => (
                        <li key={p.id}>
                          <button
                            type="button"
                            className="setup-sub"
                            aria-pressed={parts[p.id]}
                            onClick={() => setParts((s) => ({ ...s, [p.id]: !s[p.id] }))}
                          >
                            <span className="cbx" aria-hidden="true" data-on={parts[p.id] ? "" : undefined}>
                              {parts[p.id] && <Icon name="check" size={12} />}
                            </span>
                            <span>
                              <b>{PARTS[p.id].name}</b>
                              <small>{PARTS[p.id].description}</small>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
        {!selected.length && (
          <p className="fmsg" role="alert">
            Choose at least one module to start with.
          </p>
        )}
      </>,
      <>
        {back}
        {next("Next", 4, saveModules)}
      </>,
      true,
    )
  }

  if (step === 4) {
    return frame(
      "Preferences",
      "How the workspace looks for your team by default. Everyone can still switch light or dark for themselves.",
      <>
        <Choice
          legend="Theme"
          value={draft.theme.mode}
          onChange={(mode) => setB("theme", { mode })}
          options={[
            { value: "light", label: "Light" },
            { value: "dark", label: "Dark" },
            { value: "system", label: "Match device" },
          ]}
        />
        <Choice
          legend="Sidebar on sign-in"
          value={draft.sidebar.defaultState}
          onChange={(defaultState) => setB("sidebar", { defaultState })}
          options={[
            { value: "expanded", label: "Expanded" },
            { value: "collapsed", label: "Collapsed" },
          ]}
        />
        <Choice
          legend="Dashboard density"
          value={draft.dashboard.density}
          onChange={(density) => setB("dashboard", { density })}
          options={[
            { value: "comfortable", label: "Comfortable" },
            { value: "compact", label: "Compact" },
          ]}
        />
      </>,
      <>
        {back}
        {next("Next", 5, saveBranding)}
      </>,
    )
  }

  if (step === 5) {
    return frame(
      "Add your team",
      "Add the administrators and employees who will use the workspace. Each person gets a temporary password and can sign in straight away. You can also do this later in Settings.",
      <TeamStepBody
        added={team}
        onAdded={(m) => setTeam((t) => [...t, m])}
        Text={TextField}
        Select={SelectField}
        AddButton={({ busy, onClick, children }) => (
          <button
            type="button"
            className="mp-btn mp-btn--ghost"
            style={{ minHeight: 52, whiteSpace: "nowrap" }}
            disabled={busy}
            onClick={onClick}
          >
            {children}
          </button>
        )}
      />,
      <>
        {back}
        {next("Next", 6)}
      </>,
      true,
    )
  }

  return frame(
    "Review",
    "Check everything, edit anything, then open your dashboard.",
    <ul className="setup-review">
      {row("Company", [displayName, company.businessType, company.industry].filter(Boolean).join(" · "), 1)}
      {row("Contact", [company.contactEmail, company.phone, company.website].filter(Boolean).join(" · "), 1)}
      {row(
        "Location",
        [company.address, COUNTRIES.find((c) => c.code === company.country)?.name, company.timeZone].filter(Boolean).join(" · "),
        1,
      )}
      {row(
        "Branding",
        `${logoShown ? "Logo added" : "No logo"} · ${preset ? `${preset.name} theme` : logoThemeOn ? "colours from your logo" : "custom colours"}${draft.identity.tagline ? ` · “${draft.identity.tagline}”` : ""}`,
        2,
      )}
      {row("Modules", selected.map((m) => MODULES[m].name).join(", "), 3)}
      {row("Preferences", `${draft.theme.mode} theme · sidebar ${draft.sidebar.defaultState} · ${draft.dashboard.density} dashboard`, 4)}
      {row("Team", <TeamSummaryText />, 5)}
    </ul>,
    <>
      {back}
      <PrimaryButton type="button" busy={pending} onClick={complete}>
        {pending ? "Finishing" : "Finish setup"}
      </PrimaryButton>
    </>,
    true,
  )
}

/** The whole set-up screen. Without a workspace yet it starts at the workspace name; otherwise where the person left off. */
export function DemoSetupFlow({ data }: { data: DemoSetupData | null }) {
  const router = useRouter()
  const [step, setStep] = useState(!data ? 0 : data.initialStep > LAST_STEP ? DONE : Math.max(1, data.initialStep))
  const waiting = !data && step > 0

  return (
    <AuthShell variant="demo" side={<SetupSide step={step} />}>
      {data ? (
        <Wizard data={data} step={step} setStep={setStep} />
      ) : waiting ? (
        <div className="form" role="status" data-m="form">
          <p className="form-sub" data-in="" style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <span className="spin" style={{ borderColor: "var(--line-strong)", borderTopColor: "var(--cobalt-500)" }} aria-hidden="true" />
            Creating your workspace…
          </p>
        </div>
      ) : (
        <WorkspaceStep
          onCreated={() => {
            setStep(1)
            router.refresh()
          }}
        />
      )}
    </AuthShell>
  )
}
