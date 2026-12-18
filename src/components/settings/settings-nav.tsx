import Link from "next/link"
import { BlocksIcon, DatabaseIcon, KeyRoundIcon, PaletteIcon, SlidersHorizontalIcon, UsersIcon, type LucideIcon } from "lucide-react"
import { localBackupsOffered } from "@/lib/feature-availability"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"

type Entry = { key: string; title: string; icon: LucideIcon; href?: string; phase?: string }

/** The product's settings structure. Entries without `href` are planned sections shown disabled (see the roadmap phases). */
export const SETTINGS_SECTIONS: Entry[] = [
  { key: "general", title: "General", icon: SlidersHorizontalIcon, href: "/dashboard/admin/settings" },
  { key: "branding", title: "Branding & appearance", icon: PaletteIcon, href: "/dashboard/admin/settings/branding" },
  { key: "modules", title: "Modules", icon: BlocksIcon, href: "/dashboard/admin/settings/modules" },
  { key: "users", title: "Users & permissions", icon: UsersIcon, href: "/dashboard/admin/users" },
  { key: "data", title: "Data management", icon: DatabaseIcon, href: "/dashboard/admin/backups" },
  { key: "licence", title: "Licence", icon: KeyRoundIcon, href: "/dashboard/admin/settings/licence" },
]

export function SettingsNav({ current }: { current: string }) {
  return (
    <nav aria-label="Settings sections" className="-mx-1 overflow-x-auto px-1 [scrollbar-width:none]">
      <ul className="flex w-max min-w-full gap-1.5">
        {SETTINGS_SECTIONS.filter((s) => s.key !== "data" || localBackupsOffered()).map(({ key, title, icon: Icon, href, phase }) => {
          const base =
            "inline-flex h-9 items-center gap-2 whitespace-nowrap rounded-full border px-3.5 text-label outline-none focus-visible:ring-2 focus-visible:ring-ring"
          if (!href)
            return (
              <li key={key}>
                <span
                  aria-disabled="true"
                  title="Not available yet"
                  className={cn(base, "cursor-not-allowed border-dashed border-border text-muted-foreground")}
                >
                  <Icon className="size-4" />
                  {title}
                  <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
                    {phase}
                  </Badge>
                </span>
              </li>
            )
          const active = key === current
          return (
            <li key={key}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(base, active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-accent")}
              >
                <Icon className="size-4" />
                {title}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
