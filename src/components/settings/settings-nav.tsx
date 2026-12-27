import { serverEnv } from "@/config/server"
import { HoverLink as Link } from "@/components/hover-link"
import { BlocksIcon, DatabaseIcon, KeyRoundIcon, PaletteIcon, SlidersHorizontalIcon, UsersIcon, type LucideIcon } from "lucide-react"
import { localBackupsOffered } from "@/lib/feature-availability"
import { cn } from "@/lib/utils"
import { TAB } from "@/components/sdk/styles"

type Entry = { key: string; title: string; icon: LucideIcon; href: string }

export const SETTINGS_SECTIONS: Entry[] = [
  { key: "general", title: "General", icon: SlidersHorizontalIcon, href: "/dashboard/admin/settings" },
  { key: "branding", title: "Branding & appearance", icon: PaletteIcon, href: "/dashboard/admin/settings/branding" },
  { key: "modules", title: "Modules", icon: BlocksIcon, href: "/dashboard/admin/settings/modules" },
  { key: "users", title: "Team", icon: UsersIcon, href: "/dashboard/admin/users" },
  { key: "data", title: "Data management", icon: DatabaseIcon, href: "/dashboard/admin/backups" },
  { key: "licence", title: "Licence", icon: KeyRoundIcon, href: "/dashboard/admin/settings/licence" },
]

export function SettingsNav({ current }: { current: string }) {
  return (
    <nav aria-label="Settings sections" className="-mx-1 overflow-x-auto px-1 [scrollbar-width:none]">
      <ul className="flex w-max gap-1 rounded-full bg-secondary p-1">
        {SETTINGS_SECTIONS.filter((s) => s.key !== "data" || localBackupsOffered(serverEnv)).map(({ key, title, href }) => {
          const base = TAB
          const active = key === current
          return (
            <li key={key} className={key === current ? "[scroll-initial-target:nearest]" : undefined}>
              <Link href={href} aria-current={active ? "page" : undefined} className={cn(base, active && "bg-card text-foreground")}>
                {title}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
