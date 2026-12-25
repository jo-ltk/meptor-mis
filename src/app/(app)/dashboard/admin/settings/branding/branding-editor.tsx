"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { useAction } from "@/lib/use-action"
import { toast } from "sonner"
import { ImageIcon, MonitorIcon, MoonIcon, RotateCcwIcon, SunIcon, Trash2Icon, UploadIcon } from "lucide-react"
import { Disclosure } from "@/components/sdk/disclosure"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { AssetRejectedError, ASSET_LIMITS, validateAsset, type AssetKind } from "@/lib/branding/assets"
import { normaliseHex } from "@/lib/branding/colour"
import {
  assetUrl,
  brandingInputSchema,
  brandingToInput,
  COLOUR_KEYS,
  COLOUR_LABELS,
  DEFAULT_BRANDING_INPUT,
  DEFAULT_COLOURS,
  type Branding,
  type BrandingInput,
  type ColourKey,
  type Scheme,
} from "@/lib/branding/model"
import { cn } from "@/lib/utils"
import { saveBrandingAction } from "./actions"
import { BrandingPreview } from "./branding-preview"
import { OwnColour } from "./own-colour"
import { PresetPicker } from "./preset-picker"
import { applyColour, applyPreset, matchPreset } from "@/lib/branding/presets"
import { Choice, ColourField, Section, TextField, Toggle } from "./fields"

type AssetDraft = { file: File | null; url: string | null; remove: boolean }
const NO_ASSET: AssetDraft = { file: null, url: null, remove: false }

/** Field errors keyed by dotted path, e.g. "colours.primary". */
function validate(draft: BrandingInput): Record<string, string> {
  const r = brandingInputSchema.safeParse(draft)
  if (r.success) return {}
  const out: Record<string, string> = {}
  for (const i of r.error.issues) out[i.path.join(".")] ??= i.message
  return out
}

export function BrandingEditor({ saved, organisationName }: { saved: Branding; organisationName: string }) {
  const [base, setBase] = useState(saved)
  const [draft, setDraft] = useState<BrandingInput>(() => brandingToInput(saved))
  const [logo, setLogo] = useState<AssetDraft>(NO_ASSET)
  const [favicon, setFavicon] = useState<AssetDraft>(NO_ASSET)
  const [assetError, setAssetError] = useState<Partial<Record<AssetKind, string>>>({})
  const [scheme, setScheme] = useState<Scheme>("light")
  const [pending, startSaving] = useAction(60_000) // may carry two image files
  const urls = useRef<string[]>([])

  useEffect(() => {
    const created = urls.current
    return () => created.forEach((u) => URL.revokeObjectURL(u))
  }, [])

  const errors = useMemo(() => validate(draft), [draft])
  // A refused image is not part of the draft (the earlier one stays), so its message must not block saving the rest.
  const hasErrors = Object.keys(errors).length > 0
  const root = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState(false)
  const baseInput = useMemo(() => brandingToInput(base), [base])
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseInput) || !!logo.file || !!favicon.file || logo.remove || favicon.remove

  // The preview shows the last valid value of each colour while a HEX is half-typed.
  const previewInput = useMemo<BrandingInput>(() => {
    const parsed = brandingInputSchema.safeParse(draft)
    if (parsed.success) return parsed.data
    const colours = { ...baseInput.colours }
    for (const k of COLOUR_KEYS) colours[k] = normaliseHex(draft.colours[k]) ?? colours[k]
    return { ...baseInput, ...draft, colours }
  }, [draft, baseInput])

  const set = <S extends keyof BrandingInput>(section: S, patch: Partial<BrandingInput[S]>) =>
    setDraft((d) => ({ ...d, [section]: { ...d[section], ...patch } }))

  const savedLogoUrl = base.assets.logoKey ? assetUrl("logo", base.assets.version) : null
  const savedFaviconUrl = base.assets.faviconKey ? assetUrl("favicon", base.assets.version) : null
  const logoShown = logo.remove ? null : (logo.url ?? savedLogoUrl)
  const faviconShown = favicon.remove ? null : (favicon.url ?? savedFaviconUrl)
  const displayName = draft.identity.companyName.trim() || organisationName

  async function pick(kind: AssetKind, file: File | undefined) {
    if (!file) return
    const setAsset = kind === "logo" ? setLogo : setFavicon
    try {
      validateAsset(kind, new Uint8Array(await file.arrayBuffer()))
    } catch (e) {
      setAssetError((s) => ({ ...s, [kind]: e instanceof AssetRejectedError ? e.message : "That file could not be read." }))
      return
    }
    setAssetError((s) => ({ ...s, [kind]: undefined }))
    const url = URL.createObjectURL(file)
    urls.current.push(url)
    setAsset({ file, url, remove: false })
  }
  function removeAsset(kind: AssetKind) {
    setAssetError((s) => ({ ...s, [kind]: undefined }))
    ;(kind === "logo" ? setLogo : setFavicon)({ file: null, url: null, remove: true })
  }

  function discard() {
    setDraft(brandingToInput(base))
    setLogo(NO_ASSET)
    setFavicon(NO_ASSET)
    setAssetError({})
  }
  function resetToDefaults() {
    setDraft(DEFAULT_BRANDING_INPUT)
    setLogo({ ...NO_ASSET, remove: !!base.assets.logoKey })
    setFavicon({ ...NO_ASSET, remove: !!base.assets.faviconKey })
    setAssetError({})
    toast.message("Defaults loaded.", { description: "Save to apply them, or Discard to go back." })
  }

  function save() {
    if (hasErrors) {
      // A field to correct may be in the closed part: it must be on screen before it can take the focus.
      if (Object.keys(errors).some((k) => !k.startsWith("identity."))) flushSync(() => setMore(true))
      const field = root.current?.querySelector<HTMLElement>('[aria-invalid="true"]')
      field?.focus({ preventScroll: true })
      field?.scrollIntoView({ block: "center", behavior: "smooth" })
      return toast.error("Fix the highlighted fields first.", { description: "Nothing was saved." })
    }
    const form = new FormData()
    form.set("settings", JSON.stringify(draft))
    if (logo.file) form.set("logo", logo.file)
    if (favicon.file) form.set("favicon", favicon.file)
    if (logo.remove) form.set("removeLogo", "1")
    if (favicon.remove) form.set("removeFavicon", "1")
    startSaving(async () => {
      const r = await saveBrandingAction(form)
      if (!r.ok) {
        toast.error(r.error)
        return
      }
      setBase(r.data)
      setDraft(brandingToInput(r.data))
      setLogo(NO_ASSET)
      setFavicon(NO_ASSET)
      setAssetError({})
      toast.success("Branding saved.", { description: "Your colours and logo now apply across the app." })
    })
  }

  return (
    <div ref={root} className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,28rem)]">
      <div className="space-y-4">
        <Section title="Your company" description="Your name and logo show in the menu and on the dashboard.">
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label="Company name"
              value={draft.identity.companyName}
              onChange={(v) => set("identity", { companyName: v })}
              placeholder={organisationName || "e.g. Meptor Consultants"}
              error={errors["identity.companyName"]}
            />
            <TextField
              label="Tagline"
              value={draft.identity.tagline}
              onChange={(v) => set("identity", { tagline: v })}
              placeholder="e.g. Recruitment and HR services"
              error={errors["identity.tagline"]}
            />
            <TextField
              label="Contact email"
              type="email"
              value={draft.identity.contactEmail}
              onChange={(v) => set("identity", { contactEmail: v })}
              placeholder="e.g. hello@yourcompany.com"
              error={errors["identity.contactEmail"]}
            />
            <TextField
              label="Website"
              value={draft.identity.website}
              onChange={(v) => set("identity", { website: v })}
              placeholder="e.g. https://yourcompany.com"
              error={errors["identity.website"]}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <AssetField
              kind="logo"
              label="Logo"
              shown={logoShown}
              error={assetError.logo}
              onPick={(f) => pick("logo", f)}
              onRemove={() => removeAsset("logo")}
              pendingChange={!!logo.file || logo.remove}
            />
            <AssetField
              kind="favicon"
              label="Browser tab icon"
              shown={faviconShown}
              error={assetError.favicon}
              onPick={(f) => pick("favicon", f)}
              onRemove={() => removeAsset("favicon")}
              pendingChange={!!favicon.file || favicon.remove}
              small
            />
          </div>
        </Section>

        <Section title="Brand colours" description="Pick any colour. Buttons, menus, popups, charts, invoices and quotations follow it.">
          <OwnColour
            value={normaliseHex(draft.colours.primary) ?? DEFAULT_COLOURS.primary}
            onChange={(colour) => setDraft((d) => applyColour(d, colour))}
            onReset={() => setDraft((d) => ({ ...d, colours: { ...DEFAULT_COLOURS } }))}
          />
          <p className="text-label">Or start from a ready theme</p>
          <PresetPicker selectedId={matchPreset(draft.colours)?.id ?? null} onSelect={(p) => setDraft((d) => applyPreset(d, p))} />
        </Section>

        <Section title="Light or dark" description="Everyone can still change it for themselves from the top bar.">
          <Choice
            name="theme-mode"
            legend="Default appearance"
            value={draft.theme.mode}
            onChange={(mode) => set("theme", { mode })}
            options={[
              { value: "light", label: "Light", icon: <SunIcon className="size-4" /> },
              { value: "dark", label: "Dark", icon: <MoonIcon className="size-4" /> },
              { value: "system", label: "System", icon: <MonitorIcon className="size-4" /> },
            ]}
          />
          {/* This setting is the default for everyone; the screen may be on the person's own choice. CSS picks the word, as in ThemeToggle. */}
          <p className="text-caption text-muted-foreground">
            Your own screen is <span className="dark:hidden">light</span>
            <span className="hidden dark:inline">dark</span> right now. Change only yours under Theme in the account menu.
          </p>
          <Toggle
            label="Use custom brand colours"
            hint="Turn off to use the standard Meptor colours. Your choices are kept. Dark mode uses only the main colour."
            checked={draft.theme.brandColours}
            onChange={(brandColours) => set("theme", { brandColours })}
          />
        </Section>

        <Disclosure
          title="More options"
          summary="Background colours, menu and dashboard look"
          open={more}
          onOpenChange={setMore}
          className="rounded-2xl"
        >
          <Section title="Background colours" description="Made from your main colour. Change one only if you need to. Text colours are chosen for you, so everything stays easy to read.">
            <div className="grid gap-4 sm:grid-cols-2">
              {COLOUR_KEYS.filter((k) => k !== "primary").map((k: ColourKey) => (
                <ColourField
                  key={k}
                  label={COLOUR_LABELS[k].label}
                  hint={COLOUR_LABELS[k].hint}
                  value={draft.colours[k]}
                  defaultValue={DEFAULT_COLOURS[k]}
                  onChange={(v) => set("colours", { [k]: v })}
                  error={errors[`colours.${k}`]}
                />
              ))}
            </div>
          </Section>

          <Section title="Sidebar">
            <Choice
              name="sb-state"
              legend="On sign-in"
              value={draft.sidebar.defaultState}
              onChange={(defaultState) => set("sidebar", { defaultState })}
              options={[
                { value: "expanded", label: "Expanded" },
                { value: "collapsed", label: "Collapsed" },
              ]}
            />
            <Choice
              name="sb-density"
              legend="Menu density"
              value={draft.sidebar.density}
              onChange={(density) => set("sidebar", { density })}
              options={[
                { value: "comfortable", label: "Comfortable" },
                { value: "compact", label: "Compact" },
              ]}
            />
            <Choice
              name="sb-style"
              legend="Appearance"
              value={draft.sidebar.style}
              onChange={(style) => set("sidebar", { style })}
              options={[
                { value: "default", label: "Sidebar colour" },
                { value: "brand", label: "Brand colour" },
              ]}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <Toggle label="Show company logo" checked={draft.sidebar.showLogo} onChange={(showLogo) => set("sidebar", { showLogo })} />
              <Toggle
                label="Show organisation name"
                checked={draft.sidebar.showName}
                onChange={(showName) => set("sidebar", { showName })}
              />
            </div>
          </Section>

          <Section title="Dashboard" description="Appearance only. Your charts, figures and reports are not affected.">
            <TextField
              label="Welcome message"
              value={draft.dashboard.welcomeMessage}
              onChange={(v) => set("dashboard", { welcomeMessage: v })}
              placeholder="Welcome back"
              hint="Shown under the dashboard title."
              error={errors["dashboard.welcomeMessage"]}
            />
            <Choice
              name="dash-density"
              legend="Density"
              value={draft.dashboard.density}
              onChange={(density) => set("dashboard", { density })}
              options={[
                { value: "comfortable", label: "Comfortable" },
                { value: "compact", label: "Compact" },
              ]}
            />
            <Choice
              name="dash-cards"
              legend="Card style"
              value={draft.dashboard.cardStyle}
              onChange={(cardStyle) => set("dashboard", { cardStyle })}
              options={[
                { value: "bordered", label: "Bordered" },
                { value: "elevated", label: "Elevated" },
                { value: "flat", label: "Flat" },
              ]}
            />
          </Section>
          <Button type="button" variant="ghost" className="justify-self-start" onClick={resetToDefaults} disabled={pending}>
            <RotateCcwIcon data-icon="inline-start" /> Reset all branding
          </Button>
        </Disclosure>
      </div>

      <aside className="space-y-3 xl:sticky xl:top-20" aria-label="Live preview">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-card-title">Live preview</h2>
          <div role="group" aria-label="Preview mode" className="inline-flex rounded-full border bg-card p-0.5">
            {(["light", "dark"] as const).map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={scheme === s}
                onClick={() => setScheme(s)}
                className={cn(
                  "rounded-full px-3 py-1 text-caption capitalize outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  scheme === s ? "bg-primary text-primary-foreground" : "text-muted-foreground",
                )}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
        <BrandingPreview input={previewInput} scheme={scheme} logoUrl={logoShown} displayName={displayName} />
      </aside>

      <div
        className={cn(
          "z-20 -mx-1 mt-2 mr-14 flex flex-wrap items-center gap-2 rounded-xl border bg-card py-3 pr-4 pl-4 shadow-pop sm:mr-[4.75rem] md:mr-20 xl:col-span-2 print:hidden",
          (dirty || pending) && "sticky bottom-[calc(var(--app-tabs-h)+0.75rem)]",
        )}
      >
        <p role="status" className="mr-auto text-body-sm text-muted-foreground">
          {pending
            ? "Saving…"
            : dirty
              ? hasErrors
                ? "You have unsaved changes. Fix the highlighted fields to save them."
                : "You have unsaved changes."
              : "All changes saved."}
        </p>
        <Button type="button" variant="outline" onClick={discard} disabled={!dirty || pending}>
          Discard
        </Button>
        <Button type="button" onClick={save} disabled={!dirty || pending}>
          Save changes
        </Button>
      </div>
    </div>
  )
}

export function AssetField({
  kind,
  label,
  shown,
  error,
  onPick,
  onRemove,
  pendingChange,
  small,
}: {
  kind: AssetKind
  label: string
  shown: string | null
  error?: string
  onPick: (f: File | undefined) => void
  onRemove: () => void
  pendingChange: boolean
  small?: boolean
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <div className="flex items-center gap-3">
        <div className={cn("grid shrink-0 place-items-center overflow-hidden rounded-lg border bg-muted", small ? "size-12" : "h-12 w-24")}>
          {shown ? (
            // eslint-disable-next-line @next/next/no-img-element -- local object URL or private same-origin image
            <img src={shown} alt={`${label} preview`} className="max-h-full max-w-full object-contain" />
          ) : (
            <ImageIcon className="size-5 text-muted-foreground" aria-hidden />
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => input.current?.click()}>
            <UploadIcon data-icon="inline-start" /> {shown ? "Replace" : "Upload"}
          </Button>
          {shown && (
            <Button type="button" size="sm" variant="ghost" onClick={onRemove}>
              <Trash2Icon data-icon="inline-start" /> Remove
            </Button>
          )}
        </div>
        <input
          ref={input}
          type="file"
          hidden
          accept={kind === "logo" ? "image/png,image/jpeg,image/webp" : "image/png,image/x-icon,image/vnd.microsoft.icon,.ico"}
          aria-label={`${label} file`}
          onChange={(e) => {
            onPick(e.target.files?.[0])
            e.target.value = ""
          }}
        />
      </div>
      {error ? (
        <p role="alert" className="text-caption text-destructive">
          {error}
        </p>
      ) : (
        <p className="text-caption text-muted-foreground">
          {ASSET_LIMITS[kind].label}
          {pendingChange ? " · not saved yet" : ""}
        </p>
      )}
    </div>
  )
}
