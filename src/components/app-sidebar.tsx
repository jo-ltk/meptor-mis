"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import {
  ArchiveIcon,
  DatabaseIcon,
  BanknoteIcon,
  MegaphoneIcon,
  TargetIcon,
  BriefcaseBusinessIcon,
  Building2Icon,
  CalendarDaysIcon,
  ChartColumnIcon,
  ChevronsUpDownIcon,
  ClipboardCheckIcon,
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
import { SidebarScroll } from "@/components/sidebar-scroll"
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
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar"
import { SidebarGlassWidget } from "@/components/sidebar-glass-widget"
import { authClient } from "@/lib/auth-client"
import type { ClientProfile } from "@/lib/client-profile"
import { navPathFor, pagesForRole } from "@/lib/nav"
import type { ModuleId, PartId } from "@/lib/modules/registry"
import { ROLE_LABEL, type Role } from "@/lib/permissions"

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
  palette: PaletteIcon,
  blocks: BlocksIcon,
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
      <SidebarScroll>{nav}</SidebarScroll>
      {/* A line of its own: without it a page link cut off at the end of the scrolling list ran straight into the organisation switcher. */}
      <SidebarFooter className="border-t border-border/70 pt-2.5">
        <SidebarGlassWidget />
        {footer}
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}

/** Navigation filtered by role (hiding items is convenience only – pages check permissions on the server). */
export function SidebarNav({
  role,
  profile = "full",
  canViewOrganisation = false,
  enabledModules,
  disabledParts,
  unavailable,
  followUpCount = 0,
}: {
  role: Role
  profile?: ClientProfile
  canViewOrganisation?: boolean
  enabledModules?: readonly ModuleId[]
  disabledParts?: readonly PartId[]
  unavailable?: readonly string[]
  followUpCount?: number
}) {
  // Same filtered list as the navbar search and the dashboard "Go to" menu (pagesForRole in src/lib/nav.ts).
  const groups = pagesForRole(role, { profile, enabled: enabledModules, disabledParts, unavailable, canViewOrganisation })
  const routePathname = usePathname()
  const searchParams = useSearchParams()
  const pathname = navPathFor(routePathname, searchParams.get("type"), searchParams.get("intent"))
  // Full location (path + query): some menu links differ only by query (?type=employer / ?type=hr_service),
  // so the drawer must also close when only the query changes.
  const search = searchParams.toString()
  const rawPathname = search ? `${routePathname}?${search}` : routePathname
  const { isMobile, setOpenMobile, drawerPathRef } = useSidebar()
  const router = useRouter()
  // Intent prefetch, one link at a time. Full prefetch on all ~29 sidebar links fired a full
  // server render (session + membership + org bundle + page data) for every link on every page
  // load; on the session pooler (15 backends/role, pool max 1 per instance) that burst is what
  // made the server "busy"/slow after a couple of test rounds. Links now prefetch={false} (Next 16:
  // never on viewport entry or hover) and only the link the user actually points at is warmed:
  // a short hover dwell (sweeping down the list warms nothing), keyboard focus, or touchstart.
  // Each href is warmed at most once per mount, and a new intent cancels the previous pending one,
  // so at most one intent prefetch is ever queued. The click itself still navigates immediately
  // (pending spinner below); a cold click streams the loading shell as before.
  const warmedHrefs = useRef(new Set<string>())
  const intentTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const warm = (href: string) => {
    if (href === rawPathname || warmedHrefs.current.has(href)) return
    warmedHrefs.current.add(href)
    router.prefetch(href)
  }
  const warmOnHover = (href: string) => {
    if (intentTimer.current) clearTimeout(intentTimer.current)
    intentTimer.current = setTimeout(() => warm(href), 120)
  }
  const cancelWarm = () => {
    if (intentTimer.current) clearTimeout(intentTimer.current)
    intentTimer.current = null
  }
  useEffect(() => cancelWarm, [])
  // Close the phone drawer once navigation lands, not on the click itself: closing (unmounting the
  // drawer) in the link's onClick could swallow that first click, so navigation needed a second tap.
  // Only on a *change* of path: this list lives inside the drawer, which mounts it each time it opens, so an
  // effect that also ran on mount closed the drawer the moment the hamburger opened it (the dead hamburger).
  const shownPath = useRef(rawPathname)
  // First-click feedback: the clicked item shows a spinner from the click itself, not only once the
  // (possibly slow) navigation lands. Cleared when the route changes, or after a safety timeout.
  const [pendingHref, setPendingHref] = useState<string | null>(null)
  useEffect(() => {
    if (shownPath.current === rawPathname) return
    shownPath.current = rawPathname
    setPendingHref(null)
    if (isMobile) setOpenMobile(false)
  }, [rawPathname, isMobile, setOpenMobile])
  // The check above misses a navigation that remounted this list (a Suspense fallback in between starts it afresh with
  // the new path), which left the drawer open: compare with the path the drawer was opened on as well.
  useEffect(() => {
    if (!isMobile) return
    if (drawerPathRef.current !== null && drawerPathRef.current !== rawPathname) setOpenMobile(false)
    drawerPathRef.current = rawPathname
  }, [rawPathname, isMobile, setOpenMobile, drawerPathRef])
  useEffect(() => {
    if (!pendingHref) return
    const giveUp = setTimeout(() => setPendingHref(null), 10_000)
    return () => clearTimeout(giveUp)
  }, [pendingHref])
  const isActive = (href: string) =>
    href === "/dashboard" ? pathname === "/dashboard" : pathname === href || pathname.startsWith(href + "/")
  // Only the most specific matching item is highlighted (e.g. Import history, not also Excel
  // imports; Branding, not also Settings): longest href wins, exactly one active item.
  const activeHref = groups
    .flatMap((g) => g.items)
    .filter((i) => isActive(i.href))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href
  // Once navigation lands on the clicked page it is simply active: keeping it "pending" for the
  // frame before the effect clears it highlighted two items at once during the transition.
  const effectivePendingHref = pendingHref && pendingHref !== activeHref ? pendingHref : null
  return (
    <>
      {groups.map((group) => {
        const items = group.items.filter((i) => !i.tabOf)
        return (
          <SidebarGroup key={group.label}>
            <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
            <SidebarMenu>
              {items.map((item) => {
                const Icon = ICONS[item.icon] ?? LayoutDashboardIcon
                const pending = effectivePendingHref === item.href
                return (
                  <SidebarMenuItem key={item.href}>
                    <SidebarMenuButton
                      // While a navigation is pending, only the clicked item is highlighted (as
                      // pending, below) — never the old page's item plus the clicked one together.
                      isActive={!effectivePendingHref && item.href === activeHref}
                      aria-busy={pending || undefined}
                      data-pending={pending || undefined}
                      className={pending ? "bg-sidebar-accent text-sidebar-accent-foreground" : undefined}
                      tooltip={item.title}
                      render={
                        // prefetch={false} + single intent prefetch (warm/warmOnHover above): warming all
                        // ~29 links on mount burst the session pool and made the whole app busy/slow.
                        <Link
                          href={item.href}
                          prefetch={false}
                          aria-label={item.title}
                          aria-current={!effectivePendingHref && item.href === activeHref ? "page" : undefined}
                          onMouseEnter={() => warmOnHover(item.href)}
                          onMouseLeave={cancelWarm}
                          onFocus={() => warm(item.href)}
                          onTouchStart={() => warm(item.href)}
                          onMouseDown={(e) => {
                            // A partly visible item (bottom of the scrollable list) used to spend the first
                            // click on focus-scrolling itself fully into view: the list moved between
                            // mousedown and mouseup, so the click landed elsewhere and only the second
                            // click navigated. Suppressing focus on pointer press keeps the item still;
                            // keyboard focus (Tab) still scrolls and shows the ring as before.
                            if (e.button === 0) e.preventDefault()
                          }}
                          onClick={(e) => {
                            // Tapping the page you are already on: no navigation follows, so close now.
                            if (isMobile && item.href === rawPathname) setOpenMobile(false)
                            else if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) setPendingHref(item.href)
                          }}
                        />
                      }
                    >
                      {pending ? <Loader2Icon className="animate-spin" aria-hidden /> : <Icon />}
                      <span className="group-data-[collapsible=icon]:hidden">{item.title}</span>
                      {pending && <span className="sr-only">Loading…</span>}
                    </SidebarMenuButton>
                    {item.href === "/dashboard/follow-ups" && followUpCount > 0 && (
                      <SidebarMenuBadge aria-label={`${followUpCount} follow-ups overdue or due today`} className="bg-destructive/10 font-semibold text-destructive">
                        {followUpCount > 99 ? "99+" : followUpCount}
                      </SidebarMenuBadge>
                    )}
                  </SidebarMenuItem>
                )
              })}
            </SidebarMenu>
          </SidebarGroup>
        )
      })}
    </>
  )
}

export function NavUser({ user }: { user: SidebarUser }) {
  const router = useRouter()
  const { isMobile } = useSidebar()
  const { resolvedTheme, setTheme } = useTheme()
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger render={<SidebarMenuButton size="lg" className="rounded-xl px-2 data-popup-open:bg-sidebar-accent" />}>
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
            <DropdownMenuItem render={<Link href="/dashboard/account/security" prefetch={false} />}>Account security</DropdownMenuItem>
            <DropdownMenuItem onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>
              {resolvedTheme === "dark" ? <SunIcon /> : <MoonIcon />}
              {resolvedTheme === "dark" ? "Light mode" : "Dark mode"}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={async () => {
                await authClient.signOut()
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
  )
}
