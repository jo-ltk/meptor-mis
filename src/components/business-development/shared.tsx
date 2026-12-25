import { formatDateTime } from "@/lib/dates"
import { pagerLabel } from "@/lib/format"
import Link from "next/link"
import { HoverLink } from "@/components/hover-link"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { Button } from "@/components/ui/button"
import { PlusIcon } from "lucide-react"
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Disclosure } from "@/components/sdk/disclosure"
import { BdArchiveAction } from "@/components/business-development/archive-action"
import { SavedBanner } from "@/components/business-development/saved-banner"
import { RecordPaymentButton, StepHost } from "@/components/business-development/steps"
import type { BdAccess } from "@/lib/business-development/access"
import { SAVED } from "@/lib/saved-message"

/** Every Business Development page: the same header, the same tabs, and Record payment always in the same place. */
export function BdPage({
  title,
  subtitle,
  action,
  access,
  section,
  payFrom,
  children,
}: {
  title: string
  subtitle?: React.ReactNode
  action?: React.ReactNode
  /** From bdAccess(): the tabs, and whether money may be recorded. */
  access?: BdAccess
  /** The tab this page belongs to. */
  section?: string
  /** Record payment opens for this company. Null: not here (archived, or the page is that form). */
  payFrom?: { id: string; name: string } | null
  children: React.ReactNode
}) {
  const tabs = access?.tabs.map((t) => ({ ...t, active: t.href === section }))
  const pay = access?.can.finance && payFrom !== null
  return (
    <PageContainer>
      <StepHost>
        <PageHero
          eyebrow="Business Development"
          title={title}
          subtitle={subtitle}
          tabs={tabs}
          tabsLabel="Business Development"
          action={
            action || pay ? (
              <>
                {pay && <RecordPaymentButton company={payFrom} />}
                {action}
              </>
            ) : undefined
          }
        />
        {children}
      </StepHost>
    </PageContainer>
  )
}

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
    <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-body-sm sm:grid-cols-3">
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
  "inline-flex min-h-10 items-center justify-center rounded-md border border-input bg-input-background px-4 py-2 text-sm font-medium hover:bg-muted"
const tableClass =
  "w-full text-left text-sm [&_td]:border-t [&_td]:border-row-border [&_td]:px-3 [&_td]:py-2 [&_th]:px-3 [&_th]:py-2 [&_th]:text-table-head-foreground"

/** Success feedback after a server action redirect (?saved=…); route-scoped, see SavedBanner. */
export function BdSaved({ saved }: { saved?: string | string[] }) {
  const key = typeof saved === "string" ? saved : undefined
  if (!key || !SAVED[key]) return null
  return <SavedBanner message={SAVED[key]} />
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
  const off = `${secondaryButtonClass} pointer-events-none opacity-50`
  return (
    <nav aria-label="Pagination" className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
      <span className="tabular-nums">
        {pagerLabel({ shown, total, start, laterPage: !!prevCursor })}
      </span>
      <span className="flex gap-2">
        {prevCursor ? (
          <Link className={secondaryButtonClass} href={href(prevCursor)}>
            Previous
          </Link>
        ) : (
          <span className={off}>Previous</span>
        )}
        {nextCursor ? (
          <Link className={secondaryButtonClass} href={href(nextCursor)}>
            Next
          </Link>
        ) : (
          <span className={off}>Next</span>
        )}
      </span>
    </nav>
  )
}

export const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : "")
export const money = (minor: number, currency: string) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(minor / 100)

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
