"use client"

import { useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, LoaderCircleIcon, PartyPopperIcon, PencilIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { AssetField } from "../admin/settings/branding/branding-editor"
import { BrandingPreview } from "../admin/settings/branding/branding-preview"
import { saveBrandingAction } from "../admin/settings/branding/actions"
import { Choice, ColourField, Section, TextField, Toggle } from "../admin/settings/branding/fields"
import { saveModulesAction } from "../admin/settings/modules/actions"
import { AssetRejectedError, validateAsset } from "@/lib/branding/assets"
import { assetUrl, brandingToInput, DEFAULT_COLOURS, type Branding, type BrandingInput } from "@/lib/branding/model"
import { moduleProblems, MODULE_IDS, MODULES, type ModuleId } from "@/lib/modules/registry"
import type { ModulesConfig } from "@/lib/modules/config"
import { BUSINESS_TYPES, companyInputSchema, COUNTRIES, LAST_STEP, ONBOARDING_STEPS, timeZoneList, type CompanyInput } from "@/lib/onboarding/model"
import { cn } from "@/lib/utils"
import { advanceOnboardingAction, completeOnboardingAction, saveCompanyAction } from "./actions"

const SELECT = "h-9 w-full rounded-md border bg-card px-3 text-body-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
type Asset = { file: File | null; url: string | null; remove: boolean }
const NO_ASSET: Asset = { file: null, url: null, remove: false }
const DONE = LAST_STEP + 1 // the completion screen

function SelectField({ label, value, onChange, options, error }: { label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; error?: string }) {
  const id = useId()
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error} className={SELECT}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
      {error && <p role="alert" className="text-caption text-destructive">{error}</p>}
    </div>
  )
}

function Stepper({ step }: { step: number }) {
  return (
    <nav aria-label="Setup progress" className="space-y-2">
      <p className="text-label text-muted-foreground">Step {Math.min(step, LAST_STEP) + 1} of {ONBOARDING_STEPS.length} · {ONBOARDING_STEPS[Math.min(step, LAST_STEP)].title}</p>
      <ol className="flex gap-1.5">
        {ONBOARDING_STEPS.map((s, i) => (
          <li key={s.key} aria-current={i === step ? "step" : undefined} className="flex-1">
            <div className={cn("h-1.5 rounded-full", i < step ? "bg-primary" : i === step ? "bg-primary/60" : "bg-border")} />
            <span className={cn("mt-1.5 hidden text-caption sm:block", i === step ? "font-medium text-foreground" : "text-muted-foreground")}>{s.title}</span>
          </li>
        ))}
      </ol>
    </nav>
  )
}

export type WizardProps = { organisationName: string; initialStep: number; company: CompanyInput; branding: Branding; modules: ModulesConfig }

export function OnboardingWizard(props: WizardProps) {
  const router = useRouter()
  const [step, setStep] = useState(Math.min(props.initialStep, LAST_STEP))
  const [furthest, setFurthest] = useState(Math.min(props.initialStep, LAST_STEP))
  const [company, setCompany] = useState(props.company)
  const [saved, setSaved] = useState(props.branding)
  const [draft, setDraft] = useState<BrandingInput>(() => brandingToInput(props.branding))
  const [logo, setLogo] = useState<Asset>(NO_ASSET)
  const [logoError, setLogoError] = useState<string>()
  const [enabled, setEnabled] = useState(props.modules.enabled)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, run] = useTransition()
  const urls = useRef<string[]>([])
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    const created = urls.current
    return () => created.forEach((u) => URL.revokeObjectURL(u))
  }, [])
  useEffect(() => heading.current?.focus(), [step])

  const setC = <K extends keyof CompanyInput>(k: K, v: CompanyInput[K]) => setCompany((c) => ({ ...c, [k]: v }))
  const setB = <S extends keyof BrandingInput>(section: S, patch: Partial<BrandingInput[S]>) => setDraft((d) => ({ ...d, [section]: { ...d[section], ...patch } }))
  const logoShown = logo.remove ? null : (logo.url ?? (saved.assets.logoKey ? assetUrl("logo", saved.assets.version) : null))
  const displayName = company.companyName.trim() || props.organisationName
  const selected = MODULE_IDS.filter((id) => enabled[id])

  /** Moves on after the server accepted the step. Failures keep the person where they are, with the message. */
  function go(to: number, work?: () => Promise<string | null>) {
    run(async () => {
      const problem = work ? await work() : null
      if (problem) return void toast.error(problem)
      if (to <= LAST_STEP && to > furthest) {
        const r = await advanceOnboardingAction(to)
        if (!r.ok) return void toast.error(r.error)
        setFurthest(r.data)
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
    setDraft(brandingToInput(r.data.branding))
    return null
  }

  /** Saves the branding draft (and a chosen logo) with the existing branding action. */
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
    const r = await saveModulesAction({ enabled })
    return r.ok ? null : r.error
  }

  async function pickLogo(file: File | undefined) {
    if (!file) return
    try {
      validateAsset("logo", new Uint8Array(await file.arrayBuffer()))
    } catch (e) {
      return setLogoError(e instanceof AssetRejectedError ? e.message : "That file could not be read.")
    }
    setLogoError(undefined)
    const url = URL.createObjectURL(file)
    urls.current.push(url)
    setLogo({ file, url, remove: false })
  }

  function complete() {
    run(async () => {
      const r = await completeOnboardingAction()
      if (!r.ok) return void toast.error(r.error)
      setStep(DONE)
      router.refresh()
    })
  }

  const back = step > 0 && step <= LAST_STEP ? <Button type="button" variant="ghost" onClick={() => setStep(step - 1)} disabled={pending}><ArrowLeftIcon data-icon="inline-start" /> Back</Button> : <span />
  const next = (label: string, to: number, work?: () => Promise<string | null>) => (
    <Button type="button" onClick={() => go(to, work)} disabled={pending}>
      {pending ? <LoaderCircleIcon className="animate-spin" data-icon="inline-start" /> : null}
      {label} {!pending && <ArrowRightIcon data-icon="inline-end" />}
    </Button>
  )
  const frame = (title: string, intro: string | null, body: ReactNode, footer: ReactNode) => (
    <div className="space-y-5">
      <div className="space-y-1">
        <h1 ref={heading} tabIndex={-1} className="text-section-title outline-none">{title}</h1>
        {intro && <p className="text-body-sm text-muted-foreground">{intro}</p>}
      </div>
      {body}
      <div className="flex items-center justify-between gap-2 border-t pt-4">{footer}</div>
    </div>
  )

  const summaryRow = (label: string, value: string, to: number) => (
    <div className="flex items-start justify-between gap-3 py-2">
      <div className="min-w-0">
        <p className="text-caption text-muted-foreground">{label}</p>
        <p className="break-words text-body-sm">{value || "Not set"}</p>
      </div>
      <Button type="button" size="sm" variant="ghost" onClick={() => setStep(to)} aria-label={`Edit ${label}`}><PencilIcon data-icon="inline-start" /> Edit</Button>
    </div>
  )

  let body: ReactNode
  if (step === DONE) {
    body = (
      <div className="space-y-5 py-4 text-center" role="status">
        <div className="mx-auto grid size-14 place-items-center rounded-full bg-secondary text-primary"><PartyPopperIcon className="size-7" aria-hidden /></div>
        <div className="space-y-1">
          <h1 ref={heading} tabIndex={-1} className="text-section-title outline-none">{displayName} is ready</h1>
          <p className="text-body-sm text-muted-foreground">Your workspace is set up with {selected.map((m) => MODULES[m].name).join(", ")}. You can change any of this later in Settings.</p>
        </div>
        <Button type="button" onClick={() => { router.replace("/dashboard"); router.refresh() }}>Go to your dashboard <ArrowRightIcon data-icon="inline-end" /></Button>
      </div>
    )
  } else if (step === 0) {
    body = frame(`Set up ${props.organisationName}`, "A few quick steps to make Meptor MIS fit your company. It takes about three minutes, and you can leave and come back.", (
      <ul className="space-y-2 text-body-sm">
        {["Your company details", "Your logo and colours", "The modules you need", "How the workspace looks"].map((t) => (
          <li key={t} className="flex items-center gap-2"><CheckIcon className="size-4 text-primary" aria-hidden /> {t}</li>
        ))}
      </ul>
    ), <>{<span />}{next("Get started", 1)}</>)
  } else if (step === 1) {
    body = frame("Company information", "Tell us about your company. Only the name, type and contact email are required.", (
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Company name" value={company.companyName} onChange={(v) => setC("companyName", v)} error={errors.companyName} maxLength={80} />
        <SelectField label="Business type" value={company.businessType} onChange={(v) => setC("businessType", v as CompanyInput["businessType"])} options={BUSINESS_TYPES.map((b) => ({ value: b, label: b }))} error={errors.businessType} />
        <TextField label="Industry (optional)" value={company.industry} onChange={(v) => setC("industry", v)} error={errors.industry} maxLength={80} />
        <TextField label="Contact email" type="email" value={company.contactEmail} onChange={(v) => setC("contactEmail", v)} error={errors.contactEmail} />
        <TextField label="Phone (optional)" type="tel" value={company.phone} onChange={(v) => setC("phone", v)} error={errors.phone} placeholder="+91 98765 43210" />
        <TextField label="Website (optional)" value={company.website} onChange={(v) => setC("website", v)} error={errors.website} placeholder="https://" />
        <div className="sm:col-span-2"><TextField label="Address (optional)" value={company.address} onChange={(v) => setC("address", v)} error={errors.address} maxLength={300} /></div>
        <SelectField label="Country" value={company.country} onChange={(v) => setC("country", v)} options={COUNTRIES.map((c) => ({ value: c.code, label: c.name }))} error={errors.country} />
        <SelectField label="Time zone" value={company.timeZone} onChange={(v) => setC("timeZone", v)} options={timeZoneList().map((z) => ({ value: z, label: z.replace(/_/g, " ") }))} error={errors.timeZone} />
      </div>
    ), <>{back}{next("Save and continue", 2, saveCompany)}</>)
  } else if (step === 2) {
    body = frame("Branding", "Optional. Add your logo and pick a main colour. You can skip this and do it later.", (
      <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,18rem)]">
        <div className="space-y-4">
          <AssetField kind="logo" label="Logo" shown={logoShown} error={logoError} onPick={pickLogo} onRemove={() => setLogo({ file: null, url: null, remove: true })} pendingChange={!!logo.file || logo.remove} />
          <TextField label="Tagline" value={draft.identity.tagline} onChange={(v) => setB("identity", { tagline: v })} maxLength={120} />
          <ColourField label="Primary colour" hint="Buttons, links, active menu item" value={draft.colours.primary} defaultValue={DEFAULT_COLOURS.primary} onChange={(v) => setB("colours", { primary: v })} />
        </div>
        <BrandingPreview input={draft} scheme="light" logoUrl={logoShown} displayName={displayName} />
      </div>
    ), <>{back}<div className="flex gap-2"><Button type="button" variant="ghost" disabled={pending} onClick={() => go(3)}>Skip</Button>{next("Save and continue", 3, saveBranding)}</div></>)
  } else if (step === 3) {
    body = frame("Business modules", "Choose what your organisation uses. Turning a module off only hides it; nothing is deleted and you can change this any time.", (
      <ul className="space-y-2" aria-label="Modules">
        {MODULE_IDS.map((id: ModuleId) => (
          <li key={id} className={cn("rounded-xl border p-3", enabled[id] ? "border-primary bg-accent/40" : "bg-card")}>
            <Toggle label={MODULES[id].name} hint={MODULES[id].description} checked={enabled[id]} onChange={(v) => setEnabled((e) => ({ ...e, [id]: v }))} />
          </li>
        ))}
        {!selected.length && <p role="alert" className="text-caption text-destructive">Choose at least one module to start with.</p>}
        <p className="text-caption text-muted-foreground">Modules do not give anyone extra permissions. Roles still decide who can do what.</p>
      </ul>
    ), <>{back}{next("Save and continue", 4, saveModules)}</>)
  } else if (step === 4) {
    body = frame("Workspace preferences", "How the workspace looks for your team by default. Everyone can still switch light or dark for themselves.", (
      <div className="space-y-4">
        <Choice name="ob-theme" legend="Theme" value={draft.theme.mode} onChange={(mode) => setB("theme", { mode })} options={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "system", label: "Match device" }]} />
        <Choice name="ob-sidebar" legend="Sidebar on sign-in" value={draft.sidebar.defaultState} onChange={(defaultState) => setB("sidebar", { defaultState })} options={[{ value: "expanded", label: "Expanded" }, { value: "collapsed", label: "Collapsed" }]} />
        <Choice name="ob-density" legend="Dashboard density" value={draft.dashboard.density} onChange={(density) => setB("dashboard", { density })} options={[{ value: "comfortable", label: "Comfortable" }, { value: "compact", label: "Compact" }]} />
      </div>
    ), <>{back}{next("Save and continue", 5, saveBranding)}</>)
  } else {
    body = frame("Review your setup", "Check everything, edit anything, then finish.", (
      <Section title={displayName}>
        <div className="divide-y">
          {summaryRow("Company", [company.businessType, company.industry].filter(Boolean).join(" · "), 1)}
          {summaryRow("Contact", [company.contactEmail, company.phone, company.website].filter(Boolean).join(" · "), 1)}
          {summaryRow("Location", [company.address, COUNTRIES.find((c) => c.code === company.country)?.name, company.timeZone].filter(Boolean).join(" · "), 1)}
          {summaryRow("Branding", `${logoShown ? "Logo added" : "No logo"} · colour ${draft.colours.primary}${draft.identity.tagline ? ` · “${draft.identity.tagline}”` : ""}`, 2)}
          {summaryRow("Modules", selected.map((m) => MODULES[m].name).join(", "), 3)}
          {summaryRow("Preferences", `${draft.theme.mode} theme · sidebar ${draft.sidebar.defaultState} · ${draft.dashboard.density} dashboard`, 4)}
        </div>
      </Section>
    ), <>{back}<Button type="button" onClick={complete} disabled={pending}>{pending && <LoaderCircleIcon className="animate-spin" data-icon="inline-start" />}Complete setup</Button></>)
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 p-4 md:py-8">
      {step <= LAST_STEP && <Stepper step={step} />}
      <div className="rounded-xl border bg-card p-4 shadow-card md:p-6">{body}</div>
    </div>
  )
}
