import { HoverLink } from "@/components/hover-link"
import { SearchIcon } from "lucide-react"
import { StatusBadge, type StatusTone } from "@/components/status-badge"
import { EmptyState } from "@/components/empty-state"
import { ViewTabs, type ViewTab } from "@/components/records/view-tabs"
import { controlClass } from "@/components/ui/control"
import { cn } from "@/lib/utils"
import { LiveSearchInput } from "./live-search-input"

const TONE: Record<string, StatusTone> = {
  Interested: "success",
  "Work Confirmed": "success",
  Accepted: "success",
  Completed: "success",
  Paid: "success",
  Recorded: "success",
  "Follow-up Required": "warning",
  Sent: "warning",
  "In Progress": "warning",
  "Partially paid": "warning",
  "Partially allocated": "warning",
  Overdue: "destructive",
  Rejected: "destructive",
  Expired: "destructive",
  "Not Interested": "destructive",
  Cancelled: "destructive",
  Reversed: "destructive",
}

export function BdStatus({ status, children }: { status: string; children?: React.ReactNode }) {
  return <StatusBadge tone={TONE[status] ?? "neutral"}>{children ?? status}</StatusBadge>
}

/** One tab per status, "All" first. `labels` renames a status on its tab; `q` is the search text the tabs keep. */
export const statusTabs = (path: string, statuses: readonly string[], q = "", labels: Record<string, string> = {}): ViewTab[] => {
  const search = q && `q=${encodeURIComponent(q)}`
  return [
    { value: "", label: "All", href: search ? `${path}?${search}` : path },
    ...statuses.map((value) => ({
      value,
      label: labels[value] ?? value,
      href: `${path}?status=${encodeURIComponent(value)}${search && `&${search}`}`,
    })),
  ]
}

export type BdRow = {
  id: string
  href: string
  title: React.ReactNode
  /** What it is about, one line. */
  sub?: React.ReactNode
  /** Small facts: dates, people. Empty ones are left out. */
  facts?: React.ReactNode[]
  status?: React.ReactNode
  amount?: React.ReactNode
  /** Under the amount. */
  amountNote?: React.ReactNode
  /** The next step, or other controls. */
  action?: React.ReactNode
  /** Below the row, for what does not fit in one line. */
  more?: React.ReactNode
}

/** The one list of Business Development: every page shows its records in it, on phones and on wide screens alike. */
export function BdList({
  label,
  rows,
  tabs,
  search,
  filters,
  empty,
  children,
}: {
  label: string
  rows: BdRow[]
  tabs?: { value: string; items: ViewTab[] }
  search?: { label: string; placeholder: string; value: string }
  filters?: React.ReactNode
  empty: { title: string; description?: React.ReactNode; action?: React.ReactNode }
  /** The pager. */
  children?: React.ReactNode
}) {
  return (
    <section aria-label={label} className="min-w-0 rounded-2xl border border-border bg-card shadow-card">
      {(tabs || search || filters) && (
        <div className="grid gap-3 border-b border-border p-4 sm:p-5">
          {(search || filters) && (
            <div className="grid gap-3 sm:flex sm:[&>*]:w-56 sm:[&>:first-child]:w-auto sm:[&>:first-child]:flex-1">
              {search && (
                <div className="relative min-w-0">
                  <SearchIcon aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
                  <LiveSearchInput
                    aria-label={search.label}
                    placeholder={search.placeholder}
                    defaultValue={search.value}
                    className={cn(controlClass, "ps-10")}
                  />
                </div>
              )}
              {filters}
            </div>
          )}
          {tabs && <ViewTabs label={`Which ${label.toLowerCase()} to show`} value={tabs.value} items={tabs.items} />}
        </div>
      )}
      {rows.length ? (
        <ul aria-label={label} className="divide-y divide-border">
          {rows.map((r) => (
            <li key={r.id} className="relative px-4 py-4 transition-colors hover:bg-muted/40 sm:px-5">
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 md:grid-cols-[minmax(0,1fr)_10rem_9rem_10rem]">
                <div className="min-w-0">
                  <HoverLink
                    href={r.href}
                    className="block truncate rounded-sm font-semibold text-foreground outline-none after:absolute after:inset-0 focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {r.title}
                  </HoverLink>
                  {r.sub && <div className="mt-0.5 truncate text-body-sm">{r.sub}</div>}
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-caption text-muted-foreground">
                    {r.facts?.filter(Boolean).map((f, i) => (
                      <span key={i} className="min-w-0">
                        {f}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="justify-self-end md:justify-self-start">{r.status}</div>
                <div className={cn("text-left tabular-nums md:text-right", !r.amount && "max-md:hidden")}>
                  <div className="font-semibold">{r.amount}</div>
                  {r.amountNote && <div className="text-caption text-muted-foreground">{r.amountNote}</div>}
                </div>
                <div className={cn("relative z-10 flex justify-end", !r.action && "max-md:hidden")}>{r.action}</div>
              </div>
              {r.more && <div className="relative z-10 mt-3">{r.more}</div>}
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState bordered={false} {...empty} />
      )}
      {children && <div className="px-4 pb-4 empty:hidden sm:px-5">{children}</div>}
    </section>
  )
}
