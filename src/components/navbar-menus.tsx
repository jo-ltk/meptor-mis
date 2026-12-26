"use client"

import { Fragment, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  BriefcaseBusinessIcon,
  CheckIcon,
  CircleUserRoundIcon,
  EyeIcon,
  HistoryIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  ShieldCheckIcon,
  ShieldIcon,
  SunIcon,
  Trash2Icon,
  UserSearchIcon,
  type LucideIcon,
} from "lucide-react"
import { useTheme } from "next-themes"
import { toast } from "sonner"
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
import { leaveDemoRole, viewAsDemoRole } from "@/app/(app)/dashboard/demo-role-actions"
import { AREA_ICON, iconFor, UserAvatar, type NavbarUser, type RecentPage } from "@/components/app-navbar"
import { confirmDialog } from "@/components/confirm-dialog"
import { MENU_ITEM, MENU_LABEL, POPUP } from "@/components/sdk/styles"
import type { Reached } from "@/components/ui/on-reach"
import { MODULE_IDS } from "@/lib/modules/registry"
import { MODULE_LABEL, type NavAction } from "@/lib/nav"
import { ROLE_LABEL, ROLES, type Role } from "@/lib/permissions"
import { answerOf } from "@/lib/use-action"
import { useOpen } from "@/lib/use-open"
import { cn } from "@/lib/utils"

// The menus of the top bar, loaded when their button is reached.

const SEPARATOR = "mx-1 my-1 h-px bg-border"

function timeAgo(at: number) {
  const mins = Math.round((Date.now() - at) / 60000)
  if (mins < 1) return "just now"
  if (mins < 60) return `${mins} min ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.round(hours / 24)
  return days === 1 ? "yesterday" : `${days} days ago`
}

/** "+ New": start a record from anywhere, grouped by module. */
export function CreateMenu({ actions, trigger, startOpen }: Reached & { actions: NavAction[] }) {
  const groups = MODULE_IDS.map((module) => ({ module, items: actions.filter((a) => a.module === module) })).filter(
    (g) => g.items.length > 0,
  )
  return (
    <Menu {...useOpen(undefined, startOpen)}>
      <MenuTrigger {...trigger} />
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
export function RecentMenu({ recent, onClear, trigger, startOpen }: Reached & { recent: RecentPage[]; onClear: () => void }) {
  return (
    <Menu {...useOpen(undefined, startOpen)} onAction={(value) => value === "clear" && onClear()}>
      <MenuTrigger {...trigger} />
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

const THEMES: { value: string; label: string; icon: LucideIcon }[] = [
  { value: "light", label: "Light", icon: SunIcon },
  { value: "dark", label: "Dark", icon: MoonIcon },
  { value: "system", label: "System", icon: MonitorIcon },
]

const DEMO_ROLE_ICON: Record<Role, LucideIcon> = {
  admin: ShieldIcon,
  manager: BriefcaseBusinessIcon,
  employee: CircleUserRoundIcon,
  recruiter: UserSearchIcon,
  viewer: EyeIcon,
}

/** demoRole: current role of the role preview switcher, or null when it is hidden (not an administrator). */
export function ProfileMenu({ user, demoRole, trigger, startOpen }: Reached & { user: NavbarUser; demoRole: Role | null }) {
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
    <Menu {...useOpen(undefined, startOpen)} onAction={(value) => value === "sign-out" && void signOut()}>
      <MenuTrigger {...trigger} />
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
