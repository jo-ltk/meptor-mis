"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { CornerDownLeftIcon, HistoryIcon, SearchIcon, Trash2Icon } from "lucide-react"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandItemIcon,
  CommandList,
} from "@ui-sdk/react/command"
import { AREA_LABEL, iconFor, type Area, type PaletteProps } from "@/components/app-navbar"
import { Button } from "@/components/ui/button"
import type { SearchRecord } from "@/lib/global-search"
import { MODULE_LABEL, PAGE_KEYWORDS, paletteScore, searchHref, searchTargetsForRole, type NavGroup } from "@/lib/nav"
import { recordSearchMessage, recordSearchState } from "@/lib/palette-state"
import { READ_TIMEOUT_MS, timeoutSignal } from "@/lib/request-timeout"
import { cn } from "@/lib/utils"

const PALETTE_ITEM =
  "flex cursor-default items-center gap-3 rounded-lg px-3 py-2 text-sm text-foreground outline-none select-none data-highlighted:bg-accent [&_svg]:size-4 [&_svg]:shrink-0"
const PALETTE_LABEL = "px-3 pt-3 pb-1.5 text-caption text-muted-foreground"

function AreaTag({ area }: { area: Area }) {
  return <span className="ml-auto shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{AREA_LABEL[area]}</span>
}

/** The search box and what it finds: pages, records and quick actions. */
export default function SearchPalette({
  role,
  profile,
  enabledModules,
  disabledParts,
  actions,
  pages,
  recent,
  onClearRecent,
  open,
  close,
  go,
}: PaletteProps & { open: boolean; close: () => void; go: (href: string) => void }) {
  const router = useRouter()
  const [query, setQuery] = useState("")
  const targets = searchTargetsForRole(role, profile, enabledModules, disabledParts)
  const q = query.trim()
  // The records for what is typed; `found.q` says which query they answer.
  const [found, setFound] = useState<{ q: string; records: SearchRecord[]; failed?: boolean }>({ q: "", records: [] })
  const [attempt, setAttempt] = useState(0)
  const searchable = open && q.length >= 2 && targets.length > 0
  useEffect(() => {
    if (!searchable) return
    const abort = new AbortController()
    const timer = window.setTimeout(() => {
      // Without a limit an unanswered request left the popup on "Searching records…" for good.
      const limit = timeoutSignal(READ_TIMEOUT_MS, abort.signal)
      fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: limit.signal })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error("search failed"))))
        .then((body: { records: SearchRecord[] }) => setFound({ q, records: body.records }))
        .catch(() => !abort.signal.aborted && setFound({ q, records: [], failed: true }))
        .finally(limit.done)
    }, 250)
    return () => {
      abort.abort()
      window.clearTimeout(timer)
    }
  }, [searchable, q, attempt])
  const answered = searchable && found.q === q
  const records = answered ? found.records : []
  const searchState = recordSearchState({ searchable, answered, records: records.length, failed: found.failed })
  const searchMessage = recordSearchMessage(searchState, q)
  const firstTarget = targets[0]
  useEffect(() => {
    if (!open || q.length < 2 || !firstTarget) return
    const timer = window.setTimeout(() => router.prefetch(searchHref(firstTarget, q)), 400)
    return () => window.clearTimeout(timer)
  }, [open, q, firstTarget, router])

  const run = (value: string) => {
    if (value === "clear-recent") return onClearRecent()
    const [kind, id] = [value.slice(0, value.indexOf(":")), value.slice(value.indexOf(":") + 1)]
    const href =
      kind === "record"
        ? id
        : kind === "search"
          ? q
            ? searchHref(targets.find((t) => t.id === id)!, q)
            : undefined
          : kind === "new"
            ? actions[Number(id)]?.href
            : kind === "page"
              ? id
              : kind === "recent"
                ? recent[Number(id)]?.href
                : undefined
    if (!href) return
    close()
    go(href)
  }
  const pageMatch = !!q && pages.some((g) => g.items.some((i) => paletteScore(pageItem(i), q) >= 40))

  return (
    <>
      <Command query={query} onQueryChange={setQuery} onAction={run} filter={paletteScore} loop>
        <div
          className="flex items-center gap-3 border-b border-border px-4"
          // Escape closes the palette in one press. Command's own Escape only clears the text first (and stops the
          // dialog from seeing it), so with text typed it took two presses and looked stuck.
          onKeyDownCapture={(event) => {
            if (event.key !== "Escape" || event.nativeEvent.isComposing) return
            event.preventDefault()
            event.stopPropagation()
            close()
          }}
        >
          <SearchIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <CommandInput
            autoFocus
            aria-label="Search"
            placeholder="Type a page, name, phone, email, company or document number…"
            className="h-13 min-w-0 flex-1 border-0 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
          />
          <kbd className="hidden shrink-0 rounded-md border border-border bg-muted px-1.5 py-0.5 font-sans text-xs text-muted-foreground sm:inline-block">
            Esc
          </kbd>
        </div>
        <CommandList className="max-h-[min(60vh,28rem)] overflow-y-auto overscroll-contain p-2">
          {records.length > 0 && (
            <CommandGroup>
              <CommandGroupLabel className={PALETTE_LABEL}>Records</CommandGroupLabel>
              {records.map((r) => (
                <CommandItem key={r.href} value={`record:${r.href}`} label={r.title} className={PALETTE_ITEM}>
                  <CommandItemIcon className="text-primary">
                    <SearchIcon />
                  </CommandItemIcon>
                  <span className="min-w-0 break-words">
                    {r.title}
                    {r.match && <span className="block text-xs text-muted-foreground">{r.match}</span>}
                  </span>
                  <span className="ml-auto min-w-0 text-right text-xs break-all text-muted-foreground">{r.subtitle}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {searchMessage && (
            <p role="status" className="px-3 py-3 text-sm text-muted-foreground">
              {searchMessage}
              {searchState === "failed" && (
                <Button
                  size="sm"
                  variant="outline"
                  className="ml-3"
                  onClick={() => {
                    setFound({ q: "", records: [] })
                    setAttempt((n) => n + 1)
                  }}
                >
                  Retry
                </Button>
              )}
            </p>
          )}
          {pageMatch && <PageGroups pages={pages} />}
          {records.length > 0 && targets.length > 0 && (
            <CommandGroup>
              <CommandGroupLabel className={PALETTE_LABEL}>Search for “{q}” in</CommandGroupLabel>
              {targets.map((t) => {
                const Icon = iconFor(t.icon)
                return (
                  // paletteScore keeps every "search:" row listed for any text (below matching pages and actions).
                  <CommandItem key={t.id} value={`search:${t.id}`} label={t.title} className={PALETTE_ITEM}>
                    <CommandItemIcon className="text-primary">
                      <Icon />
                    </CommandItemIcon>
                    <span className="truncate">{t.title}</span>
                    <AreaTag area={t.module} />
                  </CommandItem>
                )
              })}
            </CommandGroup>
          )}
          {actions.length > 0 && (
            <CommandGroup>
              <CommandGroupLabel className={PALETTE_LABEL}>Create</CommandGroupLabel>
              {actions.map((a, i) => {
                const Icon = iconFor(a.icon)
                return (
                  <CommandItem
                    key={a.href}
                    value={`new:${i}`}
                    label={`New ${a.title}`}
                    keywords={["add", "create", a.hint, MODULE_LABEL[a.module]]}
                    className={PALETTE_ITEM}
                  >
                    <CommandItemIcon className="text-muted-foreground">
                      <Icon />
                    </CommandItemIcon>
                    <span className="truncate">
                      New {/^[A-Z][A-Z]/.test(a.title) ? a.title : a.title.charAt(0).toLowerCase() + a.title.slice(1)}
                    </span>
                    <AreaTag area={a.module} />
                  </CommandItem>
                )
              })}
            </CommandGroup>
          )}
          {!pageMatch && q && <PageGroups pages={pages} />}
          {recent.length > 0 && (
            <CommandGroup>
              <CommandGroupLabel className={PALETTE_LABEL}>Recently viewed</CommandGroupLabel>
              {recent.map((r, i) => (
                <CommandItem
                  key={r.href}
                  value={`recent:${i}`}
                  label={r.title}
                  keywords={[r.section, AREA_LABEL[r.area] ?? ""]}
                  className={PALETTE_ITEM}
                >
                  <CommandItemIcon className="text-muted-foreground">
                    <HistoryIcon />
                  </CommandItemIcon>
                  <span className="truncate">{r.title}</span>
                  {r.title !== r.section && <span className="hidden truncate text-xs text-muted-foreground sm:inline">{r.section}</span>}
                  <AreaTag area={r.area} />
                </CommandItem>
              ))}
              <CommandItem value="clear-recent" label="Clear history" className={cn(PALETTE_ITEM, "text-muted-foreground")}>
                <CommandItemIcon>
                  <Trash2Icon />
                </CommandItemIcon>
                Clear history
              </CommandItem>
            </CommandGroup>
          )}
          {!q && <PageGroups pages={pages} />}
        </CommandList>
        {/* Only when no record search speaks for itself: it used to add "No results." under "Searching records…". */}
        {searchState === "off" && (
          <CommandEmpty className="px-4 pt-2 pb-8 text-center text-sm text-muted-foreground">
            {targets.length ? "No results." : "No matching actions."}
          </CommandEmpty>
        )}
      </Command>
      <div className="flex items-center gap-4 border-t border-border bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <kbd className="font-sans">↑↓</kbd> move
        </span>
        <span className="inline-flex items-center gap-1">
          <CornerDownLeftIcon aria-hidden className="size-3" /> open
        </span>
        <span className="inline-flex items-center gap-1">
          <kbd className="font-sans">Esc</kbd> close
        </span>
        <span className="ml-auto hidden sm:inline">Records open directly.</span>
      </div>
    </>
  )
}

function pageItem(i: NavGroup["items"][number]) {
  return { value: `page:${i.href}`, label: i.title, keywords: PAGE_KEYWORDS[i.href] ?? [] }
}

/** "Go to": every page of the sidebar (already filtered by role, modules and environment), grouped as there. */
function PageGroups({ pages }: { pages: NavGroup[] }) {
  return (
    <CommandGroup>
      <CommandGroupLabel className={PALETTE_LABEL}>Go to</CommandGroupLabel>
      {pages.flatMap((g) =>
        g.items.map((i) => {
          const Icon = iconFor(i.icon)
          const item = pageItem(i)
          return (
            <CommandItem key={i.href} value={item.value} label={item.label} keywords={[...item.keywords, g.label]} className={PALETTE_ITEM}>
              <CommandItemIcon className="text-muted-foreground">
                <Icon />
              </CommandItemIcon>
              <span className="truncate">{i.title}</span>
              <span className="ml-auto shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{g.label}</span>
            </CommandItem>
          )
        }),
      )}
    </CommandGroup>
  )
}
