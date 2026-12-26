"use client"

import { useEffect, useState, useSyncExternalStore, useTransition, type ReactNode } from "react"
import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import {
  BriefcaseBusinessIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleUserRoundIcon,
  HandshakeIcon,
  HistoryIcon,
  LayoutDashboardIcon,
  PlusIcon,
  SearchIcon,
  ShieldIcon,
  UsersIcon,
  WalletIcon,
  type LucideIcon,
} from "lucide-react"
import { Avatar, AvatarFallback } from "@ui-sdk/react/avatar"
import { Dialog, DialogBackdrop, DialogContent, DialogShortcut, DialogTitle, DialogTrigger } from "@ui-sdk/react/dialog"
import { ICONS } from "@/components/app-sidebar"
import { ThemeToggle } from "@/components/theme-toggle"
import { HeroMenuButton } from "@/components/page-hero-client"
import { FOCUS } from "@/components/sdk/styles"
import { useNavigationPending } from "@/components/navigation-progress"
import { buttonVariants } from "@/components/ui/button"
import { onReach } from "@/components/ui/on-reach"
import type { ClientProfile } from "@/lib/client-profile"
import {
  actionsForRole,
  locationForPath,
  MODULE_LABEL,
  pagesForRole,
  type BreadcrumbArea,
  type NavAction,
  type NavGroup,
} from "@/lib/nav"
import type { ModuleId, PartId } from "@/lib/modules/registry"
import type { Role } from "@/lib/permissions"
import { onDemand, whenLoaded } from "@/lib/on-demand"
import { cn } from "@/lib/utils"
import { BrandMark } from "@/components/brand-mark"
import { FrostedCard } from "@/components/frosted-card"
import { NotificationBell } from "@/components/notifications/notification-bell"

export type NavbarUser = { name: string; email: string; role: Role }

export type Area = BreadcrumbArea
export type PaletteProps = {
  role: Role
  profile: ClientProfile
  enabledModules?: readonly ModuleId[]
  disabledParts?: readonly PartId[]
  actions: NavAction[]
  pages: NavGroup[]
  recent: RecentPage[]
}

const palette = onDemand(() => import("@/components/search-palette").then((m) => m.default), true)
const loadPalette = () => void palette.load().catch(() => {})
const CreateMenu = onReach(() => import("@/components/navbar-menus").then((m) => m.CreateMenu))
const RecentMenu = onReach(() => import("@/components/navbar-menus").then((m) => m.RecentMenu))
const ProfileMenu = onReach(() => import("@/components/navbar-menus").then((m) => m.ProfileMenu))

export const AREA_LABEL: Record<Area, string> = {
  ...MODULE_LABEL,
  admin: "Administration",
  account: "Account",
  finance: "Finance",
  overview: "Overview",
  data: "Data",
  ads: "Ads",
}
export const AREA_ICON: Record<Area, LucideIcon> = {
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

const ICON_BUTTON = buttonVariants({
  variant: "ghost",
  size: "icon-sm",
  className: "size-9 shrink-0 text-muted-foreground hover:text-foreground",
})
/** The round buttons look 36px and take a 44px thumb on phones. */
const THUMB = "relative max-sm:after:absolute max-sm:after:-inset-1 max-sm:after:content-['']"

export function iconFor(name: string): LucideIcon {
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

export type RecentPage = { href: string; title: string; section: string; area: Area; at: number }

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
      {/* Solid, in the theme's card colour: the page scrolls under this bar and showed through the glass it used to be. */}
      <FrostedCard blur={0} rim={{ alpha: 0 }} className="bg-card bg-linear-to-b from-white/50 to-transparent dark:bg-card dark:from-white/10 flex h-14 min-w-0 items-center gap-1 rounded-none px-2 min-[22.5rem]:gap-1.5 min-[22.5rem]:px-3 sm:gap-2 sm:px-4 md:px-5">
        <div className="flex min-w-0 items-center gap-1 min-[22.5rem]:gap-1.5 sm:shrink-0 sm:gap-2 lg:min-w-0 lg:flex-1 lg:basis-0">
          <HeroMenuButton
            className={cn(
              THUMB,
              "size-9 border-0 bg-transparent text-muted-foreground hover:text-foreground max-sm:bg-muted max-sm:text-foreground",
            )}
          />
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
          {actions.length > 0 && (
            <CreateMenu
              actions={actions}
              trigger={{
                "aria-label": "Create new",
                className: cn(buttonVariants({ size: "sm" }), THUMB, "size-9 shrink-0 px-0 max-sm:border-0 sm:h-9 sm:w-auto sm:px-3"),
                children: (
                  <>
                    <PlusIcon aria-hidden />
                    <span className="hidden sm:inline">New</span>
                  </>
                ),
              }}
            />
          )}
          {/* Desktop only; on phones they are in the search palette. */}
          <RecentMenu
            recent={others}
            onClear={recent.clear}
            trigger={{
              "aria-label": "Recently viewed",
              className: cn(ICON_BUTTON, "hidden md:inline-flex"),
              children: <HistoryIcon aria-hidden />,
            }}
          />
          <NotificationBell email={user.email} organisationId={organisationId} initialUnread={initialUnread} />
          <ThemeToggle className={cn(ICON_BUTTON, "max-sm:hidden")} />
          <ProfileMenu
            user={user}
            demoRole={demoRole}
            trigger={{
              "aria-label": "Account menu",
              title: user.name,
              className: cn(
                "flex h-9 w-9 shrink-0 items-center justify-center gap-0.5 rounded-full p-0 transition-colors hover:bg-accent data-open:bg-accent sm:w-auto sm:px-1",
                FOCUS,
              ),
              children: (
                <>
                  <UserAvatar name={user.name} className="max-sm:size-9" />
                  <ChevronDownIcon aria-hidden className="hidden size-3.5 text-muted-foreground sm:block" />
                </>
              ),
            }}
          />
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

/** One search box for the whole app: type a name, phone or company and pick where to look. Also runs quick actions. */
function SearchPalette(props: PaletteProps) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  // Each opening starts with an empty search (a kept query re-filtered the list and hid the pages on reopen).
  const [opened, setOpened] = useState(0)
  const [navigating, startNavigation] = useTransition()
  useNavigationPending(navigating)
  useEffect(() => {
    // Ctrl or ⌘ goes down before the K.
    const reach = (e: KeyboardEvent) => (e.key === "Control" || e.key === "Meta") && loadPalette()
    window.addEventListener("keydown", reach)
    return () => window.removeEventListener("keydown", reach)
  }, [])
  const Palette = palette.now
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) return setOpen(false)
        whenLoaded(palette, () => {
          setOpened(opened + 1)
          setOpen(true)
        })
      }}
    >
      <DialogTrigger
        shortcut="mod+k"
        aria-label="Search and quick actions"
        onPointerEnter={loadPalette}
        onFocus={loadPalette}
        className={cn(
          "inline-flex h-9 shrink-0 items-center gap-2 rounded-full text-sm text-muted-foreground transition-colors",
          THUMB,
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
        {Palette && (
          <Palette key={opened} {...props} open={open} close={() => setOpen(false)} go={(href) => startNavigation(() => router.push(href))} />
        )}
      </DialogContent>
    </Dialog>
  )
}

export function UserAvatar({ name, className }: { name: string; className?: string }) {
  return (
    <Avatar className={cn("inline-flex size-8 shrink-0 overflow-hidden rounded-full bg-secondary select-none", className)}>
      <AvatarFallback className="grid size-full place-items-center text-xs font-semibold text-secondary-foreground">
        {initials(name)}
      </AvatarFallback>
    </Avatar>
  )
}

