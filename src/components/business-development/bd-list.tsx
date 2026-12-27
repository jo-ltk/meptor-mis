import { HoverLink } from "@/components/hover-link"
import { ListSearch } from "@/components/records/list-parts"
import { PhaseBadge, type Phase } from "@/components/sdk/stage-badge"
import { StatusBadge } from "@/components/status-badge"
import { EmptyState } from "@/components/empty-state"
import { ViewTabs, type ViewTab } from "@/components/records/view-tabs"
import { NAME_TAP } from "@/components/sdk/styles"
import { cn } from "@/lib/utils"

const STATUS_PHASE: Record<string, Phase> = {
  New: "start",
  Interested: "start",
  Draft: "start",
  "Not Started": "start",
  Quoted: "sent",
  Sent: "sent",
  "Work Confirmed": "doing",
  "In Progress": "doing",
  Outstanding: "nearly",
  "Partially paid": "nearly",
  Accepted: "done",
  Completed: "done",
  Paid: "done",
  Recorded: "done",
  Rejected: "stopped",
  Expired: "stopped",
  "Not Interested": "stopped",
  "Closed - No Response": "stopped",
  Cancelled: "stopped",
  Reversed: "stopped",
  "On Hold": "hold",
}
/** Not a place in the deal but something to look at. */
const ATTENTION: Record<string, "warning" | "destructive"> = {
  "Follow-up Required": "warning",
  "Partially allocated": "warning",
  Overdue: "destructive",
}

export function BdStatus({ status, children = status }: { status: string; children?: React.ReactNode }) {
  const phase = STATUS_PHASE[status]
  return phase ? (
    <PhaseBadge phase={phase}>{children}</PhaseBadge>
  ) : (
    <StatusBadge tone={ATTENTION[status] ?? "neutral"}>{children}</StatusBadge>
  )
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
  clear,
  narrowed,
  empty,
  children,
}: {
  label: string
  rows: BdRow[]
  tabs?: { value: string; items: ViewTab[] }
  search?: { label: string; placeholder: string; value: string }
  filters?: React.ReactNode
  /** Set while a search or a filter is on: the same list without them. */
  clear?: string
  /** A tab or a later page is open, so an empty list does not mean there is nothing at all. */
  narrowed?: boolean
  empty: { title: string; description?: React.ReactNode; action?: React.ReactNode }
  /** The pager. */
  children?: React.ReactNode
}) {
  const clearLink = clear && (
    <HoverLink
      href={clear}
      scroll={false}
      className="rounded-sm text-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/45"
    >
      Clear filters
    </HoverLink>
  )
  const what = label.toLowerCase()
  return (
    <section aria-label={label} className="@container min-w-0 rounded-2xl border border-border bg-card shadow-card">
      {(tabs || search || filters) && (
        <div className="grid gap-3 border-b border-border p-4 sm:p-5">
          {(search || filters) && (
            <div className="grid gap-3 sm:flex sm:[&>*]:w-56 sm:[&>:first-child]:w-auto sm:[&>:first-child]:flex-1">
              {search && <ListSearch aria-label={search.label} placeholder={search.placeholder} defaultValue={search.value} />}
              {filters}
            </div>
          )}
          {(tabs || (clearLink && rows.length > 0)) && (
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
              {tabs && <ViewTabs label={`Which ${what} to show`} value={tabs.value} items={tabs.items} />}
              {rows.length > 0 && clearLink}
            </div>
          )}
        </div>
      )}
      {rows.length ? (
        <ul aria-label={label} className="divide-y divide-border">
          {rows.map((r) => (
            <li key={r.id} className="relative px-4 py-4 transition-colors hover:bg-muted/40 sm:px-5">
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 @3xl:grid-cols-[minmax(0,1fr)_10rem_9rem_10rem]">
                <div className="min-w-0">
                  <HoverLink
                    href={r.href}
                    className={cn(NAME_TAP, "block truncate rounded-sm font-medium text-foreground outline-none after:absolute after:inset-0 focus-visible:ring-3 focus-visible:ring-ring/45")}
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
                <div className="justify-self-end @3xl:justify-self-start">{r.status}</div>
                <div className={cn("text-left tabular-nums @3xl:text-right", !r.amount && "@max-3xl:hidden")}>
                  <div className="font-medium">{r.amount}</div>
                  {r.amountNote && <div className="text-caption text-muted-foreground">{r.amountNote}</div>}
                </div>
                <div className={cn("relative z-10 flex justify-end", !r.action && "@max-3xl:hidden")}>{r.action}</div>
              </div>
              {r.more && <div className="relative z-10 mt-3">{r.more}</div>}
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          bordered={false}
          {...(clearLink
            ? { title: "No matches", description: `No ${what} match your search or filters.`, action: clearLink }
            : narrowed
              ? { title: `No ${what} here`, description: "Nothing is in this list now." }
              : empty)}
        />
      )}
      {children && <div className="px-4 pb-4 empty:hidden sm:px-5">{children}</div>}
    </section>
  )
}
