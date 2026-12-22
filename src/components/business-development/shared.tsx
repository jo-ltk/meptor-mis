import { controlClass } from "@/components/ui/control"
import { formatDateTime } from "@/lib/dates"
import { formatInt, pageLabel, showingLabel } from "@/lib/format"
import Link from "next/link"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { Button } from "@/components/ui/button"
import { PlusIcon } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { SavedBanner } from "@/components/business-development/saved-banner"

export function BdPage({
  title,
  subtitle,
  action,
  children,
}: {
  title: string
  subtitle?: React.ReactNode
  action?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <PageContainer>
      <PageHero eyebrow="Business Development" title={title} subtitle={subtitle} action={action} />
      {children}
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

export function BdError({ message }: { message?: string }) {
  return message ? (
    <Alert variant="destructive">
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  ) : null
}

export function BdCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  )
}

export function BdLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link className="inline-flex min-h-8 items-center text-primary underline-offset-4 hover:underline" href={href}>
      {children}
    </Link>
  )
}

export const inputClass = controlClass
export const buttonClass =
  "inline-flex min-h-10 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
export const secondaryButtonClass =
  "inline-flex min-h-10 items-center justify-center rounded-md border border-input bg-input-background px-4 py-2 text-sm font-medium hover:bg-muted"
export const labelClass = "grid gap-1.5 text-sm font-medium"
export const tableClass =
  "w-full text-left text-sm [&_td]:border-t [&_td]:border-row-border [&_td]:px-3 [&_td]:py-2 [&_th]:px-3 [&_th]:py-2 [&_th]:text-table-head-foreground"

const SAVED: Record<string, string> = {
  created: "Saved. The record was created.",
  updated: "Changes saved and recorded in the history.",
  unchanged: "No changes to save.",
  followup: "Follow-up recorded.",
  reopened: "Enquiry reopened.",
  status: "Work status saved.",
  note: "Progress note added.",
  sent: "Quotation marked as sent.",
  rejected: "Quotation rejected.",
  expired: "Quotation marked as expired.",
  recorded: "Payment recorded.",
  allocated: "Payment allocated.",
  reversed: "Payment reversed. A correcting entry was recorded.",
  added: "Setting added.",
  archived: "Record archived. It no longer appears in lists, totals or reports.",
}

/** Success feedback after a server action redirect (?saved=…); route-scoped, see SavedBanner. */
export function BdSaved({ saved }: { saved?: string | string[] }) {
  const key = typeof saved === "string" ? saved : undefined
  if (!key || !SAVED[key]) return null
  return <SavedBanner message={SAVED[key]} />
}

/** Server-rendered pager that keeps the other query parameters. */
export function BdPager({
  total,
  page,
  pageSize,
  params,
  path,
}: {
  total: number
  page: number
  pageSize: number
  params: Record<string, string | string[] | undefined>
  path: string
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const href = (p: number) => {
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries(params))
      if (typeof v === "string" && v && k !== "page" && k !== "saved" && k !== "error") q.set(k, v)
    if (p > 1) q.set("page", String(p))
    const s = q.toString()
    return s ? `${path}?${s}` : path
  }
  const from = total ? (page - 1) * pageSize + 1 : 0,
    to = Math.min(page * pageSize, total)
  return (
    <nav aria-label="Pagination" className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
      <span>
        {showingLabel(`${formatInt(from)}–${formatInt(to)}`, total)}
      </span>
      <span className="flex gap-2">
        {page > 1 ? (
          <Link className={secondaryButtonClass} href={href(page - 1)}>
            Previous
          </Link>
        ) : (
          <span className={`${secondaryButtonClass} pointer-events-none opacity-50`}>Previous</span>
        )}
        <span className="self-center">
          {pageLabel(page, pages)}
        </span>
        {page < pages ? (
          <Link className={secondaryButtonClass} href={href(page + 1)}>
            Next
          </Link>
        ) : (
          <span className={`${secondaryButtonClass} pointer-events-none opacity-50`}>Next</span>
        )}
      </span>
    </nav>
  )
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
        {total === undefined
          ? `Showing ${formatInt(shown)}`
          : start !== undefined && shown > 0
            ? showingLabel(`${formatInt(start + 1)}–${formatInt(start + shown)}`, total)
            : prevCursor
              ? // Later page, offset unknown (SQL keyset): "Showing 50 of 163" read as rows 1–50 on every page.
                `Showing ${formatInt(shown)} on this page, ${formatInt(total)} in total`
              : showingLabel(shown, total)}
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
/**
 * The first line of a change history: how the record came to exist. Business Development has no import, so every company and enquiry was
 * typed in. Shown on the oldest page of the history, under the edits.
 */
export function CreatedRow({ at, by }: { at: Date | string; by: string | null }) {
  return (
    <tr>
      <td className="whitespace-nowrap">{formatDateTime(at)}</td>
      <td>{by ?? "—"}</td>
      <td>Created manually</td>
    </tr>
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
