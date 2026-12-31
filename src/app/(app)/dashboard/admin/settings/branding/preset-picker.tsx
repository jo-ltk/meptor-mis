"use client"

import type { CSSProperties } from "react"
import { CheckIcon, LoaderCircleIcon } from "lucide-react"
import { readableOn } from "@/lib/branding/colour"
import { BRAND_PRESETS, type BrandPreset } from "@/lib/branding/presets"
import { cn } from "@/lib/utils"

/** Colour theme cards. Selecting one only changes the draft; the caller saves it. */
export function PresetPicker({ selectedId, onSelect }: { selectedId: string | null; onSelect: (p: BrandPreset) => void }) {
  return (
    <div role="radiogroup" aria-label="Colour theme" className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
      {BRAND_PRESETS.map((p) => {
        const on = p.id === selectedId
        return (
          <button
            key={p.id}
            type="button"
            role="radio"
            aria-checked={on}
            data-preset={p.id}
            onClick={() => onSelect(p)}
            className={cn(
              "group relative flex flex-col gap-2.5 rounded-xl border bg-card p-2.5 text-left outline-none transition-[border-color,box-shadow] focus-visible:ring-3 focus-visible:ring-ring/45",
              on ? "border-primary ring-1 ring-primary" : "hover:border-foreground/30",
            )}
          >
            <span
              aria-hidden
              className="relative flex h-14 overflow-hidden rounded-lg border"
              style={{ background: p.colours.background }}
            >
              <span
                className="w-1/4"
                style={{ background: p.colours.background, borderRight: "1px solid color-mix(in srgb, var(--foreground) 8%, transparent)" }}
              />
              <span className="flex flex-1 flex-col justify-center gap-1.5 px-2">
                <span className="h-2 w-3/4 rounded-full" style={{ background: p.colours.primary }} />
                <span className="flex gap-1">
                  <span
                    className="h-3 flex-1 rounded"
                    style={{ background: p.colours.surface, border: "1px solid color-mix(in srgb, var(--foreground) 8%, transparent)" }}
                  />
                  <span className="h-3 flex-1 rounded" style={{ background: p.colours.secondary }} />
                </span>
              </span>
            </span>
            <span className="flex items-center gap-1.5">
              {[p.colours.primary, p.colours.secondary, p.colours.accent, p.colours.background].map((c, i) => (
                <span
                  key={i}
                  aria-hidden
                  className="size-3.5 rounded-full border border-foreground/10"
                  style={{ background: c } as CSSProperties}
                />
              ))}
            </span>
            <span className="space-y-0.5">
              <span className="block text-body-sm font-medium">{p.name}</span>
              <span className="block text-caption text-muted-foreground">{p.description}</span>
            </span>
            {on && (
              <span className="absolute right-2 top-2 grid size-5 place-items-center rounded-full bg-primary text-primary-foreground">
                <CheckIcon className="size-3" aria-hidden />
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}

/**
 * Where the logo will appear: sidebar, sign-in page, dashboard header and loading screen. Uses the draft primary colour and the
 * draft (or saved) logo; falls back to an initial on the primary colour, like the real sidebar.
 */
export function LogoPlacements({ logoUrl, name, primary }: { logoUrl: string | null; name: string; primary: string }) {
  const mark = (size: string) =>
    logoUrl ? (
      // eslint-disable-next-line @next/next/no-img-element -- local object URL or private same-origin image
      <img src={logoUrl} alt="" className={cn(size, "w-auto max-w-[6rem] object-contain")} />
    ) : (
      <span
        className={cn(size, "grid aspect-square place-items-center rounded-md text-xs font-medium")}
        style={{ background: primary, color: readableOn(primary) }}
      >
        {(name || "M").slice(0, 1).toUpperCase()}
      </span>
    )
  const tile = (label: string, body: React.ReactNode) => (
    <figure className="space-y-1">
      <div className="grid h-16 place-items-center overflow-hidden rounded-lg border bg-background px-2">{body}</div>
      <figcaption className="text-center text-caption text-muted-foreground">{label}</figcaption>
    </figure>
  )
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Where your logo appears">
      {tile(
        "Sidebar",
        <span className="flex min-w-0 items-center gap-1.5">
          {mark("h-6")}
          <span className="truncate text-caption font-medium">{name}</span>
        </span>,
      )}
      {tile(
        "Sign-in",
        <span className="flex flex-col items-center gap-1">
          {mark("h-5")}
          <span className="h-1.5 w-12 rounded-full bg-border" />
          <span className="h-2 w-10 rounded-full" style={{ background: primary }} />
        </span>,
      )}
      {tile(
        "Dashboard header",
        <span className="flex w-full items-center gap-1.5">
          {mark("h-5")}
          <span className="h-1.5 flex-1 rounded-full bg-border" />
        </span>,
      )}
      {tile(
        "Loading",
        <span className="flex flex-col items-center gap-1">
          {mark("h-5")}
          <LoaderCircleIcon className="size-3.5 animate-spin" style={{ color: primary }} aria-hidden />
        </span>,
      )}
    </div>
  )
}
