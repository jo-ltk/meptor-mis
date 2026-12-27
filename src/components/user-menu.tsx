"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { LogOutIcon, MoonIcon, SparklesIcon, SunIcon } from "lucide-react"
import { useTheme } from "next-themes"
import type { SidebarUser } from "@/components/app-sidebar"
import { OrganisationMenuItems, type SwitcherOrg } from "@/components/organisation-switcher"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { Reached } from "@/components/ui/on-reach"
import { SidebarMenuButton, useSidebar } from "@/components/ui/sidebar"
import { startTour } from "@/lib/tour"
import { useOpen } from "@/lib/use-open"

export type UserMenuProps = { user: SidebarUser; organisations: SwitcherOrg[]; activeOrganisationId: string | null }

/** The account menu of the sidebar, loaded when its button is reached. */
export default function UserMenu({
  user,
  organisations,
  activeOrganisationId,
  trigger: { children, ...trigger },
  startOpen,
}: Reached & UserMenuProps) {
  const router = useRouter()
  const { isMobile } = useSidebar()
  const { resolvedTheme, setTheme } = useTheme()
  return (
    <DropdownMenu {...useOpen(undefined, startOpen)}>
      <DropdownMenuTrigger render={<SidebarMenuButton size="lg" {...trigger} />}>{children}</DropdownMenuTrigger>
      <DropdownMenuContent className="min-w-56" side={isMobile ? "bottom" : "right"} align="end">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="font-normal">
            <div className="grid text-left text-sm leading-tight">
              <span className="truncate font-medium text-foreground">{user.name}</span>
              {/* A long address breaks before the @, not in the middle of the company's name. */}
              <span className="text-xs [overflow-wrap:anywhere] text-muted-foreground">
                {user.email.split("@")[0]}
                <wbr />@{user.email.split("@")[1]}
              </span>
            </div>
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <OrganisationMenuItems organisations={organisations} activeOrganisationId={activeOrganisationId} />
        <DropdownMenuItem render={<Link href="/dashboard/account/security" prefetch={false} />}>Account security</DropdownMenuItem>
        <DropdownMenuItem onSelect={startTour}>
          <SparklesIcon />
          Show me around
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>
          {resolvedTheme === "dark" ? <SunIcon /> : <MoonIcon />}
          {resolvedTheme === "dark" ? "Light mode" : "Dark mode"}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={async () => {
            await (await import("@/lib/auth-client")).authClient.signOut()
            router.replace("/")
          }}
        >
          <LogOutIcon />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
