"use client"

import { useEffect, useRef, useState } from "react"
import type { CSSProperties, DragEvent } from "react"
import { Trash2 } from "lucide-react"
import { suggestBrandingFromLogoAction } from "@/app/(app)/dashboard/admin/settings/branding/logo-actions"
import { ASSET_LIMITS } from "@/lib/branding/assets"
import { readableOn } from "@/lib/branding/colour"
import { paletteFromPixels } from "@/lib/branding/logo-colours"
import type { ColourKey } from "@/lib/branding/model"
import { themeFromColour } from "@/lib/branding/presets"

/*
 * Branding step of the workspace set-up: start from the logo. On upload the logo's colours are measured in the browser
 * straight away (always works, nothing leaves the page) and a theme is applied; then the logo is read by a vision model
 * for a better main colour. If the AI is off or busy, the measured colours simply stay. Kept to one quiet row: the logo,
 * its colours (click to apply again), Replace and Remove.
 */

type Colours = Record<ColourKey, string>
type Result = { primary: string; palette: string[] }

/** Measures a logo's colours on a small canvas. */
async function measure(url: string): Promise<string[]> {
  const img = new Image()
  img.decoding = "async"
  img.src = url
  await img.decode()
  const size = 96
  const scale = Math.min(1, size / Math.max(img.naturalWidth, img.naturalHeight))
  const w = Math.max(1, Math.round(img.naturalWidth * scale))
  const h = Math.max(1, Math.round(img.naturalHeight * scale))
  const canvas = document.createElement("canvas")
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext("2d", { willReadFrequently: true })
  if (!ctx) return []
  ctx.drawImage(img, 0, 0, w, h)
  return paletteFromPixels(ctx.getImageData(0, 0, w, h).data)
}

export function LogoTheme(p: {
  /** Object URL of a newly chosen file, or the saved logo's URL. */
  logoUrl: string | null
  /** The newly chosen file (null for a saved logo). */
  file: File | null
  companyName: string
  error: string
  /** Whether the draft currently uses the colours from the logo. */
  active: boolean
  onPick: (file: File | undefined) => void
  onRemove: () => void
  onTheme: (colours: Colours) => void
}) {
  const [result, setResult] = useState<Result | null>(null)
  const [busy, setBusy] = useState(false)
  const [aiNote, setAiNote] = useState("")
  const [dragging, setDragging] = useState(false)
  const run = useRef(0)
  const { logoUrl, file, companyName, onTheme } = p

  async function analyse(url: string, blob: Blob | null) {
    const id = ++run.current
    setAiNote("")
    setBusy(true)
    let measured: string[] = []
    try {
      measured = await measure(url)
    } catch {
      measured = []
    }
    if (id !== run.current) return
    if (measured.length) {
      setResult({ primary: measured[0], palette: measured.slice(1) })
      onTheme(themeFromColour(measured[0]))
    }
    try {
      const data = blob ?? (await (await fetch(url)).blob())
      const form = new FormData()
      form.set("logo", data, "logo")
      form.set("company", companyName)
      form.set("measured", measured.join(","))
      const r = await suggestBrandingFromLogoAction(form)
      if (id !== run.current) return
      if (!r.ok) setAiNote(r.error)
      else if (r.data) {
        setResult({ primary: r.data.primary, palette: r.data.palette })
        onTheme(themeFromColour(r.data.primary))
      }
    } catch {
      // No AI suggestion: the measured colours stay.
    } finally {
      if (id === run.current) setBusy(false)
    }
  }

  // A newly chosen file is read straight away. Analysing is an external effect (canvas, server) that ends in setState.
  useEffect(() => {
    if (!file || !logoUrl) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- starts the logo read for the file just chosen
    void analyse(logoUrl, file)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only for a new file
  }, [file, logoUrl])

  useEffect(() => {
    if (logoUrl) return
    run.current++
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the logo was removed: drop its colours
    setResult(null)
    setBusy(false)
  }, [logoUrl])

  function drop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setDragging(false)
    p.onPick(e.dataTransfer.files?.[0])
  }

  const swatches = result ? [result.primary, ...result.palette].slice(0, 4) : []
  const hint = busy
    ? "Matching your colours…"
    : logoUrl
      ? result
        ? "Your colours are taken from this logo."
        : "Your company logo."
      : `We'll match your colours to it. ${ASSET_LIMITS.logo.label}.`
  return (
    <section className="logo-theme" aria-label="Logo and colours">
      <div
        className="logo-card"
        data-empty={logoUrl ? undefined : ""}
        data-drag={dragging ? "" : undefined}
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={drop}
      >
        <span className="logo-preview">
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- blob: preview of the chosen file; next/image cannot load it
            <img src={logoUrl} alt={`${companyName} logo`} />
          ) : (
            "Logo"
          )}
        </span>
        <span className="logo-info" aria-live="polite">
          <b>{logoUrl ? "Company logo" : "Add your logo"}</b>
          <small>
            {busy && <span className="logo-spin" aria-hidden="true" />}
            {hint}
          </small>
        </span>
        {swatches.length > 0 && (
          <button
            type="button"
            className="logo-swatches"
            aria-pressed={p.active}
            aria-label="Use the colours from your logo"
            title="Use the colours from your logo"
            onClick={() => result && onTheme(themeFromColour(result.primary))}
          >
            {swatches.map((c, i) => (
              <i key={c + i} style={{ background: c }} />
            ))}
          </button>
        )}
        <span className="logo-actions">
          {logoUrl && !file && !result && !busy && (
            <button type="button" className="logo-btn" onClick={() => void analyse(logoUrl, null)}>
              Match colours
            </button>
          )}
          <label className="logo-btn">
            {logoUrl ? "Replace" : "Upload logo"}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => {
                p.onPick(e.target.files?.[0])
                e.target.value = ""
              }}
            />
          </label>
          {logoUrl && (
            <button type="button" className="logo-icon-btn" aria-label="Remove logo" title="Remove logo" onClick={p.onRemove}>
              <Trash2 size={17} strokeWidth={1.8} aria-hidden="true" />
            </button>
          )}
        </span>
      </div>
      {p.error && (
        <p className="fmsg" role="alert">
          {p.error}
        </p>
      )}
      {aiNote && (
        <p className="form-sub" style={{ fontSize: 13 }}>
          {aiNote}
        </p>
      )}
    </section>
  )
}

/** Small live preview of the workspace with the draft colours, logo, name and tagline. */
export function WorkspacePreview({
  colours,
  logoUrl,
  name,
  tagline,
}: {
  colours: Colours
  logoUrl: string | null
  name: string
  tagline: string
}) {
  const style = {
    "--wp-primary": colours.primary,
    "--wp-on-primary": readableOn(colours.primary),
    "--wp-secondary": colours.secondary,
    "--wp-accent": colours.accent,
    "--wp-bg": colours.background,
    "--wp-sidebar": colours.sidebar,
    "--wp-surface": colours.surface,
  } as CSSProperties
  return (
    <figure className="ws-preview" style={style}>
      <figcaption>Preview of your workspace</figcaption>
      <div className="ws-frame" aria-hidden="true">
        <div className="ws-side">
          <span className="ws-brand">
            <span className="ws-logo">
              {/* eslint-disable-next-line @next/next/no-img-element -- blob: preview of the chosen file */}
              {logoUrl ? <img src={logoUrl} alt="" /> : name.slice(0, 2).toUpperCase()}
            </span>
            <b>{name}</b>
          </span>
          <span className="ws-nav" data-on="">
            Dashboard
          </span>
          <span className="ws-nav">Leads</span>
          <span className="ws-nav">Reports</span>
          <span className="ws-nav">Settings</span>
        </div>
        <div className="ws-main">
          <small>{tagline || "Your workspace"}</small>
          <b className="ws-title">Dashboard</b>
          <div className="ws-cards">
            <span className="ws-card">
              <small>Open leads</small>
              <b>128</b>
              <i style={{ width: "72%" }} />
            </span>
            <span className="ws-card">
              <small>This month</small>
              <b>36</b>
              <i style={{ width: "48%" }} />
            </span>
          </div>
          <span className="ws-actions">
            <span className="ws-btn">New lead</span>
            <span className="ws-chip">Follow-up today</span>
          </span>
        </div>
      </div>
    </figure>
  )
}
