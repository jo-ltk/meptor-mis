"use client"

import { Fragment, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  BriefcaseBusinessIcon,
  CheckIcon,
  CircleUserRoundIcon,
  EyeIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  ShieldCheckIcon,
  ShieldIcon,
  SparklesIcon,
  SunIcon,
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
  MenuItemIcon,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@ui-sdk/react/menu"
import { leaveDemoRole, viewAsDemoRole } from "@/app/(app)/dashboard/demo-role-actions"
import { iconFor, UserAvatar, type NavbarUser } from "@/components/app-navbar"
import { confirmDialog } from "@/components/confirm-dialog"
import { MENU_ITEM, MENU_LABEL, POPUP } from "@/components/sdk/styles"
import type { Reached } from "@/components/ui/on-reach"
import { MODULE_IDS } from "@/lib/modules/registry"
import { ACTION_LABEL, type NavAction } from "@/lib/nav"
import { ROLE_LABEL, ROLES, type Role } from "@/lib/permissions"
import { answerOf } from "@/lib/use-action"
import { startTour } from "@/lib/tour"
import { useOpen } from "@/lib/use-open"
import { cn } from "@/lib/utils"

// The menus of the top bar, loaded when their button is reached.

const SEPARATOR = "mx-1 my-1 h-px bg-border"

/** "+ New": start a record from anywhere, grouped by module. Two columns; on a phone, tiles two in a row, so it fits without scrolling. */
export function CreateMenu({ actions, trigger, startOpen }: Reached & { actions: NavAction[] }) {
  const groups = ([...MODULE_IDS, "finance"] as const).map((module) => ({ module, items: actions.filter((a) => a.module === module) })).filter(
    (g) => g.items.length > 0,
  )
  // Business Development has as many entries as the others together.
  const columns = [
    groups.filter((g) => g.module !== "business-development"),
    groups.filter((g) => g.module === "business-development"),
  ].filter((c) => c.length > 0)
  const two = columns.length > 1
  return (
    <Menu {...useOpen(undefined, startOpen)}>
      <MenuTrigger {...trigger} />
      <MenuContent
        align="end"
        sideOffset={8}
        collisionPadding={12}
        className={cn(
          POPUP,
          "max-h-(--available-height) w-[calc(100vw-1.5rem)] overflow-y-auto overscroll-contain rounded-xl p-2",
          two ? "sm:w-[min(38rem,calc(100vw-1.5rem))]" : "sm:w-80",
        )}
      >
        <div className={cn(two && "sm:grid sm:grid-cols-2")}>
          {columns.map((column, c) => (
            <div
              key={column[0].module}
              className={cn(
                two && c === 0 && "sm:pr-2",
                c > 0 && "border-border max-sm:mt-2 max-sm:border-t max-sm:pt-1 sm:border-l sm:pl-2",
              )}
            >
              {column.map((g, i) => (
                <Fragment key={g.module}>
                  {i > 0 && <MenuSeparator className={cn(SEPARATOR, "max-sm:mx-0 max-sm:mt-2")} />}
                  <MenuGroup>
                    <MenuGroupLabel className={cn(MENU_LABEL, "px-2")}>{ACTION_LABEL[g.module]}</MenuGroupLabel>
                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-1 sm:gap-0">
                      {g.items.map((a) => {
                        const Icon = iconFor(a.icon)
                        return (
                          <MenuItem
                            key={a.href}
                            render={<Link href={a.href} prefetch={false} />}
                            className={cn(
                              MENU_ITEM,
                              "group/new rounded-lg p-2 max-sm:min-h-12 max-sm:bg-muted/60 max-sm:last:odd:col-span-2 [&_svg]:text-inherit",
                            )}
                          >
                            <MenuItemIcon className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/8 text-primary transition-colors group-data-highlighted/new:bg-primary group-data-highlighted/new:text-primary-foreground motion-reduce:transition-none">
                              <Icon aria-hidden />
                            </MenuItemIcon>
                            <span className="grid min-w-0 leading-snug">
                              <span className="font-medium text-foreground">{a.title}</span>
                              <span className="truncate text-xs text-muted-foreground max-sm:hidden">{a.hint}</span>
                            </span>
                          </MenuItem>
                        )
                      })}
                    </div>
                  </MenuGroup>
                </Fragment>
              ))}
            </div>
          ))}
        </div>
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
    <Menu {...useOpen(undefined, startOpen)} onAction={(value) => (value === "tour" ? startTour() : value === "sign-out" && void signOut())}>
      <MenuTrigger {...trigger} />
      <MenuContent align="end" sideOffset={8} collisionPadding={12} className={cn(POPUP, "w-72 max-w-[calc(100vw-1.5rem)]")}>
        <div className="flex items-center gap-3 px-2.5 py-2">
          <UserAvatar name={user.name} className="size-9" />
          <div className="grid min-w-0 flex-1 leading-tight">
            <span className="truncate text-sm font-medium text-foreground">{user.name}</span>
            <span className="text-xs break-all text-muted-foreground">{user.email}</span>
          </div>
          <span className="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground">
            {ROLE_LABEL[user.role]}
          </span>
        </div>
        <MenuSeparator className={SEPARATOR} />
        <MenuItem className={MENU_ITEM} render={<Link href="/dashboard/account/security" />}>
          <ShieldCheckIcon aria-hidden />
          Account settings
        </MenuItem>
        <MenuItem value="tour" className={MENU_ITEM}>
          <SparklesIcon aria-hidden />
          Show me around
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
