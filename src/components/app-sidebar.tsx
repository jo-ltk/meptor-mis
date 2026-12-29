"use client"

import { type ComponentProps, Fragment, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import {
  ArchiveIcon,
  DatabaseIcon,
  BanknoteIcon,
  MegaphoneIcon,
  TargetIcon,
  TrendingUpIcon,
  BriefcaseBusinessIcon,
  Building2Icon,
  CalendarDaysIcon,
  ChartColumnIcon,
  ChevronRightIcon,
  ChevronsUpDownIcon,
  ClipboardCheckIcon,
  EllipsisIcon,
  FileDownIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  HandshakeIcon,
  HistoryIcon,
  LayoutDashboardIcon,
  Loader2Icon,
  PaletteIcon,
  PhoneIcon,
  BlocksIcon,
  MessageCircleIcon,
  MessageSquareTextIcon,
  ShieldCheckIcon,
  PlugIcon,
  CalendarClockIcon,
  ReceiptIcon,
  SettingsIcon,
  ShieldIcon,
  SunIcon,
  UserPlusIcon,
  UsersIcon,
  WalletIcon,
  type LucideIcon,
} from "lucide-react"
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible"
import { FOCUS } from "@/components/sdk/styles"
import { Avatar } from "@/components/ui/avatar"
import { onReach } from "@/components/ui/on-reach"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar"
import type { SwitcherOrg } from "@/components/organisation-switcher"
import type { UserMenuProps } from "@/components/user-menu"
import { SidebarScene } from "@/components/sidebar-scene"
import { ThemeToggle } from "@/components/theme-toggle"
import type { ClientProfile } from "@/lib/client-profile"
import { useLiveBadges } from "@/lib/follow-up-pending"
import { navPathFor, pagesForRole, openInDrawer, sidebarRows, type NavBadges, type NavRow } from "@/lib/nav"
import type { ModuleId, PartId } from "@/lib/modules/registry"
import { ROLE_LABEL, type Role } from "@/lib/permissions"
import { formatInt, initials } from "@/lib/format"
import { cn } from "@/lib/utils"
import { GlidePill } from "@/components/sdk/glide-pill"

/** Icon names used in `src/lib/nav.ts` (shared with the top navbar). */
export const ICONS: Record<string, LucideIcon> = {
  "layout-dashboard": LayoutDashboardIcon,
  "calendar-days": CalendarDaysIcon,
  "chart-column": ChartColumnIcon,
  users: UsersIcon,
  "briefcase-business": BriefcaseBusinessIcon,
  "building-2": Building2Icon,
  "message-square-text": MessageSquareTextIcon,
  "shield-check": ShieldCheckIcon,
  plug: PlugIcon,
  "calendar-clock": CalendarClockIcon,
  "clipboard-check": ClipboardCheckIcon,
  receipt: ReceiptIcon,
  handshake: HandshakeIcon,
  wallet: WalletIcon,
  "file-spreadsheet": FileSpreadsheetIcon,
  history: HistoryIcon,
  "file-down": FileDownIcon,
  shield: ShieldIcon,
  settings: SettingsIcon,
  "file-text": FileTextIcon,
  archive: ArchiveIcon,
  database: DatabaseIcon,
  "user-plus": UserPlusIcon,
  banknote: BanknoteIcon,
  megaphone: MegaphoneIcon,
  target: TargetIcon,
  "trending-up": TrendingUpIcon,
  palette: PaletteIcon,
  blocks: BlocksIcon,
  ellipsis: EllipsisIcon,
  sun: SunIcon,
}

export type SidebarUser = { name: string; email: string; role: Role }

/** Sidebar shell: rendered immediately (no Suspense) so mobile/desktop hydration always matches. */
export function AppSidebar({
  nav,
  footer,
  brand,
  ...props
}: React.ComponentProps<typeof Sidebar> & { nav: React.ReactNode; footer: React.ReactNode; brand: React.ReactNode }) {
  return (
    <Sidebar collapsible="icon" variant="sidebar" {...props}>
      {/* Same height as the top bar. */}
      <SidebarHeader className="h-14 shrink-0 justify-center border-b border-border px-3 py-0">
        <div className="flex h-9 items-center justify-between gap-2 group-data-[collapsible=icon]:justify-center">
          {brand}
          <SidebarTrigger className="hidden text-muted-foreground lg:inline-flex" />
        </div>
      </SidebarHeader>
      {nav}
      {/* A line of its own: without it a page link cut off at the end of the scrolling list ran straight into the user menu. */}
      <SidebarFooter className="border-t border-border pt-2">{footer}</SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}

export type NavAccess = {
  profile?: ClientProfile
  canViewOrganisation?: boolean
  enabledModules?: readonly ModuleId[]
  disabledParts?: readonly PartId[]
  unavailable?: readonly string[]
}
type NavProps = NavAccess & { role: Role; name: string; badges?: NavBadges }

/**
 * The pages this user may open (hiding is convenience only – pages check permissions on the server), which one is current, which one was
 * just clicked, and the props of a link to one. The phone's menu is this same list in a drawer.
 */
function useNav({ role, profile, enabledModules, disabledParts, unavailable, canViewOrganisation }: NavProps) {
  // Same filtered list as the navbar search and the dashboard "Go to" menu (pagesForRole in src/lib/nav.ts).
  const groups = pagesForRole(role, { profile, enabled: enabledModules, disabledParts, unavailable, canViewOrganisation })
  const routePathname = usePathname()
  const searchParams = useSearchParams()
  const pathname = navPathFor(routePathname, searchParams.get("type"), searchParams.get("intent"))
  // Full location (path + query): some menu links differ only by query (?type=employer / ?type=hr_service),
  // so the drawer must also close when only the query changes.
  const search = searchParams.toString()
  const rawPathname = search ? `${routePathname}?${search}` : routePathname
  const router = useRouter()
  // Intent prefetch, one link at a time. Warming every link on page load burst the session pool and made the server
  // "busy". Links are prefetch={false} (Next 16: never on viewport entry or hover) and only the link the user points at
  // is warmed: a short hover dwell (sweeping down the list warms nothing), keyboard focus, or touchstart. Each href at
  // most once per mount, and a new intent cancels the pending one. The click itself still navigates immediately.
  const warmedHrefs = useRef(new Set<string>())
  const intentTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const warm = (href: string) => {
    if (href === rawPathname || warmedHrefs.current.has(href)) return
    warmedHrefs.current.add(href)
    router.prefetch(href)
  }
  const cancelWarm = () => {
    if (intentTimer.current) clearTimeout(intentTimer.current)
    intentTimer.current = null
  }
  const warmOnHover = (href: string) => {
    cancelWarm()
    intentTimer.current = setTimeout(() => warm(href), 120)
  }
  useEffect(() => cancelWarm, [])
  // First-click feedback: the clicked item shows a spinner from the click itself, not only once the
  // (possibly slow) navigation lands. Cleared when the route changes, or after a safety timeout.
  const shownPath = useRef(rawPathname)
  const [clickedHref, setClickedHref] = useState<string | null>(null)
  useEffect(() => {
    if (shownPath.current === rawPathname) return
    shownPath.current = rawPathname
    setClickedHref(null)
  }, [rawPathname])
  useEffect(() => {
    if (!clickedHref) return
    const giveUp = setTimeout(() => setClickedHref(null), 10_000)
    return () => clearTimeout(giveUp)
  }, [clickedHref])
  // Only the most specific matching item is highlighted (e.g. Import history, not also Excel
  // imports; Branding, not also Settings): longest href wins, exactly one active item.
  const currentHref = groups
    .flatMap((g) => g.items)
    .filter((i) => pathname === i.href || (i.href !== "/dashboard" && pathname.startsWith(i.href + "/")))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href
  // Once navigation lands on the clicked page it is simply active, not pending for one more frame.
  const pendingHref = clickedHref !== currentHref ? clickedHref : null
  const linkProps = (href: string) => ({
    href,
    prefetch: false,
    "aria-current": !pendingHref && href === currentHref ? ("page" as const) : undefined,
    "aria-busy": pendingHref === href || undefined,
    onMouseEnter: () => warmOnHover(href),
    onMouseLeave: cancelWarm,
    onFocus: () => warm(href),
    onTouchStart: () => warm(href),
    onMouseDown: (e: React.MouseEvent) => {
      // A partly visible item spent the first click on focus-scrolling itself into view: the list moved between
      // mousedown and mouseup and the click landed elsewhere. Keyboard focus (Tab) still scrolls and shows the ring.
      if (e.button === 0) e.preventDefault()
    },
    onClick: (e: React.MouseEvent) => {
      if (href !== rawPathname && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) setClickedHref(href)
    },
  })
  return { groups, currentHref, pendingHref, rawPathname, linkProps }
}

/** What waits on a row: its own page and, unless they are listed below it, the pages inside. */
function badgeOf(row: NavRow, badges: NavBadges, withPages = true) {
  const waiting = [row, ...(withPages ? row.items : [])].flatMap((r) => (r.href && badges[r.href]?.count ? [badges[r.href]] : []))
  const count = waiting.reduce((sum, b) => sum + b.count, 0)
  return count ? { text: count > 99 ? "99+" : String(count), label: waiting.map((b) => `${b.count} ${b.label}`).join(", ") } : null
}

const BADGE =
  "flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1.5 text-xs font-medium text-white tabular-nums dark:text-background"

function NavIcon({ name, pending }: { name: string; pending: boolean }) {
  const Icon = ICONS[name] ?? LayoutDashboardIcon
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!pending) return
    const timer = setTimeout(() => setSlow(true), 300)
    return () => {
      clearTimeout(timer)
      setSlow(false)
    }
  }, [pending])
  return slow ? <Loader2Icon className="animate-spin" aria-hidden /> : <Icon aria-hidden />
}

/** The icon of a main row, in a circle that fills on hover and on the current page. */
function RoundIcon(props: { name: string; pending: boolean }) {
  return (
    <span className="nav-circle grid size-9 shrink-0 place-items-center rounded-full bg-primary/8 text-primary transition-colors group-hover/menu-button:bg-primary group-hover/menu-button:text-primary-foreground lg:size-7 [&_svg]:size-4">
      <NavIcon {...props} />
    </span>
  )
}

/** How much of a list just opened has to be in sight: its heading and three pages. */
const PEEK = 140

/** The daily pages, always on screen, then "More" with everything else. One list is open at a time, so the menu stays short; on a phone "More" is always open. */
export function SidebarNav({ badges: served = {}, ...access }: NavProps) {
  const badges = useLiveBadges(served)
  const nav = useNav(access)
  const rows = sidebarRows(nav.groups, access.role)
  const { isMobile, state, setOpen, setOpenMobile, drawerPathRef } = useSidebar()
  const rail = state === "collapsed" && !isMobile
  // The list with the current page is open, unless the row is a page itself: Business Development shows the others as tabs. Opening
  // another list closes it; moving to another section starts afresh.
  const around = rows.find((r) => r.items.length && [r, ...r.items].some((i) => i.href === nav.currentHref))
  const home = around?.title ?? null
  const start = around?.href ? null : home
  const [section, setSection] = useState({ home, open: start })
  if (section.home !== home) setSection({ home, open: start })
  const openTitle = rail ? null : section.open

  // Close the phone drawer once navigation lands, not on the click itself: closing (unmounting the drawer) in the link's onClick could
  // swallow that first click. The path is kept outside this list, which a Suspense fallback can remount with the new path already set.
  const { rawPathname } = nav
  useEffect(() => {
    if (!isMobile) return
    if (drawerPathRef.current !== null && drawerPathRef.current !== rawPathname) setOpenMobile(false)
    drawerPathRef.current = rawPathname
  }, [rawPathname, isMobile, setOpenMobile, drawerPathRef])

  // Keep the current page, or the section just opened, in view on a short screen. The phone drawer has its lists open from the start.
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const box = list.current
    const panel = box?.querySelector("[data-nav-pages]")
    const current = panel?.querySelector('[aria-current="page"]') ?? (isMobile || !panel ? box?.querySelector('[aria-current="page"]') : null)
    if (current) current.scrollIntoView({ block: "nearest" })
    else if (box && panel) {
      // Only its first few pages: bringing the whole list into view pushed the daily pages off the top.
      const { top, height } = panel.getBoundingClientRect()
      box.scrollTop += Math.max(0, top + Math.min(height, PEEK) - box.getBoundingClientRect().bottom)
    }
    if (!box || isMobile) return
    // Never half a row under the logo.
    const edge = box.getBoundingClientRect().top
    const cut = [...box.querySelectorAll("a, button")].map((e) => e.getBoundingClientRect()).find((r) => r.top < edge - 1 && r.bottom > edge + 1)
    if (cut) box.scrollTop += cut.bottom - edge
  }, [nav.currentHref, openTitle, isMobile])

  const link = (href: string, title: string) => {
    const props = nav.linkProps(href)
    return (
      <Link
        {...props}
        aria-label={title}
        onClick={(e) => {
          props.onClick(e)
          // Tapping the page you are already on: no navigation follows, so close now.
          if (isMobile && href === rawPathname) setOpenMobile(false)
        }}
      />
    )
  }

  const renderRow = (row: NavRow) => {
    const fixed = isMobile && openInDrawer(rows, row)
    const open = fixed || openTitle === row.title
    const badge = badgeOf(row, badges, !open)
    const pending = !!row.href && nav.pendingHref === row.href
    const here = nav.currentHref === row.href || (!open && home === row.title)
    const button = {
      isActive: !nav.pendingHref && here,
      tooltip: row.title,
      // The room of the number and the arrow is kept free, so a long name is never under them.
      className: cn("px-1", badge && (row.items.length && !fixed ? "pe-20 lg:pe-16" : "pe-12")),
    }
    const face = (
      <>
        <RoundIcon name={row.icon} pending={pending} />
        <span className="group-data-[collapsible=icon]:hidden">{row.title}</span>
      </>
    )
    const chevron = (
      <ChevronRightIcon
        aria-hidden
        className={cn(
          "transition-transform motion-reduce:transition-none group-data-[collapsible=icon]:hidden",
          open && "rotate-90",
        )}
      />
    )
    const count = badge && (
      <SidebarMenuBadge
        className={cn(
          BADGE,
          "top-3! right-2 lg:top-2! group-data-[collapsible=icon]:top-0! group-data-[collapsible=icon]:right-0 group-data-[collapsible=icon]:flex group-data-[collapsible=icon]:size-2.5 group-data-[collapsible=icon]:min-w-0 group-data-[collapsible=icon]:p-0 group-data-[collapsible=icon]:text-[0px]",
          row.items.length > 0 && !fixed && "right-11 lg:right-8",
        )}
      >
        <span aria-hidden>{badge.text}</span>
        <span className="sr-only">{badge.label}</span>
      </SidebarMenuBadge>
    )
    if (!row.items.length)
      return (
        <SidebarMenuItem key={row.title}>
          <SidebarMenuButton {...button} render={link(row.href!, row.title)}>
            {face}
          </SidebarMenuButton>
          {count}
        </SidebarMenuItem>
      )
    return (
      <Collapsible
        key={row.title}
        open={open}
        onOpenChange={(next) => {
          // The icon rail has no room for a list: a section opens the sidebar first.
          if (rail) setOpen(true)
          setSection({ home, open: next || rail ? row.title : null })
        }}
        render={<SidebarMenuItem />}
      >
        {row.href ? (
          <>
            <SidebarMenuButton {...button} render={link(row.href, row.title)}>
              {face}
            </SidebarMenuButton>
            <CollapsibleTrigger
              aria-label={`${row.title} pages`}
              className={cn(
                "absolute top-0 right-0 grid size-11 cursor-pointer place-items-center rounded-full text-muted-foreground hover:text-foreground group-data-[collapsible=icon]:hidden lg:size-9 [&_svg]:size-4",
                FOCUS,
                (button.isActive || pending) && "text-sidebar-primary-foreground hover:text-sidebar-primary-foreground",
                fixed && "hidden",
              )}
            >
              {chevron}
            </CollapsibleTrigger>
          </>
        ) : fixed ? null : (
          <CollapsibleTrigger aria-label={row.title} render={<SidebarMenuButton {...button} />}>
            {face}
            <span className="mr-2.5 ml-auto group-data-[collapsible=icon]:hidden lg:mr-1.5">
              {chevron}
            </span>
          </CollapsibleTrigger>
        )}
        {count}
        <CollapsiblePanel
          data-nav-pages=""
          className="transition-[opacity,translate] data-starting-style:-translate-y-1 data-starting-style:opacity-0 motion-reduce:transition-none"
        >
          <SidebarMenuSub className={cn("mt-1 mr-0 mb-2 gap-0.5", fixed && !row.href ? "ml-0" : "ml-5 border-l border-sidebar-border pl-2.5")}>
            {row.items.map((item, i) => {
              const waiting = badgeOf({ ...item, items: [] }, badges)
              return (
                <Fragment key={item.href}>
                  {item.section && item.section !== row.items[i - 1]?.section && (
                    <li className="px-3 pt-4 pb-1 text-caption text-muted-foreground lg:pt-3 lg:first:pt-1">{item.section}</li>
                  )}
                  <SidebarMenuSubItem>
                    <SidebarMenuSubButton
                      isActive={!nav.pendingHref && item.href === nav.currentHref}
                      className="h-11 gap-2.5 rounded-full text-sm! max-lg:px-1 lg:h-8 lg:gap-2"
                      render={link(item.href, item.title)}
                    >
                      <span className="grid shrink-0 place-items-center max-lg:size-9 max-lg:rounded-full max-lg:bg-primary/8 max-lg:text-primary in-data-active:bg-transparent in-data-active:text-inherit [&_svg]:size-4">
                        <NavIcon name={item.icon} pending={nav.pendingHref === item.href} />
                      </span>
                      <span>{item.title}</span>
                      {waiting && (
                        <span className={cn(BADGE, "ml-auto")}>
                          <span aria-hidden>{waiting.text}</span>
                        </span>
                      )}
                    </SidebarMenuSubButton>
                    {waiting && <span className="sr-only">{waiting.label}</span>}
                  </SidebarMenuSubItem>
                </Fragment>
              )
            })}
          </SidebarMenuSub>
        </CollapsiblePanel>
      </Collapsible>
    )
  }

  const waiting = (href: string) => (nav.groups.some((g) => g.items.some((i) => i.href === href)) && badges[href]?.count) || 0
  const calls = waiting("/dashboard/follow-ups") && (badges["/dashboard/follow-ups"].calls ?? 0)
  const late = waiting("/dashboard/invoices")
  const next = calls
    ? { icon: PhoneIcon, text: `${formatInt(calls)} ${calls === 1 ? "person" : "people"} to call`, link: nav.linkProps("/dashboard/follow-ups") }
    : late
      ? { icon: WalletIcon, text: `${formatInt(late)} late ${late === 1 ? "payment" : "payments"}`, link: nav.linkProps("/dashboard/invoices") }
      : null

  return (
    <>
      {/* No CSS mask on this list: a masked scroller inside the phone drawer (browser top layer) can paint as an empty panel. */}
      <SidebarContent ref={list} className="flex-initial scroll-pb-6 pb-6">
        <SidebarGroup>
          <GlidePill tint />
          <SidebarMenu>{rows.map(renderRow)}</SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
      <SidebarScene name={access.name} next={next} />
    </>
  )
}

/** Shown only when this user has the assistant (assistant-widget.tsx puts data-assistant on the page). */
function AssistantButton() {
  const { openMobile, setOpenMobile } = useSidebar()
  // Fetched while the menu is open, so the first tap answers at once on a slow connection too.
  useEffect(() => {
    if (openMobile && document.documentElement.hasAttribute("data-assistant")) import("@/components/assistant/assistant-chat").catch(() => {})
  }, [openMobile])
  return (
    <button
      type="button"
      aria-label="Open Meptor AI Assistant"
      onClick={() => {
        setOpenMobile(false)
        window.dispatchEvent(new Event("meptor:assistant"))
      }}
      className={cn(
        "hidden size-11 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-sidebar-accent hover:text-foreground sm:hidden! in-data-assistant:grid [&_svg]:size-5",
        FOCUS,
      )}
    >
      <MessageCircleIcon aria-hidden />
    </button>
  )
}

const UserMenu = onReach<UserMenuProps>(() => import("@/components/user-menu").then((m) => m.default))
const BigButton = (props: ComponentProps<"button">) => <SidebarMenuButton size="lg" {...props} />

export function NavUser({
  user,
  organisations,
  activeOrganisationId,
}: {
  user: SidebarUser
  organisations: SwitcherOrg[]
  activeOrganisationId: string | null
}) {
  return (
    <div className="flex items-center gap-1">
      <SidebarMenu className="min-w-0 flex-1">
        <SidebarMenuItem>
          <UserMenu
            user={user}
            organisations={organisations}
            activeOrganisationId={activeOrganisationId}
            as={BigButton}
            trigger={{
              ...{ "data-testid": "user-menu-trigger" },
              className: "rounded-xl px-2 data-open:bg-sidebar-accent",
              children: (
                <>
                  <Avatar className="bg-secondary text-xs font-medium text-secondary-foreground">{initials(user.name)}</Avatar>
                  <div className="grid flex-1 text-left text-sm leading-tight group-data-[collapsible=icon]:hidden">
                    <span className="truncate font-medium">{user.name}</span>
                    <span className="truncate text-xs text-muted-foreground">{ROLE_LABEL[user.role]}</span>
                  </div>
                  <ChevronsUpDownIcon className="ml-auto size-4 text-muted-foreground group-data-[collapsible=icon]:hidden" />
                </>
              ),
            }}
          />
        </SidebarMenuItem>
      </SidebarMenu>
      {/* Phones: the assistant is opened from here, so no round button lies over the page. */}
      <AssistantButton />
      {/* The top bar has no room for it on a phone. */}
      <ThemeToggle
        className={cn("grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-sidebar-accent hover:text-foreground sm:hidden [&_svg]:size-5", FOCUS)}
      />
    </div>
  )
}
