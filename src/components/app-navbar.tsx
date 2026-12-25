"use client"

import { recordSearchMessage, recordSearchState } from "@/lib/palette-state"
import { Fragment, useEffect, useState, useSyncExternalStore, useTransition, type ReactNode } from "react"
import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import {
  BriefcaseBusinessIcon,
  HandshakeIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleUserRoundIcon,
  UserSearchIcon,
  CornerDownLeftIcon,
  EyeIcon,
  HistoryIcon,
  LayoutDashboardIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  PlusIcon,
  SearchIcon,
  ShieldCheckIcon,
  ShieldIcon,
  SunIcon,
  Trash2Icon,
  UsersIcon,
  WalletIcon,
  type LucideIcon,
} from "lucide-react"
import { useTheme } from "next-themes"
import { toast } from "sonner"
import { Avatar, AvatarFallback } from "@ui-sdk/react/avatar"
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
import { Dialog, DialogBackdrop, DialogContent, DialogShortcut, DialogTitle, DialogTrigger } from "@ui-sdk/react/dialog"
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@ui-sdk/react/menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip"
import { leaveDemoRole, viewAsDemoRole } from "@/app/(app)/dashboard/demo-role-actions"
import { ICONS } from "@/components/app-sidebar"
import type { SearchRecord } from "@/lib/global-search"
import { confirmDialog } from "@/components/confirm-dialog"
import { HeroMenuButton } from "@/components/page-hero-client"
import { FOCUS, MENU_ITEM, MENU_LABEL, POPUP, POPUP_MOTION } from "@/components/sdk/styles"
import { useNavigationPending } from "@/components/navigation-progress"
import { Button, buttonVariants } from "@/components/ui/button"
import { READ_TIMEOUT_MS, timeoutSignal } from "@/lib/request-timeout"
import type { ClientProfile } from "@/lib/client-profile"
import {
  actionsForRole,
  locationForPath,
  MODULE_LABEL,
  PAGE_KEYWORDS,
  pagesForRole,
  paletteScore,
  searchHref,
  searchTargetsForRole,
  type BreadcrumbArea,
  type NavAction,
  type NavGroup,
} from "@/lib/nav"
import { MODULE_IDS, type ModuleId, type PartId } from "@/lib/modules/registry"
import { ROLE_LABEL, ROLES, type Role } from "@/lib/permissions"
import { answerOf } from "@/lib/use-action"
import { cn } from "@/lib/utils"
import { BrandMark } from "@/components/brand-mark"
import { FrostedCard } from "@/components/frosted-card"
import { NotificationBell } from "@/components/notifications/notification-bell"

export type NavbarUser = { name: string; email: string; role: Role }

type Area = BreadcrumbArea

const AREA_LABEL: Record<Area, string> = {
  ...MODULE_LABEL,
  admin: "Administration",
  account: "Account",
  finance: "Finance",
  overview: "Overview",
  data: "Data",
  ads: "Ads",
}
const AREA_ICON: Record<Area, LucideIcon> = {
  recruitment: UsersIcon,
  "hr-services": HandshakeIcon,
  "business-development": BriefcaseBusinessIcon,
  admin: ShieldIcon,
  account: CircleUserRoundIcon,
  finance: WalletIcon,
  overview: LayoutDashboardIcon,
  data: HistoryIcon,
  ads: BriefcaseBusinessIcon,
}

const TOOLTIP = cn("z-[80] m-0 rounded-md bg-popover px-2.5 py-1.5 text-caption text-popover-foreground shadow-pop", POPUP_MOTION)
const SEPARATOR = "mx-1 my-1 h-px bg-border"
const ICON_BUTTON = buttonVariants({
  variant: "ghost",
  size: "icon-sm",
  className: "size-9 shrink-0 text-muted-foreground hover:text-foreground",
})

function iconFor(name: string): LucideIcon {
  return ICONS[name] ?? LayoutDashboardIcon
}

function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join("") || "?"
  )
}

/* ----------------------------------------------------------------------------------------------------------------
 * Recently viewed pages – kept in this browser only (localStorage), per signed-in email.
 * -------------------------------------------------------------------------------------------------------------- */

type RecentPage = { href: string; title: string; section: string; area: Area; at: number }

const RECENT_MAX = 8
const RECENT_EVENT = "meptor:recent-pages"
const NO_RECENT: RecentPage[] = []
let recentCache: { key: string; raw: string | null; list: RecentPage[] } | null = null

function recentKey(email: string) {
  return `meptor-mis:recent:${email.toLowerCase()}`
}

function readRecent(key: string): RecentPage[] {
  try {
    const raw = window.localStorage.getItem(key)
    if (recentCache && recentCache.key === key && recentCache.raw === raw) return recentCache.list
    const parsed: unknown = raw ? JSON.parse(raw) : []
    const list = Array.isArray(parsed)
      ? (parsed as RecentPage[])
          .filter((r) => typeof r?.href === "string" && r.href.startsWith("/"))
          .map((r) => {
            const loc = locationForPath(r.href.split("?")[0])
            return loc ? { ...r, section: loc.section, area: loc.module } : r
          })
      : []
    recentCache = { key, raw, list }
    return list
  } catch {
    return NO_RECENT
  }
}

function writeRecent(key: string, list: RecentPage[]) {
  try {
    window.localStorage.setItem(key, JSON.stringify(list))
    window.dispatchEvent(new Event(RECENT_EVENT))
  } catch {
    // Storage full or blocked: recent pages are a convenience only.
  }
}

function subscribeRecent(onChange: () => void) {
  window.addEventListener("storage", onChange)
  window.addEventListener(RECENT_EVENT, onChange)
  return () => {
    window.removeEventListener("storage", onChange)
    window.removeEventListener(RECENT_EVENT, onChange)
  }
}

function useRecentPages(key: string) {
  useEffect(() => {
    const drop = (e: Event) => {
      const href = (e as CustomEvent<string>).detail
      if (typeof href === "string") writeRecent(key, readRecent(key).filter((r) => r.href !== href))
    }
    window.addEventListener("meptor:record-archived", drop)
    return () => window.removeEventListener("meptor:record-archived", drop)
  }, [key])
  const list = useSyncExternalStore(
    subscribeRecent,
    () => readRecent(key),
    () => NO_RECENT,
  )
  const pathname = usePathname()
  const search = useSearchParams()
  const type = search.get("type")
  const intent = search.get("intent")
  // Remember the page at once (the old fixed 900 ms wait made the recent-pages name lag, and still missed
  // headings that streamed in later, keeping the section name). Write immediately with whatever heading is
  // there, then watch for the hero title to arrive/change and update the entry's name in place.
  useEffect(() => {
    const loc = locationForPath(pathname, { type, intent })
    if (!loc) return
    let lastHeading: string | undefined
    const write = () => {
      // A mutation from the previous page must not label this page with that page's section.
      if (window.location.pathname !== pathname) return
      const heading = document.getElementById("page-hero-title")?.firstChild?.textContent?.trim()
      if (heading === lastHeading) return
      lastHeading = heading
      const entry: RecentPage = {
        href: pathname,
        title: loc.nested ? heading || loc.section : loc.section,
        section: loc.section,
        area: loc.module,
        at: Date.now(),
      }
      const rest = readRecent(key).filter((r) => r.href !== pathname)
      const existing = readRecent(key).find((r) => r.href === pathname)
      if (existing?.title === entry.title && existing?.section === entry.section) return
      writeRecent(key, [entry, ...rest].slice(0, RECENT_MAX))
    }
    write()
    if (!loc.nested) return
    const observer = new MutationObserver(write)
    observer.observe(document.body, { childList: true, subtree: true, characterData: true })
    // Stop watching once the heading has had a fair chance to stream in; the entry is already written.
    const timer = window.setTimeout(() => observer.disconnect(), 10_000)
    return () => {
      observer.disconnect()
      window.clearTimeout(timer)
    }
  }, [pathname, type, intent, key])
  return { list, clear: () => writeRecent(key, []) }
}

function timeAgo(at: number) {
  const mins = Math.round((Date.now() - at) / 60000)
  if (mins < 1) return "just now"
  if (mins < 60) return `${mins} min ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.round(hours / 24)
  return days === 1 ? "yesterday" : `${days} days ago`
}

/* ----------------------------------------------------------------------------------------------------------------
 * Navbar
 * -------------------------------------------------------------------------------------------------------------- */

/**
 * Global top bar for every signed-in page. It complements the sidebar (which lists every page) with the things
 * people do most: find a record (search, ⌘K), start something new, return to what they just had open, and see where
 * they are (Recruitment or Business Development). Every shortcut is filtered by role – pages still check on the server.
 */
const noSubscribe = () => () => {}

export function AppNavbar({
  user,
  organisationId,
  initialUnread = null,
  demoRole = null,
  profile = "full",
  enabledModules,
  disabledParts,
  unavailable,
  canViewOrganisation = false,
  brand,
}: {
  user: NavbarUser
  /** The active organisation: the bell remembers its last list per organisation. */
  organisationId?: string
  /** The bell's number as this browser last showed it, for the first paint. */
  initialUnread?: number | null
  demoRole?: Role | null
  profile?: ClientProfile
  enabledModules?: readonly ModuleId[]
  disabledParts?: readonly PartId[]
  /** Menu entries this environment does not offer (unavailableNavHrefs, computed on the server). */
  unavailable?: readonly string[]
  /** Organisation-level "org:view" for the Organisation page (same flag as the sidebar). */
  canViewOrganisation?: boolean
  /** The organisation's own logo and name (same as the sidebar); the Meptor mark when absent. */ brand?: ReactNode
}) {
  // true once React has hydrated the bar (menus and the ⌘K shortcut work from then on); exposed as data-hydrated.
  const hydrated = useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  )
  const recent = useRecentPages(recentKey(user.email))
  const pathname = usePathname()
  // The page you are on is not "recent" – show the others.
  const others = recent.list.filter((r) => r.href !== pathname)
  const actions = actionsForRole(user.role, profile, enabledModules, disabledParts)
  // Every page of the sidebar, same filters: phones have no sidebar on screen, so search is the other way to reach them.
  const pages = pagesForRole(user.role, { profile, enabled: enabledModules, disabledParts, unavailable, canViewOrganisation })
  return (
    <header
      data-slot="app-navbar"
      data-hydrated={hydrated ? "" : undefined}
      className="sticky top-0 z-40 overflow-x-clip border-b border-border/70 print:hidden"
    >
      {/* Glass in the theme's card colour. The wide blur matters: the page scrolls under this bar and its text must not be readable through it. */}
      <FrostedCard blur={28} rim={{ alpha: 0 }} className="bg-card/75 bg-linear-to-b from-white/50 to-transparent dark:bg-card/70 dark:from-white/10 flex h-14 min-w-0 items-center gap-1 rounded-none px-2 min-[22.5rem]:gap-1.5 min-[22.5rem]:px-3 sm:gap-2 sm:px-4 md:px-5">
        <div className="flex min-w-0 items-center gap-1 min-[22.5rem]:gap-1.5 sm:shrink-0 sm:gap-2 lg:min-w-0 lg:flex-1 lg:basis-0">
          <HeroMenuButton className="size-9 border-0 bg-transparent text-muted-foreground hover:text-foreground max-sm:bg-muted max-sm:text-foreground" />
          {brand ? <div className="flex min-w-0 items-center sm:shrink-0 lg:hidden">{brand}</div> : <Logo />}
          <Breadcrumb />
        </div>
        <div className="flex shrink-0 justify-end max-sm:ml-auto sm:min-w-0 sm:flex-1 sm:justify-center">
          <SearchPalette
            role={user.role}
            profile={profile}
            enabledModules={enabledModules}
            disabledParts={disabledParts}
            actions={actions}
            pages={pages}
            recent={others}
          />
        </div>
        <div className="flex shrink-0 items-center justify-end gap-1.5 max-[374px]:gap-1 lg:flex-1 lg:basis-0">
          <CreateMenu actions={actions} />
          <RecentMenu recent={others} onClear={recent.clear} />
          <NotificationBell email={user.email} organisationId={organisationId} initialUnread={initialUnread} />
          <ThemeToggle />
          <ProfileMenu user={user} demoRole={demoRole} />
        </div>
      </FrostedCard>
    </header>
  )
}

/** Logo + word mark; only below 1024px, where the sidebar (which carries both) is hidden. */
function Logo() {
  return (
    <Link
      href="/dashboard"
      prefetch={false}
      aria-label="Meptor MIS home"
      className={cn("flex shrink-0 items-center gap-2 rounded-md lg:hidden", FOCUS)}
    >
      <BrandMark />
      <span className="text-[15px] leading-none tracking-tight whitespace-nowrap text-foreground">
        <span className="font-bold">Meptor</span> <span className="font-normal text-muted-foreground max-[359px]:hidden">MIS</span>
      </span>
    </Link>
  )
}

/** "Recruitment › Weekly MIS" – which module this page belongs to (desktop only; the page title says the rest). */
function Breadcrumb() {
  const pathname = usePathname()
  const search = useSearchParams()
  const loc = locationForPath(pathname, { type: search.get("type"), intent: search.get("intent") })
  if (!loc) return null
  const Icon = AREA_ICON[loc.module]
  const leaf = loc.leaf ?? "Details"
  return (
    <nav aria-label="Breadcrumb" className="hidden min-w-0 lg:block">
      <ol className="m-0 flex min-w-0 list-none items-center gap-1.5 p-0 text-sm">
        <li className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-secondary px-2.5 py-1 text-xs font-medium text-secondary-foreground">
          <Icon aria-hidden className="size-3.5" />
          {AREA_LABEL[loc.module]}
        </li>
        <li aria-hidden className="shrink-0 text-muted-foreground">
          <ChevronRightIcon className="size-3.5" />
        </li>
        <li className="min-w-0 truncate">
          {loc.nested ? (
            <Link href={loc.sectionHref} prefetch={false} className={cn("rounded-sm text-muted-foreground hover:text-foreground", FOCUS)}>
              {loc.section}
            </Link>
          ) : (
            <span aria-current="page" className="font-medium text-foreground">
              {loc.section}
            </span>
          )}
        </li>
        {loc.nested && (
          <>
            <li aria-hidden className="shrink-0 text-muted-foreground">
              <ChevronRightIcon className="size-3.5" />
            </li>
            <li aria-current="page" className="shrink-0 font-medium text-foreground">
              {leaf}
            </li>
          </>
        )}
      </ol>
    </nav>
  )
}

const PALETTE_ITEM =
  "flex cursor-default items-center gap-3 rounded-lg px-3 py-2 text-sm text-foreground outline-none select-none data-highlighted:bg-accent [&_svg]:size-4 [&_svg]:shrink-0"
const PALETTE_LABEL = "px-3 pt-3 pb-1.5 text-overline text-muted-foreground uppercase"

function AreaTag({ area }: { area: Area }) {
  return <span className="ml-auto shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">{AREA_LABEL[area]}</span>
}

/** One search box for the whole app: type a name, phone or company and pick where to look. Also runs quick actions. */
function SearchPalette({
  role,
  profile,
  enabledModules,
  disabledParts,
  actions,
  pages,
  recent,
}: {
  role: Role
  profile: ClientProfile
  enabledModules?: readonly ModuleId[]
  disabledParts?: readonly PartId[]
  actions: NavAction[]
  pages: NavGroup[]
  recent: RecentPage[]
}) {
  const router = useRouter()
  const [open, setOpenState] = useState(false)
  const [query, setQuery] = useState("")
  const [navigating, startNavigation] = useTransition()
  useNavigationPending(navigating)
  // Closing always starts the next search empty (a kept query re-filtered the list and hid the pages on reopen).
  const setOpen = (next: boolean) => {
    setOpenState(next)
    if (!next) setQuery("")
  }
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
    setOpen(false)
    startNavigation(() => router.push(href))
  }
  const pageMatch = !!q && pages.some((g) => g.items.some((i) => paletteScore(pageItem(i), q) >= 40))

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        shortcut="mod+k"
        aria-label="Search and quick actions"
        className={cn(
          "inline-flex h-9 shrink-0 items-center gap-2 rounded-full text-sm text-muted-foreground transition-colors",
          "size-9 justify-center hover:bg-accent hover:text-foreground max-sm:bg-muted max-sm:text-foreground sm:w-full",
          "sm:w-full sm:max-w-md sm:justify-start sm:border sm:border-input sm:bg-card sm:px-3.5 sm:hover:border-primary/40 sm:hover:bg-card",
          FOCUS,
        )}
      >
        <SearchIcon aria-hidden className="size-4 shrink-0" />
        <span className="hidden truncate sm:inline">Search pages, leads, companies, invoices…</span>
        <kbd className="ml-auto hidden shrink-0 rounded-md border border-border bg-muted px-1.5 py-0.5 font-sans text-[11px] text-muted-foreground md:inline-block">
          <DialogShortcut />
        </kbd>
      </DialogTrigger>
      <DialogBackdrop className="fixed inset-0 z-[60] bg-foreground/30 transition-opacity duration-150 data-ending-style:pointer-events-none data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none" />
      <DialogContent
        className={cn(
          "data-ending-style:pointer-events-none",
          "fixed top-[10vh] left-1/2 z-[60] m-0 flex w-[min(40rem,calc(100vw-1.5rem))] -translate-x-1/2 flex-col overflow-hidden rounded-2xl border border-border bg-popover p-0 text-popover-foreground shadow-pop",
          "transition-[opacity,scale] duration-150 data-ending-style:scale-98 data-ending-style:opacity-0 data-starting-style:scale-98 data-starting-style:opacity-0 motion-reduce:transition-none",
        )}
      >
        <DialogTitle className="sr-only">Search and quick actions</DialogTitle>
        <Command query={query} onQueryChange={setQuery} onAction={run} filter={paletteScore} loop>
          <div
            className="flex items-center gap-3 border-b border-border px-4"
            // Escape closes the palette in one press. Command's own Escape only clears the text first (and stops the
            // dialog from seeing it), so with text typed it took two presses and looked stuck.
            onKeyDownCapture={(event) => {
              if (event.key !== "Escape" || event.nativeEvent.isComposing) return
              event.preventDefault()
              event.stopPropagation()
              setOpen(false)
            }}
          >
            <SearchIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <CommandInput
              aria-label="Search"
              placeholder="Type a page, name, phone, email, company or document number…"
              className="h-13 min-w-0 flex-1 border-0 bg-transparent text-[15px] text-foreground outline-none placeholder:text-muted-foreground"
            />
            <kbd className="hidden shrink-0 rounded-md border border-border bg-muted px-1.5 py-0.5 font-sans text-[11px] text-muted-foreground sm:inline-block">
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
                    <span className="min-w-0 break-words">{r.title}</span>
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
        <div className="flex items-center gap-4 border-t border-border bg-muted/40 px-4 py-2 text-[11px] text-muted-foreground">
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
      </DialogContent>
    </Dialog>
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
              <span className="ml-auto shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">{g.label}</span>
            </CommandItem>
          )
        }),
      )}
    </CommandGroup>
  )
}

/** "+ New": start a record from anywhere, grouped by module. Hidden for roles that cannot create anything. */
function CreateMenu({ actions }: { actions: NavAction[] }) {
  if (!actions.length) return null
  const groups = MODULE_IDS.map((module) => ({ module, items: actions.filter((a) => a.module === module) })).filter(
    (g) => g.items.length > 0,
  )
  return (
    <Menu>
      <MenuTrigger
        aria-label="Create new"
        className={cn(buttonVariants({ size: "sm" }), "size-9 shrink-0 px-0 max-sm:border-0 sm:h-9 sm:w-auto sm:px-3")}
      >
        <PlusIcon aria-hidden />
        <span className="hidden sm:inline">New</span>
      </MenuTrigger>
      <MenuContent align="end" sideOffset={8} collisionPadding={12} className={cn(POPUP, "w-80 max-w-[calc(100vw-1.5rem)] p-1.5")}>
        {groups.map((g, i) => (
          <Fragment key={g.module}>
            {i > 0 && <MenuSeparator className={SEPARATOR} />}
            <MenuGroup>
              <MenuGroupLabel className={MENU_LABEL}>{MODULE_LABEL[g.module]}</MenuGroupLabel>
              {g.items.map((a) => {
                const Icon = iconFor(a.icon)
                return (
                  <MenuItem key={a.href} render={<Link href={a.href} prefetch={false} />} className={cn(MENU_ITEM, "items-start py-2")}>
                    <Icon aria-hidden className="mt-0.5" />
                    <span className="grid min-w-0 leading-snug">
                      <span className="font-medium text-foreground">{a.title}</span>
                      <span className="truncate text-xs text-muted-foreground">{a.hint}</span>
                    </span>
                  </MenuItem>
                )
              })}
            </MenuGroup>
          </Fragment>
        ))}
      </MenuContent>
    </Menu>
  )
}

/** Jump back to the last pages opened in this browser (desktop; on phones they are in the search palette). */
function RecentMenu({ recent, onClear }: { recent: RecentPage[]; onClear: () => void }) {
  return (
    <Menu onAction={(value) => value === "clear" && onClear()}>
      <MenuTrigger aria-label="Recently viewed" className={cn(ICON_BUTTON, "hidden md:inline-flex")}>
        <HistoryIcon aria-hidden />
      </MenuTrigger>
      <MenuContent align="end" sideOffset={8} collisionPadding={12} className={cn(POPUP, "w-80 p-1.5")}>
        <MenuGroup>
          <MenuGroupLabel className={MENU_LABEL}>Recently viewed</MenuGroupLabel>
          {recent.length === 0 && (
            <p className="m-0 px-2.5 py-3 text-sm text-muted-foreground">
              Pages you open will appear here, so you can jump back in one click.
            </p>
          )}
          {recent.map((r) => {
            const Icon = AREA_ICON[r.area] ?? HistoryIcon
            return (
              <MenuItem key={r.href} render={<Link href={r.href} prefetch={false} />} className={cn(MENU_ITEM, "items-start py-2")}>
                <Icon aria-hidden className="mt-0.5" />
                <span className="grid min-w-0 flex-1 leading-snug">
                  <span className="truncate font-medium text-foreground">{r.title}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {r.title !== r.section ? `${r.section} · ` : ""}
                    {timeAgo(r.at)}
                  </span>
                </span>
              </MenuItem>
            )
          })}
        </MenuGroup>
        {recent.length > 0 && (
          <>
            <MenuSeparator className={SEPARATOR} />
            <MenuItem value="clear" className={MENU_ITEM}>
              <Trash2Icon aria-hidden />
              Clear history
            </MenuItem>
          </>
        )}
      </MenuContent>
    </Menu>
  )
}

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme()
  return (
    <Tooltip delay={300}>
      <TooltipTrigger
        aria-label="Toggle dark mode"
        className={cn(ICON_BUTTON, "max-sm:hidden")}
        onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
      >
        {/* Both icons render and CSS picks one, so server and client HTML always match. */}
        <MoonIcon aria-hidden className="dark:hidden" />
        <SunIcon aria-hidden className="hidden dark:block" />
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6} className={TOOLTIP}>
        <span className="dark:hidden">Switch to dark mode</span>
        <span className="hidden dark:inline">Switch to light mode</span>
      </TooltipContent>
    </Tooltip>
  )
}

const THEMES: { value: string; label: string; icon: LucideIcon }[] = [
  { value: "light", label: "Light", icon: SunIcon },
  { value: "dark", label: "Dark", icon: MoonIcon },
  { value: "system", label: "System", icon: MonitorIcon },
]

function UserAvatar({ name, className }: { name: string; className?: string }) {
  return (
    <Avatar className={cn("inline-flex size-8 shrink-0 overflow-hidden rounded-full bg-secondary select-none", className)}>
      <AvatarFallback className="grid size-full place-items-center text-xs font-semibold text-secondary-foreground">
        {initials(name)}
      </AvatarFallback>
    </Avatar>
  )
}

const DEMO_ROLE_ICON: Record<Role, LucideIcon> = {
  admin: ShieldIcon,
  manager: BriefcaseBusinessIcon,
  employee: CircleUserRoundIcon,
  recruiter: UserSearchIcon,
  viewer: EyeIcon,
}

/** demoRole: current role of the role preview switcher, or null when it is hidden (not an administrator). */
function ProfileMenu({ user, demoRole }: { user: NavbarUser; demoRole: Role | null }) {
  const router = useRouter()
  const { theme, setTheme } = useTheme()
  const [switching, setSwitching] = useState(false)
  const viewAs = async (role: Role) => {
    if (!demoRole || role === demoRole || switching) return
    setSwitching(true)
    // From one preview to another: go back to the administrator first, then start the new preview.
    const left = demoRole === "admin" ? null : await answerOf(() => leaveDemoRole())
    const result = left && !left.ok ? left : role === "admin" ? null : await answerOf(() => viewAsDemoRole({ role }))
    if (result && !result.ok) {
      toast.error(result.error)
      setSwitching(false)
      return
    }
    setSwitching(false)
    // A full load, like the organisation switcher: nothing rendered or cached in this tab for the previous identity survives.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load is the point (identity changed)
    window.location.href = "/dashboard"
  }
  const signOut = async () => {
    const ok = await confirmDialog({
      title: "Sign out of Meptor MIS?",
      description: "You will need to sign in again to continue.",
      confirmLabel: "Sign out",
    })
    if (!ok) return
    await (await import("@/lib/auth-client")).authClient.signOut()
    router.replace("/")
  }
  return (
    <Menu onAction={(value) => value === "sign-out" && void signOut()}>
      <MenuTrigger
        aria-label="Account menu"
        title={user.name}
        className={cn(
          "flex h-9 w-9 shrink-0 items-center justify-center gap-0.5 rounded-full p-0 transition-colors hover:bg-accent data-open:bg-accent sm:w-auto sm:px-1",
          FOCUS,
        )}
      >
        <UserAvatar name={user.name} className="max-sm:size-9" />
        <ChevronDownIcon aria-hidden className="hidden size-3.5 text-muted-foreground sm:block" />
      </MenuTrigger>
      <MenuContent align="end" sideOffset={8} collisionPadding={12} className={cn(POPUP, "w-72 max-w-[calc(100vw-1.5rem)]")}>
        <div className="flex items-center gap-3 px-2.5 py-2">
          <UserAvatar name={user.name} className="size-9" />
          <div className="grid min-w-0 flex-1 leading-tight">
            <span className="truncate text-sm font-medium text-foreground">{user.name}</span>
            <span className="text-xs break-all text-muted-foreground">{user.email}</span>
          </div>
          <span className="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-secondary-foreground">
            {ROLE_LABEL[user.role]}
          </span>
        </div>
        <MenuSeparator className={SEPARATOR} />
        <MenuItem className={MENU_ITEM} render={<Link href="/dashboard/account/security" />}>
          <ShieldCheckIcon aria-hidden />
          Account settings
        </MenuItem>
        <MenuSeparator className={SEPARATOR} />
        {demoRole && (
          <>
            <MenuRadioGroup value={demoRole} onValueChange={(value) => void viewAs(value as Role)}>
              <MenuGroupLabel className={MENU_LABEL}>View as role</MenuGroupLabel>
              {ROLES.map((role) => {
                const Icon = DEMO_ROLE_ICON[role]
                return (
                  <MenuRadioItem key={role} value={role} disabled={switching} className={MENU_ITEM}>
                    <Icon aria-hidden />
                    {ROLE_LABEL[role]}
                    <MenuItemIndicator className="ml-auto inline-flex">
                      <CheckIcon aria-hidden className="text-primary!" />
                    </MenuItemIndicator>
                  </MenuRadioItem>
                )
              })}
            </MenuRadioGroup>
            <MenuSeparator className={SEPARATOR} />
          </>
        )}
        <MenuRadioGroup value={theme ?? "system"} onValueChange={(value) => setTheme(String(value))}>
          <MenuGroupLabel className={MENU_LABEL}>Theme</MenuGroupLabel>
          {THEMES.map(({ value, label, icon: Icon }) => (
            <MenuRadioItem key={value} value={value} className={MENU_ITEM}>
              <Icon aria-hidden />
              {label}
              <MenuItemIndicator className="ml-auto inline-flex">
                <CheckIcon aria-hidden className="text-primary!" />
              </MenuItemIndicator>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
        <MenuSeparator className={SEPARATOR} />
        <MenuItem value="sign-out" className={cn(MENU_ITEM, "text-destructive [&_svg]:text-destructive")}>
          <LogOutIcon aria-hidden />
          Sign out
        </MenuItem>
      </MenuContent>
    </Menu>
  )
}
