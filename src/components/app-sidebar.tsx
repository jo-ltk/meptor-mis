"use client"

import { useEffect, useRef } from "react"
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
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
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
      <SidebarContent>{nav}</SidebarContent>
      <SidebarFooter>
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
}: {
  role: Role
  profile?: ClientProfile
  canViewOrganisation?: boolean
  enabledModules?: readonly ModuleId[]
  disabledParts?: readonly PartId[]
  unavailable?: readonly string[]
}) {
  // Same filtered list as the navbar search and the dashboard "Go to" menu (pagesForRole in src/lib/nav.ts).
  const groups = pagesForRole(role, { profile, enabled: enabledModules, disabledParts, unavailable, canViewOrganisation })
  const routePathname = usePathname()
  const searchParams = useSearchParams()
  const pathname = navPathFor(routePathname, searchParams.get("type"))
  // Full location (path + query): some menu links differ only by query (?type=employer / ?type=hr_service),
  // so the drawer must also close when only the query changes.
  const search = searchParams.toString()
  const rawPathname = search ? `${routePathname}?${search}` : routePathname
  const { isMobile, setOpenMobile } = useSidebar()
  // Close the phone drawer once navigation lands, not on the click itself: closing (unmounting the
  // drawer) in the link's onClick could swallow that first click, so navigation needed a second tap.
  // Only on a *change* of path: this list lives inside the drawer, which mounts it each time it opens, so an
  // effect that also ran on mount closed the drawer the moment the hamburger opened it (the dead hamburger).
  const shownPath = useRef(rawPathname)
  useEffect(() => {
    if (shownPath.current === rawPathname) return
    shownPath.current = rawPathname
    if (isMobile) setOpenMobile(false)
  }, [rawPathname, isMobile, setOpenMobile])
  const isActive = (href: string) =>
    href === "/dashboard" ? pathname === "/dashboard" : pathname === href || pathname.startsWith(href + "/")
  const activeHref = groups
    .flatMap((g) => g.items)
    .filter((i) => isActive(i.href))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href
  return (
    <>
      {groups.map((group) => {
        const items = group.items
        return (
          <SidebarGroup key={group.label}>
            <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
            <SidebarMenu>
              {items.map((item) => {
                const Icon = ICONS[item.icon] ?? LayoutDashboardIcon
                return (
                  <SidebarMenuItem key={item.href}>
                    <SidebarMenuButton
                      isActive={item.href === activeHref}
                      tooltip={item.title}
                      render={
                        // Default Link prefetch (the loading shell for dynamic pages): sidebar links are
                        // the app's main navigation, so they must be warm before the click. The old
                        // disabled prefetch + hover prefetch raced the click itself, which made
                        // the first click feel swallowed while the route fetched cold (4-15s skeleton).
                        <Link
                          href={item.href}
                          aria-label={item.title}
                          aria-current={item.href === activeHref ? "page" : undefined}
                          onMouseDown={(e) => {
                            // A partly visible item (bottom of the scrollable list) used to spend the first
                            // click on focus-scrolling itself fully into view: the list moved between
                            // mousedown and mouseup, so the click landed elsewhere and only the second
                            // click navigated. Suppressing focus on pointer press keeps the item still;
                            // keyboard focus (Tab) still scrolls and shows the ring as before.
                            if (e.button === 0) e.preventDefault()
                          }}
                          onClick={() => {
                            // Tapping the page you are already on: no navigation follows, so close now.
                            if (isMobile && item.href === rawPathname) setOpenMobile(false)
                          }}
                        />
                      }
                    >
                      <Icon />
                      <span className="group-data-[collapsible=icon]:hidden">{item.title}</span>
                    </SidebarMenuButton>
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
                  <span className="truncate text-xs text-muted-foreground">{user.email}</span>
                </div>
              </DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem render={<Link href="/dashboard/account/security" />}>Account security</DropdownMenuItem>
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
