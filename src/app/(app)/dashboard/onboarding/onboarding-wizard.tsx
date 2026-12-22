"use client"

import { controlClass } from "@/components/ui/control"
import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { useAction } from "@/lib/use-action"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, LoaderCircleIcon, PartyPopperIcon, PencilIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { AssetField } from "../admin/settings/branding/branding-editor"
import { LogoPlacements, PresetPicker } from "../admin/settings/branding/preset-picker"
import { BrandedLoader } from "@/components/branding/branded-loader"
import { normaliseHex } from "@/lib/branding/colour"
import { applyPreset, DEFAULT_PRESET, matchPreset } from "@/lib/branding/presets"
import { BrandingPreview } from "../admin/settings/branding/branding-preview"
import { saveBrandingAction } from "../admin/settings/branding/actions"
import { Choice, ColourField, Section, TextField, Toggle } from "../admin/settings/branding/fields"
import { saveModulesAction } from "../admin/settings/modules/actions"
import { AssetRejectedError, validateAsset, type AssetKind } from "@/lib/branding/assets"
import {
  assetUrl,
  brandingToInput,
  COLOUR_KEYS,
  COLOUR_LABELS,
  DEFAULT_COLOURS,
  type Branding,
  type BrandingInput,
  type Scheme,
} from "@/lib/branding/model"
import { moduleProblems, MODULE_IDS, MODULES, partsOfModule, type ModuleId } from "@/lib/modules/registry"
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
import { cn } from "@/lib/utils"
import { TeamStepBody, TeamSummaryText, type AddedMember } from "@/components/onboarding/team-step"
import { advanceOnboardingAction, completeOnboardingAction, saveCompanyAction } from "./actions"

const SELECT = controlClass
type Asset = { file: File | null; url: string | null; remove: boolean }
const NO_ASSET: Asset = { file: null, url: null, remove: false }
const DONE = LAST_STEP + 1 // the completion screen

function SelectField({
  label,
  value,
  onChange,
  options,
  error,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  options: { value: string; label: string }[]
  error?: string
}) {
  const id = useId()
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error} className={SELECT}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {error && (
        <p role="alert" className="text-caption text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

function Stepper({ step }: { step: number }) {
  return (
    <nav aria-label="Setup progress" className="space-y-2">
      <p className="text-label text-muted-foreground">
        Step {Math.min(step, LAST_STEP) + 1} of {ONBOARDING_STEPS.length} · {ONBOARDING_STEPS[Math.min(step, LAST_STEP)].title}
      </p>
      <ol className="flex gap-1.5">
        {ONBOARDING_STEPS.map((s, i) => (
          <li key={s.key} aria-current={i === step ? "step" : undefined} className="flex-1">
            <div className={cn("h-1.5 rounded-full", i < step ? "bg-primary" : i === step ? "bg-primary/60" : "bg-border")} />
            <span
              className={cn("mt-1.5 hidden text-caption sm:block", i === step ? "font-medium text-foreground" : "text-muted-foreground")}
            >
              {s.title}
            </span>
          </li>
        ))}
      </ol>
    </nav>
  )
}

/** A new organisation still on the built-in colours starts from the Meptor Green theme; it is saved only when the person continues. */
function startingDraft(b: Branding): BrandingInput {
  const input = brandingToInput(b)
  return COLOUR_KEYS.every((k) => input.colours[k] === DEFAULT_COLOURS[k]) ? applyPreset(input, DEFAULT_PRESET) : input
}

export type WizardProps = {
  organisationName: string
  initialStep: number
  company: CompanyInput
  branding: Branding
  modules: ModulesConfig
}

export function OnboardingWizard(props: WizardProps) {
  const router = useRouter()
  const [step, setStep] = useState(Math.min(props.initialStep, LAST_STEP))
  const [furthest, setFurthest] = useState(Math.min(props.initialStep, LAST_STEP))
  const [company, setCompany] = useState(props.company)
  const [saved, setSaved] = useState(props.branding)
  const [draft, setDraft] = useState<BrandingInput>(() => startingDraft(props.branding))
  const [logo, setLogo] = useState<Asset>(NO_ASSET)
  const [favicon, setFavicon] = useState<Asset>(NO_ASSET)
  const [assetError, setAssetError] = useState<Partial<Record<AssetKind, string>>>({})
  const [scheme, setScheme] = useState<Scheme>("light")
  const [leaving, setLeaving] = useState(false)
  const [enabled, setEnabled] = useState(props.modules.enabled)
  const [parts, setParts] = useState(props.modules.parts)
  const [team, setTeam] = useState<AddedMember[]>([])
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, run] = useAction(60_000) // may carry two image files
  const urls = useRef<string[]>([])
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    const created = urls.current
    return () => created.forEach((u) => URL.revokeObjectURL(u))
  }, [])
  useEffect(() => heading.current?.focus(), [step])

  const setC = <K extends keyof CompanyInput>(k: K, v: CompanyInput[K]) => setCompany((c) => ({ ...c, [k]: v }))
  const setB = <S extends keyof BrandingInput>(section: S, patch: Partial<BrandingInput[S]>) =>
    setDraft((d) => ({ ...d, [section]: { ...d[section], ...patch } }))
  const logoShown = logo.remove ? null : (logo.url ?? (saved.assets.logoKey ? assetUrl("logo", saved.assets.version) : null))
  const faviconShown = favicon.remove ? null : (favicon.url ?? (saved.assets.faviconKey ? assetUrl("favicon", saved.assets.version) : null))
  const preset = matchPreset(draft.colours)
  // The preview keeps the last valid value of a colour while a HEX code is half-typed.
  const previewInput: BrandingInput = {
    ...draft,
    colours: Object.fromEntries(
      COLOUR_KEYS.map((k) => [k, normaliseHex(draft.colours[k]) ?? saved.colours[k]]),
    ) as BrandingInput["colours"],
  }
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
    setDraft(startingDraft(r.data.branding))
    return null
  }

  /** Saves the branding draft (and a chosen logo) with the existing branding action. */
  const saveBranding = async () => {
    const form = new FormData()
    form.set("settings", JSON.stringify(draft))
    if (logo.file) form.set("logo", logo.file)
    if (logo.remove) form.set("removeLogo", "1")
    if (favicon.file) form.set("favicon", favicon.file)
    if (favicon.remove) form.set("removeFavicon", "1")
    const r = await saveBrandingAction(form)
    if (!r.ok) return r.error
    setSaved(r.data)
    setDraft(brandingToInput(r.data))
    setLogo(NO_ASSET)
    setFavicon(NO_ASSET)
    return null
  }

  const saveModules = async () => {
    if (!selected.length) return "Choose at least one module to start with."
    const problems = moduleProblems(enabled)
    if (problems.length) return problems[0]
    const r = await saveModulesAction({ enabled, parts })
    return r.ok ? null : r.error
  }

  /** Checks the image in the browser first (type sniffed from its content, size limit); the server checks it again on save. */
  async function pickAsset(kind: AssetKind, file: File | undefined) {
    if (!file) return
    try {
      validateAsset(kind, new Uint8Array(await file.arrayBuffer()))
    } catch (e) {
      return setAssetError((s) => ({ ...s, [kind]: e instanceof AssetRejectedError ? e.message : "That file could not be read." }))
    }
    setAssetError((s) => ({ ...s, [kind]: undefined }))
    const url = URL.createObjectURL(file)
    urls.current.push(url)
    ;(kind === "logo" ? setLogo : setFavicon)({ file, url, remove: false })
  }
  const removeAsset = (kind: AssetKind) => {
    setAssetError((s) => ({ ...s, [kind]: undefined }))
    ;(kind === "logo" ? setLogo : setFavicon)({ file: null, url: null, remove: true })
  }

  function complete() {
    run(async () => {
      const r = await completeOnboardingAction()
      if (!r.ok) return void toast.error(r.error)
      setStep(DONE)
      router.refresh()
    })
  }

  const back =
    step > 0 && step <= LAST_STEP ? (
      <Button type="button" variant="ghost" onClick={() => setStep(step - 1)} disabled={pending}>
        <ArrowLeftIcon data-icon="inline-start" /> Back
      </Button>
    ) : (
      <span />
    )
  const next = (label: string, to: number, work?: () => Promise<string | null>) => (
    <Button type="button" onClick={() => go(to, work)} disabled={pending}>
      {pending ? <LoaderCircleIcon className="animate-spin" data-icon="inline-start" /> : null}
      {label} {!pending && <ArrowRightIcon data-icon="inline-end" />}
    </Button>
  )
  const frame = (title: string, intro: string | null, body: ReactNode, footer: ReactNode) => (
    <div className="space-y-5">
      <div className="space-y-1">
        <h1 ref={heading} tabIndex={-1} className="text-section-title outline-none">
          {title}
        </h1>
        {intro && <p className="text-body-sm text-muted-foreground">{intro}</p>}
      </div>
      {body}
      <div className="flex items-center justify-between gap-2 border-t pt-4">{footer}</div>
    </div>
  )

  const summaryRow = (label: string, value: ReactNode, to: number) => (
    <div className="flex items-start justify-between gap-3 py-2">
      <div className="min-w-0">
        <p className="text-caption text-muted-foreground">{label}</p>
        <p className="break-words text-body-sm">{value || "Not set"}</p>
      </div>
      <Button type="button" size="sm" variant="ghost" onClick={() => setStep(to)} aria-label={`Edit ${label}`}>
        <PencilIcon data-icon="inline-start" /> Edit
      </Button>
    </div>
  )

  let body: ReactNode
  if (step === DONE) {
    body = (
      <div className="space-y-5 py-4 text-center" role="status">
        <div className="mx-auto grid size-14 place-items-center rounded-full bg-secondary text-primary">
          <PartyPopperIcon className="size-7" aria-hidden />
        </div>
        <div className="space-y-1">
          <h1 ref={heading} tabIndex={-1} className="text-section-title outline-none">
            {displayName} is ready
          </h1>
          <p className="text-body-sm text-muted-foreground">
            Your workspace is set up with {selected.map((m) => MODULES[m].name).join(", ")}. You can change any of this later in Settings.
          </p>
        </div>
        <Button
          type="button"
          disabled={leaving}
          onClick={() => {
            setLeaving(true)
            router.replace("/dashboard")
            router.refresh()
          }}
        >
          Go to your dashboard <ArrowRightIcon data-icon="inline-end" />
        </Button>
      </div>
    )
  } else if (step === 0) {
    body = frame(
      `Set up ${props.organisationName}`,
      "A few quick steps to make Meptor MIS fit your company. It takes about three minutes, and you can leave and come back.",
      <ul className="space-y-2 text-body-sm">
        {["Your company details", "Your logo and colours", "The modules you need", "How the workspace looks", "Your team"].map((t) => (
          <li key={t} className="flex items-center gap-2">
            <CheckIcon className="size-4 text-primary" aria-hidden /> {t}
          </li>
        ))}
      </ul>,
      <>
        {<span />}
        {next("Get started", 1)}
      </>,
    )
  } else if (step === 1) {
    body = frame(
      "Company information",
      "Tell us about your company. Only the name, type and contact email are required.",
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Company name"
          value={company.companyName}
          onChange={(v) => setC("companyName", v)}
          error={errors.companyName}
          maxLength={80}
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
        />
        <TextField
          label="Phone (optional)"
          type="tel"
          value={company.phone}
          onChange={(v) => setC("phone", v)}
          error={errors.phone}
          placeholder="+91 98765 43210"
        />
        <TextField
          label="Website (optional)"
          value={company.website}
          onChange={(v) => setC("website", v)}
          error={errors.website}
          placeholder="https://"
        />
        <div className="sm:col-span-2">
          <TextField
            label="Address (optional)"
            value={company.address}
            onChange={(v) => setC("address", v)}
            error={errors.address}
            maxLength={300}
          />
        </div>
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
          options={timeZoneList().map((z) => ({ value: z, label: z.replace(/_/g, " ") }))}
          error={errors.timeZone}
        />
      </div>,
      <>
        {back}
        {next("Save and continue", 2, saveCompany)}
      </>,
    )
  } else if (step === 2) {
    body = frame(
      "Branding & appearance",
      "Make the workspace yours. Pick a colour theme, add your logo and watch the preview. Nothing is applied until you continue.",
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <div className="space-y-6">
          <section className="space-y-3" aria-labelledby="ob-theme-h">
            <div>
              <h2 id="ob-theme-h" className="text-card-title">
                Colour theme
              </h2>
              <p className="text-caption text-muted-foreground">
                Text, borders and dark-mode colours are worked out for you and stay readable.
              </p>
            </div>
            <PresetPicker selectedId={preset?.id ?? null} onSelect={(p) => setDraft((d) => applyPreset(d, p))} />
            {!preset && (
              <p role="status" className="text-caption text-muted-foreground">
                Using your own colours.
              </p>
            )}
          </section>
          <section className="space-y-3" aria-labelledby="ob-identity-h">
            <h2 id="ob-identity-h" className="text-card-title">
              Logo and identity
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <AssetField
                kind="logo"
                label="Logo"
                shown={logoShown}
                error={assetError.logo}
                onPick={(f) => pickAsset("logo", f)}
                onRemove={() => removeAsset("logo")}
                pendingChange={!!logo.file || logo.remove}
              />
              <AssetField
                kind="favicon"
                label="Favicon (browser tab icon)"
                shown={faviconShown}
                error={assetError.favicon}
                onPick={(f) => pickAsset("favicon", f)}
                onRemove={() => removeAsset("favicon")}
                pendingChange={!!favicon.file || favicon.remove}
                small
              />
            </div>
            <TextField
              label="Tagline (optional)"
              value={draft.identity.tagline}
              onChange={(v) => setB("identity", { tagline: v })}
              maxLength={120}
              placeholder="What your company does, in a line"
            />
          </section>
          <details className="group rounded-xl border bg-card p-3">
            <summary className="cursor-pointer select-none text-body-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">
              Customise colours (advanced)
            </summary>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              {COLOUR_KEYS.map((k) => (
                <ColourField
                  key={k}
                  label={COLOUR_LABELS[k].label}
                  hint={COLOUR_LABELS[k].hint}
                  value={draft.colours[k]}
                  defaultValue={(preset ?? DEFAULT_PRESET).colours[k] ?? DEFAULT_COLOURS[k]}
                  onChange={(v) => setB("colours", { [k]: v })}
                />
              ))}
            </div>
          </details>
        </div>
        <aside className="space-y-3 lg:sticky lg:top-20" aria-label="Live preview">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-card-title">Live preview</h2>
            <div role="group" aria-label="Preview mode" className="inline-flex rounded-full border bg-card p-0.5">
              {(["light", "dark"] as const).map((sc) => (
                <button
                  key={sc}
                  type="button"
                  aria-pressed={scheme === sc}
                  onClick={() => setScheme(sc)}
                  className={cn(
                    "min-h-6 rounded-full px-3 py-1 text-caption capitalize outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    scheme === sc ? "bg-primary text-primary-foreground" : "text-muted-foreground",
                  )}
                >
                  {sc}
                </button>
              ))}
            </div>
          </div>
          <BrandingPreview input={previewInput} scheme={scheme} logoUrl={logoShown} displayName={displayName} />
          <LogoPlacements logoUrl={logoShown} name={displayName} primary={normaliseHex(draft.colours.primary) ?? saved.colours.primary} />
        </aside>
      </div>,
      <>
        {back}
        <div className="flex gap-2">
          <Button type="button" variant="ghost" disabled={pending} onClick={() => go(3)}>
            Skip
          </Button>
          {next("Save and continue", 3, saveBranding)}
        </div>
      </>,
    )
  } else if (step === 3) {
    body = frame(
      "Business modules",
      "Choose what your organisation uses. Turning a module off only hides it; nothing is deleted and you can change this any time.",
      <ul className="space-y-2" aria-label="Modules">
        {MODULE_IDS.map((id: ModuleId) => (
          <li key={id} className={cn("rounded-xl border p-3", enabled[id] ? "border-primary bg-accent/40" : "bg-card")}>
            <Toggle
              label={MODULES[id].name}
              hint={MODULES[id].description}
              checked={enabled[id]}
              onChange={(v) => setEnabled((e) => ({ ...e, [id]: v }))}
            />
            {enabled[id] && partsOfModule(id).length > 0 && (
              <div className="mt-2 space-y-2 border-l pl-3">
                {partsOfModule(id).map((p) => (
                  <Toggle
                    key={p.id}
                    label={p.name}
                    hint={p.description}
                    checked={parts[p.id]}
                    onChange={(v) => setParts((s) => ({ ...s, [p.id]: v }))}
                  />
                ))}
              </div>
            )}
          </li>
        ))}
        {!selected.length && (
          <p role="alert" className="text-caption text-destructive">
            Choose at least one module to start with.
          </p>
        )}
        <p className="text-caption text-muted-foreground">
          Modules do not give anyone extra permissions. Roles still decide who can do what.
        </p>
      </ul>,
      <>
        {back}
        {next("Save and continue", 4, saveModules)}
      </>,
    )
  } else if (step === 4) {
    body = frame(
      "Workspace preferences",
      "How the workspace looks for your team by default. Everyone can still switch light or dark for themselves.",
      <div className="space-y-4">
        <Choice
          name="ob-theme"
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
          name="ob-sidebar"
          legend="Sidebar on sign-in"
          value={draft.sidebar.defaultState}
          onChange={(defaultState) => setB("sidebar", { defaultState })}
          options={[
            { value: "expanded", label: "Expanded" },
            { value: "collapsed", label: "Collapsed" },
          ]}
        />
        <Choice
          name="ob-density"
          legend="Dashboard density"
          value={draft.dashboard.density}
          onChange={(density) => setB("dashboard", { density })}
          options={[
            { value: "comfortable", label: "Comfortable" },
            { value: "compact", label: "Compact" },
          ]}
        />
      </div>,
      <>
        {back}
        {next("Save and continue", 5, saveBranding)}
      </>,
    )
  } else if (step === 5) {
    body = frame(
      "Add your team",
      "Add the administrators and employees who will use the workspace. Each person gets a temporary password and can sign in straight away. You can also do this later in Settings.",
      <TeamStepBody
        added={team}
        onAdded={(m) => setTeam((t) => [...t, m])}
        Text={TextField}
        Select={SelectField}
        AddButton={({ busy, onClick, children }) => (
          <Button type="button" variant="outline" onClick={onClick} disabled={busy}>
            {busy && <LoaderCircleIcon className="animate-spin" data-icon="inline-start" />}
            {children}
          </Button>
        )}
      />,
      <>
        {back}
        {next("Save and continue", 6)}
      </>,
    )
  } else {
    body = frame(
      "Review your setup",
      "Check everything, edit anything, then finish.",
      <Section title={displayName}>
        <div className="divide-y">
          {summaryRow("Company", [company.businessType, company.industry].filter(Boolean).join(" · "), 1)}
          {summaryRow("Contact", [company.contactEmail, company.phone, company.website].filter(Boolean).join(" · "), 1)}
          {summaryRow(
            "Location",
            [company.address, COUNTRIES.find((c) => c.code === company.country)?.name, company.timeZone].filter(Boolean).join(" · "),
            1,
          )}
          {summaryRow(
            "Branding",
            `${logoShown ? "Logo added" : "No logo"} · ${preset ? `${preset.name} theme` : `custom colours (${draft.colours.primary})`}${draft.identity.tagline ? ` · “${draft.identity.tagline}”` : ""}`,
            2,
          )}
          {summaryRow("Modules", selected.map((m) => MODULES[m].name).join(", "), 3)}
          {summaryRow(
            "Preferences",
            `${draft.theme.mode} theme · sidebar ${draft.sidebar.defaultState} · ${draft.dashboard.density} dashboard`,
            4,
          )}
          {summaryRow("Team", <TeamSummaryText />, 5)}
        </div>
      </Section>,
      <>
        {back}
        <Button type="button" onClick={complete} disabled={pending}>
          {pending && <LoaderCircleIcon className="animate-spin" data-icon="inline-start" />}Complete setup
        </Button>
      </>,
    )
  }

  if (leaving) return <BrandedLoader message="Preparing your dashboard…" logoUrl={logoShown} name={displayName} />
  return (
    <div className={cn("mx-auto w-full space-y-6 p-4 md:py-8", step === 2 ? "max-w-6xl" : "max-w-3xl")}>
      {step <= LAST_STEP && <Stepper step={step} />}
      <div className="rounded-xl border bg-card p-4 shadow-card md:p-6">{body}</div>
    </div>
  )
}
