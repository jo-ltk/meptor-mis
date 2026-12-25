"use client"

import { Fragment, useEffect, useRef, useState } from "react"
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
  LogOutIcon,
  MoonIcon,
  PaletteIcon,
  PhoneIcon,
  BlocksIcon,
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
import { useTheme } from "next-themes"
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible"
import { FOCUS } from "@/components/sdk/styles"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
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
import { OrganisationMenuItems, type SwitcherOrg } from "@/components/organisation-switcher"
import { SidebarScene } from "@/components/sidebar-scene"
import { ThemeToggle } from "@/components/theme-toggle"
import type { ClientProfile } from "@/lib/client-profile"
import { navPathFor, pagesForRole, phoneTabs, sidebarRows, type NavBadges, type NavRow } from "@/lib/nav"
import type { ModuleId, PartId } from "@/lib/modules/registry"
import { ROLE_LABEL, type Role } from "@/lib/permissions"
import { cn } from "@/lib/utils"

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
}

export type SidebarUser = { name: string; email: string; role: Role }

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("")
}

/** Sidebar shell: rendered immediately (no Suspense) so mobile/desktop hydration always matches. */
export function AppSidebar({
  nav,
  footer,
  brand,
  ...props
}: React.ComponentProps<typeof Sidebar> & { nav: React.ReactNode; footer: React.ReactNode; brand: React.ReactNode }) {
  return (
    <Sidebar collapsible="icon" variant="sidebar" {...props}>
      {/* Same height and bottom line as the top navbar (h-14 + border-b), so the two read as one bar. */}
      <SidebarHeader className="h-14 shrink-0 justify-center border-b border-border/70 px-3 py-0">
        <div className="flex h-9 items-center justify-between gap-2 group-data-[collapsible=icon]:justify-center">
          {brand}
          <SidebarTrigger className="hidden text-muted-foreground lg:inline-flex" />
        </div>
      </SidebarHeader>
      {nav}
      {/* A line of its own: without it a page link cut off at the end of the scrolling list ran straight into the user menu. */}
      <SidebarFooter className="border-t border-border/70 pt-2.5">{footer}</SidebarFooter>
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
 * just clicked, and the props of a link to one. Shared by the sidebar, the phone drawer and the phone tabs.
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
  "flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1.5 text-xs font-semibold text-white tabular-nums dark:text-background"

function NavIcon({ name, pending }: { name: string; pending: boolean }) {
  const Icon = ICONS[name] ?? LayoutDashboardIcon
  return pending ? <Loader2Icon className="animate-spin" aria-hidden /> : <Icon aria-hidden />
}

/** The icon of a menu row, in a circle that fills on hover and on the current page. */
function RoundIcon(props: { name: string; pending: boolean }) {
  return (
    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary/8 text-primary transition-colors group-hover/menu-button:bg-primary group-hover/menu-button:text-primary-foreground group-data-active/menu-button:bg-white/15 group-data-active/menu-button:text-inherit motion-reduce:transition-none lg:size-7">
      <NavIcon {...props} />
    </span>
  )
}

/** The daily pages, always on screen, then "More" with everything else, then the scene in the room that is left. One list is open at a time, so the menu stays short. */
export function SidebarNav({ badges = {}, ...access }: NavProps) {
  const nav = useNav(access)
  const rows = sidebarRows(nav.groups)
  const { isMobile, state, setOpen, setOpenMobile, drawerPathRef } = useSidebar()
  const rail = state === "collapsed" && !isMobile
  // The section of the current page is open. Opening another one closes it; moving to another section starts afresh.
  const home = rows.find((r) => r.items.length && [r, ...r.items].some((i) => i.href === nav.currentHref))?.title ?? null
  const [section, setSection] = useState({ home, open: home })
  if (section.home !== home) setSection({ home, open: home })
  const openTitle = rail ? null : section.open

  // Close the phone drawer once navigation lands, not on the click itself: closing (unmounting the drawer) in the link's onClick could
  // swallow that first click. The path is kept outside this list, which a Suspense fallback can remount with the new path already set.
  const { rawPathname } = nav
  useEffect(() => {
    if (!isMobile) return
    if (drawerPathRef.current !== null && drawerPathRef.current !== rawPathname) setOpenMobile(false)
    drawerPathRef.current = rawPathname
  }, [rawPathname, isMobile, setOpenMobile, drawerPathRef])

  // Keep the current page, or the section just opened, in view on a short screen.
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const panel = list.current?.querySelector("[data-nav-pages]")
    const target = panel?.querySelector('[aria-current="page"]') ?? panel ?? list.current?.querySelector('[aria-current="page"]')
    target?.scrollIntoView({ block: "nearest" })
  }, [nav.currentHref, openTitle])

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
    const open = openTitle === row.title
    const badge = badgeOf(row, badges, !open)
    const pending = !!row.href && nav.pendingHref === row.href
    const here = nav.currentHref === row.href || (!open && home === row.title)
    const button = {
      isActive: !nav.pendingHref && here,
      tooltip: row.title,
      className: cn("px-1", pending && "bg-sidebar-accent text-sidebar-accent-foreground", open && !here && "font-medium text-foreground"),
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
          "transition-transform duration-150 motion-reduce:transition-none group-data-[collapsible=icon]:hidden",
          open && "rotate-90",
        )}
      />
    )
    const count = badge && (
      <SidebarMenuBadge
        className={cn(
          BADGE,
          "top-3! right-2 lg:top-2! group-data-[collapsible=icon]:top-0! group-data-[collapsible=icon]:right-0 group-data-[collapsible=icon]:flex group-data-[collapsible=icon]:size-2.5 group-data-[collapsible=icon]:min-w-0 group-data-[collapsible=icon]:p-0 group-data-[collapsible=icon]:text-[0px]",
          row.items.length > 0 && "right-11 lg:right-9",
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
                button.isActive && "text-sidebar-primary-foreground hover:text-sidebar-primary-foreground",
              )}
            >
              {chevron}
            </CollapsibleTrigger>
          </>
        ) : (
          <CollapsibleTrigger aria-label={row.title} render={<SidebarMenuButton {...button} />}>
            {face}
            <span className="mr-2.5 ml-auto text-muted-foreground group-data-active/menu-button:text-inherit group-data-[collapsible=icon]:hidden lg:mr-1.5">
              {chevron}
            </span>
          </CollapsibleTrigger>
        )}
        {count}
        <CollapsiblePanel
          data-nav-pages=""
          className="transition-[opacity,translate] duration-150 data-starting-style:-translate-y-1 data-starting-style:opacity-0 motion-reduce:transition-none"
        >
          <SidebarMenuSub className="mt-1 mr-0 mb-2 ml-5 gap-0.5 pr-0">
            {row.items.map((item, i) => {
              const waiting = badgeOf({ ...item, items: [] }, badges)
              return (
                <Fragment key={item.href}>
                  {item.section && item.section !== row.items[i - 1]?.section && (
                    <li className="px-2 pt-3 pb-1 text-caption text-muted-foreground first:pt-1">{item.section}</li>
                  )}
                  <SidebarMenuSubItem>
                    <SidebarMenuSubButton
                      isActive={!nav.pendingHref && item.href === nav.currentHref}
                      className="h-10 data-active:font-medium lg:h-8"
                      render={link(item.href, item.title)}
                    >
                      {nav.pendingHref === item.href && <Loader2Icon className="animate-spin" aria-hidden />}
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
    ? { icon: PhoneIcon, text: `${calls} ${calls === 1 ? "person" : "people"} to call`, link: nav.linkProps("/dashboard/follow-ups") }
    : late
      ? { icon: WalletIcon, text: `${late} late ${late === 1 ? "payment" : "payments"}`, link: nav.linkProps("/dashboard/invoices") }
      : null

  return (
    <>
      {/* No CSS mask on this list: a masked scroller inside the phone drawer (browser top layer) can paint as an empty panel. */}
      <SidebarContent ref={list} className="flex-initial scroll-pb-6 pb-6">
        <SidebarGroup>
          <SidebarMenu>{rows.map(renderRow)}</SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
      <SidebarScene name={access.name} next={next} />
    </>
  )
}

/** Below 1024px: the five daily pages under the thumb, on every page. The menu button at the top opens the full list. */
export function PhoneTabs({ badges = {}, ...access }: NavProps) {
  const nav = useNav(access)
  const tabs = phoneTabs(nav.groups)
  // A page inside Business Development lights up BD, unless it has a tab of its own.
  const current = tabs.find((t) => t.href === nav.currentHref) ?? tabs.find((t) => t.items.some((i) => i.href === nav.currentHref))
  return (
    <nav
      aria-label="Daily pages"
      className="fixed inset-x-0 bottom-0 z-40 h-(--app-tabs-h) border-t border-border bg-card pb-[env(safe-area-inset-bottom)] lg:hidden print:hidden"
    >
      <ul className="mx-auto flex h-full max-w-xl">
        {tabs.map((tab) => {
          const badge = badgeOf(tab, badges)
          const active = !nav.pendingHref && tab === current
          const pending = nav.pendingHref === tab.href
          return (
            <li key={tab.href} className="min-w-0 flex-1">
              <Link
                {...nav.linkProps(tab.href!)}
                aria-label={badge ? `${tab.title}, ${badge.label}` : tab.title}
                className={cn(
                  "group flex h-full flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] leading-4 font-medium text-muted-foreground [-webkit-tap-highlight-color:transparent]",
                  FOCUS,
                  "focus-visible:ring-inset focus-visible:ring-offset-0",
                  (active || pending) && "text-primary",
                )}
              >
                <span
                  className={cn(
                    "relative grid h-7 w-12 place-items-center rounded-full transition-[background-color,scale] duration-150 group-active:scale-90 motion-reduce:transition-none [&_svg]:size-5",
                    active && "bg-secondary",
                  )}
                >
                  <NavIcon name={tab.icon} pending={pending} />
                  {badge && (
                    <span aria-hidden className={cn(BADGE, "absolute -top-1 left-7 h-4 min-w-4 px-1 text-[10px] ring-2 ring-card")}>
                      {badge.text}
                    </span>
                  )}
                </span>
                <span className="max-w-full truncate px-0.5">{tab.title}</span>
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

export function NavUser({
  user,
  organisations,
  activeOrganisationId,
}: {
  user: SidebarUser
  organisations: SwitcherOrg[]
  activeOrganisationId: string | null
}) {
  const router = useRouter()
  const { isMobile } = useSidebar()
  const { resolvedTheme, setTheme } = useTheme()
  return (
    <div className="flex items-center gap-1">
      <SidebarMenu className="min-w-0 flex-1">
        <SidebarMenuItem>
          <DropdownMenu>
            <DropdownMenuTrigger
              data-testid="user-menu-trigger"
              render={<SidebarMenuButton size="lg" className="rounded-xl px-2 data-popup-open:bg-sidebar-accent" />}
            >
              <Avatar className="size-8">
                <AvatarFallback className="bg-secondary text-xs font-semibold text-secondary-foreground">
                  {initials(user.name)}
                </AvatarFallback>
              </Avatar>
              <div className="grid flex-1 text-left text-sm leading-tight group-data-[collapsible=icon]:hidden">
                <span className="truncate font-medium">{user.name}</span>
                <span className="truncate text-xs text-muted-foreground">{ROLE_LABEL[user.role]}</span>
              </div>
              <ChevronsUpDownIcon className="ml-auto size-4 text-muted-foreground group-data-[collapsible=icon]:hidden" />
            </DropdownMenuTrigger>
            <DropdownMenuContent className="min-w-56" side={isMobile ? "bottom" : "right"} align="end">
              <DropdownMenuGroup>
                <DropdownMenuLabel className="font-normal">
                  <div className="grid text-left text-sm leading-tight">
                    <span className="truncate font-medium text-foreground">{user.name}</span>
                    <span className="text-xs break-all text-muted-foreground">{user.email}</span>
                  </div>
                </DropdownMenuLabel>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <OrganisationMenuItems organisations={organisations} activeOrganisationId={activeOrganisationId} />
              <DropdownMenuItem render={<Link href="/dashboard/account/security" prefetch={false} />}>Account security</DropdownMenuItem>
              <DropdownMenuItem onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>
                {resolvedTheme === "dark" ? <SunIcon /> : <MoonIcon />}
                {resolvedTheme === "dark" ? "Light mode" : "Dark mode"}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={async () => {
                  await (await import("@/lib/auth-client")).authClient.signOut()
                  router.replace("/")
                }}
              >
                <LogOutIcon />
                Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </SidebarMenuItem>
      </SidebarMenu>
      {/* The top bar has no room for it on a phone. */}
      <ThemeToggle
        className={cn("grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-sidebar-accent hover:text-foreground sm:hidden [&_svg]:size-5", FOCUS)}
      />
    </div>
  )
}
