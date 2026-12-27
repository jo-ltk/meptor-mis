import { formatDateTime } from "@/lib/dates"
import { pagerLabel } from "@/lib/format"
import { HoverLink as Link } from "@/components/hover-link"
import { HoverLink } from "@/components/hover-link"
import { Button } from "@/components/ui/button"
import { ChevronLeftIcon, ChevronRightIcon, PlusIcon } from "lucide-react"
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Disclosure } from "@/components/sdk/disclosure"
import { PAGER_OFF } from "@/components/sdk/styles"
import { BdArchiveAction } from "@/components/business-development/archive-action"
import { SavedBanner } from "@/components/business-development/saved-banner"
import { SAVED } from "@/lib/saved-message"
import { cn } from "@/lib/utils"

/** The one "add something" button in a page header. */
export function BdAddAction({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Button nativeButton={false} render={<Link href={href} />}>
      <PlusIcon />
      {children}
    </Button>
  )
}

/** Shown after a header button sends the user here from another page: says what to do next. */
export function BdIntentHint({ children }: { children: React.ReactNode }) {
  return (
    <Alert>
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  )
}

/**
 * An archived record is read-only: the server refuses every mutation (assertActive), so detail pages
 * must not offer Record payment / edit / decision actions that can only fail. They say so instead.
 */
export function BdArchivedNotice({ archivedAt, label }: { archivedAt: string | null; label: string }) {
  if (!archivedAt) return null
  return (
    <Alert>
      <AlertDescription>
        This {label} is archived, so it cannot be changed. An administrator can restore it from Archived records.
      </AlertDescription>
    </Alert>
  )
}

export function BdCard({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  )
}

export function BdLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <HoverLink className="inline-flex min-h-8 items-center text-primary underline-offset-4 hover:underline" href={href}>
      {children}
    </HoverLink>
  )
}

/** The facts of a record. Empty ones show a dash, so staff see what is still missing. */
export function BdFacts({ items }: { items: (readonly [label: string, value: React.ReactNode, wide?: boolean])[] }) {
  return (
    <dl className="grid grid-cols-[repeat(auto-fill,minmax(min(8rem,45%),1fr))] gap-x-6 gap-y-4 text-body-sm">
      {items.map(([label, value, wide]) => (
        <div key={label} className={wide ? "col-span-full" : "min-w-0"}>
          <dt className="text-caption text-muted-foreground">{label}</dt>
          <dd className="mt-0.5 font-medium break-words whitespace-pre-wrap">{value || "—"}</dd>
        </div>
      ))}
    </dl>
  )
}

export function BdTable({ head, rows, empty, right = 0 }: {
  head: string[]
  rows: { id: string | number; cells: React.ReactNode[] }[]
  empty?: string
  /** This many of the last columns hold amounts. */
  right?: number
}) {
  const side = (i: number) => (i >= head.length - right ? "text-right tabular-nums" : undefined)
  if (!rows.length && empty) return <p className="py-4 text-center text-body-sm text-muted-foreground">{empty}</p>
  return (
    <div className="overflow-x-auto">
      <table className={tableClass}>
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={h} className={side(i)}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              {r.cells.map((c, i) => (
                <td key={i} className={side(i)}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Archiving is rare, so it is folded away at the end of a record page. Open when the record is archived. */
export function BdArchiveSection({
  allowed,
  archive,
  ...action
}: { allowed: boolean; archive: { schemaReady: boolean; archivedAt: string | null; archiveReason: string | null } } & Pick<
  React.ComponentProps<typeof BdArchiveAction>,
  "kind" | "id" | "title" | "description"
>) {
  if (!allowed && !archive.archivedAt) return null
  return (
    <Disclosure title="Archive" summary="Take it out of lists, totals and reports" defaultOpen={!!archive.archivedAt}>
      <BdArchiveAction {...action} {...archive} />
    </Disclosure>
  )
}

const secondaryButtonClass =
  "inline-flex min-h-10 items-center justify-center rounded-full border border-input bg-input-background px-4 py-2 text-sm font-medium hover:bg-muted"
const tableClass =
  "w-full text-left text-sm [&_td]:border-t [&_td]:border-row-border [&_td]:px-3 [&_td]:py-2 [&_th]:px-3 [&_th]:py-2 [&_th]:text-table-head-foreground"

/** Success feedback after a server action redirect (?saved=…); route-scoped, see SavedBanner. */
export function BdSaved({ saved }: { saved?: string | string[] }) {
  const key = typeof saved === "string" ? saved : undefined
  if (!key || !SAVED[key]) return null
  return <SavedBanner saved={key} />
}

/** Keyset pager: Previous/Next carry opaque cursors, so rows added or removed between requests never repeat or vanish. Keeps other filters. */
export function BdCursorPager({
  total,
  shown,
  prevCursor,
  nextCursor,
  params,
  path,
  cursorParam = "cursor",
  start: known,
}: {
  total?: number
  shown: number
  /** 0-based position of the first row shown, when known: the label then reads "Showing 51–100 of 163". Null: the rows are not a run of the list (searched). */
  start?: number | null
  prevCursor: string | null
  nextCursor: string | null
  params: Record<string, string | string[] | undefined>
  path: string
  cursorParam?: string
}) {
  const href = (cursor: string | null) => {
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries(params))
      if (typeof v === "string" && v && k !== cursorParam && k !== "page" && k !== "saved" && k !== "error") q.set(k, v)
    if (cursor) q.set(cursorParam, cursor)
    const s = q.toString()
    return s ? `${path}?${s}` : path
  }
  // Nothing on this page and no other page: the list's own empty message says so; "Showing 0" next to it read as a fault
  // (e.g. a change-history panel whose edits live in the timeline above).
  if (shown === 0 && !prevCursor && !nextCursor) return null
  // The first of several pages starts at the first record: "1–50 of 163", the same form as the pages after it and as the tables.
  const start = known === undefined && !prevCursor && nextCursor ? 0 : (known ?? undefined)
  const step = cn(secondaryButtonClass, "gap-1.5 max-sm:size-11 max-sm:px-0 [&_svg]:size-4")
  const off = cn(step, PAGER_OFF)
  return (
    <nav aria-label="Pagination" className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground max-sm:my-2 max-sm:flex-nowrap">
      <span className="min-w-0 tabular-nums">
        {pagerLabel({ shown, total, start, laterPage: !!prevCursor })}
      </span>
      <span className="flex shrink-0 gap-2">
        {prevCursor ? (
          <Link className={step} href={href(prevCursor)}>
            <ChevronLeftIcon aria-hidden />
            <span className="max-sm:sr-only">Previous</span>
          </Link>
        ) : (
          <span role="link" aria-disabled="true" className={off}>
            <ChevronLeftIcon aria-hidden />
            <span className="max-sm:sr-only">Previous</span>
          </span>
        )}
        {nextCursor ? (
          <Link className={step} href={href(nextCursor)}>
            <span className="max-sm:sr-only">Next</span>
            <ChevronRightIcon aria-hidden />
          </Link>
        ) : (
          <span role="link" aria-disabled="true" className={off}>
            <span className="max-sm:sr-only">Next</span>
            <ChevronRightIcon aria-hidden />
          </span>
        )}
      </span>
    </nav>
  )
}

export const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : "")
export { formatMinorAmount as money } from "@/lib/business-development/rules"

/** The change history of a company or an enquiry. Its oldest page ends with how the record came to exist: BD records are always typed in. */
export function BdChanges({
  rows,
  created,
}: {
  rows: { h: { id: string | number; changedAt: Date | string; changes: Record<string, { from: unknown; to: unknown }> }; actor: string | null }[]
  created: { at: Date | string; by: string | null } | null
}) {
  return (
    <BdTable
      head={["When", "By", "Changes"]}
      rows={[
        ...rows.map(({ h, actor }) => ({ id: h.id, cells: [formatDateTime(h.changedAt), actor ?? "—", <ChangeList key="c" changes={h.changes} />] })),
        ...(created ? [{ id: "created", cells: [formatDateTime(created.at), created.by ?? "—", "Created manually"] }] : []),
      ]}
    />
  )
}

export function ChangeList({ changes }: { changes: Record<string, { from: unknown; to: unknown }> }) {
  return (
    <ul className="grid gap-0.5">
      {Object.entries(changes).map(([k, v]) => (
        <li key={k}>
          <span className="font-medium">{k}</span>:{" "}
          {k === "reason" ? (
            String(v.to)
          ) : (
            <>
              {String(v.from ?? "—")} → {String(v.to ?? "—")}
            </>
          )}
        </li>
      ))}
    </ul>
  )
}
