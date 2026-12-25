"use client"

import type { CSSProperties } from "react"
import { BellIcon, ChartColumnIcon, LayoutDashboardIcon, ReceiptIcon, SearchIcon, UsersIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { brandingTokens, type BrandingInput, type Scheme } from "@/lib/branding/model"
import { cn } from "@/lib/utils"

const NAV = [
  { label: "Dashboard", icon: LayoutDashboardIcon },
  { label: "Candidates", icon: UsersIcon },
  { label: "Invoices", icon: ReceiptIcon },
  { label: "Reports", icon: ChartColumnIcon },
]

/**
 * A miniature of the app shell rendered with the DRAFT values. It reuses `brandingTokens` (the same function that builds
 * the real stylesheet) and applies them as inline CSS variables on its own wrapper only, so nothing outside it changes
 * until the draft is saved.
 */
export function BrandingPreview({
  input,
  scheme,
  logoUrl,
  displayName,
}: {
  input: BrandingInput
  scheme: Scheme
  logoUrl: string | null
  displayName: string
}) {
  const tokens = brandingTokens(input, scheme, true)
  const { sidebar: sb, dashboard: dash, identity } = input
  const compactSb = sb.density === "compact"
  const compactDash = dash.density === "compact"
  const initial = (displayName || "M").slice(0, 1).toUpperCase()
  return (
    <div
      role="img"
      aria-label={`Preview of the ${scheme} interface with your branding`}
      className={cn(
        "theme-scope pointer-events-none select-none overflow-hidden rounded-xl border bg-background text-foreground",
        scheme === "dark" && "dark",
      )}
      style={tokens.root as CSSProperties}
    >
      <div className="flex min-h-[23rem]">
        <aside
          style={tokens.sidebar as CSSProperties}
          className="flex w-28 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground sm:w-40"
        >
          <div className="flex h-11 items-center gap-2 border-b border-sidebar-border px-3">
            {sb.showLogo &&
              (logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- local object URL or private same-origin image
                <img src={logoUrl} alt="" className="h-6 max-w-[5.5rem] object-contain" />
              ) : (
                <span className="grid size-6 shrink-0 place-items-center rounded-md bg-primary text-xs font-semibold text-primary-foreground">
                  {initial}
                </span>
              ))}
            {sb.showName && <span className="truncate text-sm font-semibold text-foreground">{displayName}</span>}
          </div>
          <ul className="space-y-0.5 p-2">
            {NAV.map(({ label, icon: Icon }, i) => (
              <li
                key={label}
                className={cn(
                  "flex items-center gap-2 rounded-full px-2.5 text-xs",
                  compactSb ? "py-1" : "py-2",
                  i === 0 ? "bg-sidebar-primary font-medium text-sidebar-primary-foreground" : "text-sidebar-foreground",
                )}
              >
                <Icon className="size-3.5" />
                {label}
              </li>
            ))}
          </ul>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-11 items-center gap-2 border-b bg-background px-3">
            <span className="flex h-7 flex-1 items-center gap-1.5 rounded-full border bg-input-background px-2.5 text-xs text-muted-foreground">
              <SearchIcon className="size-3" /> Search
            </span>
            <BellIcon className="size-4 text-muted-foreground" />
            <span className="grid size-6 place-items-center rounded-full bg-secondary text-[10px] font-semibold text-secondary-foreground">
              AB
            </span>
          </header>
          <div className={cn("flex flex-1 flex-col p-3", compactDash ? "gap-2" : "gap-3")}>
            <section className="hero-surface hero-scope relative isolate overflow-hidden rounded-xl px-4 py-3">
              <p className="text-overline uppercase text-hero-muted">{identity.tagline || "Today"}</p>
              <p className="text-section-title">{dash.welcomeMessage || "Dashboard"}</p>
            </section>
            <div className="grid grid-cols-3 gap-2">
              {["Enquiries", "Quotes", "Income"].map((k, i) => (
                <div key={k} className={cn("rounded-xl border bg-card text-card-foreground shadow-card", compactDash ? "p-2" : "p-3")}>
                  <p className="text-[11px] text-muted-foreground">{k}</p>
                  <p className="text-kpi-sm">{[128, 42, "4.2L"][i]}</p>
                </div>
              ))}
            </div>
            <div className={cn("flex-1 rounded-xl border bg-card shadow-card", compactDash ? "p-2" : "p-3")}>
              <div className="flex h-full min-h-16 items-end gap-1.5">
                {[40, 65, 50, 80, 60, 90, 70].map((h, i) => (
                  <span
                    key={i}
                    className="flex-1 rounded-t"
                    style={{ height: `${h}%`, background: i % 2 ? "var(--chart-2)" : "var(--chart-1)" }}
                  />
                ))}
              </div>
            </div>
            <div className="space-y-2.5 rounded-xl border bg-popover p-3 text-popover-foreground shadow-pop">
              <p className="flex items-center justify-between gap-2 text-sm font-semibold">
                New enquiry <span className="text-xs font-medium text-primary underline">Link</span>
              </p>
              <p className="rounded-md border bg-input-background px-2.5 py-1.5 text-xs ring-2 ring-ring">Company name</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" tabIndex={-1}>
                  Save
                </Button>
                <Button size="sm" variant="outline" tabIndex={-1}>
                  Cancel
                </Button>
                <Button size="sm" variant="destructive" tabIndex={-1}>
                  Delete
                </Button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
