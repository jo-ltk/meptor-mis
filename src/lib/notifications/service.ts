import "server-only"
import { and, desc, eq, gte, isNull, ne, or } from "drizzle-orm"
import type { Tx } from "@/db"
import * as s from "@/db/schema"
import { formatMinorAmount } from "@/lib/business-development/rules"
import { notificationFeed } from "@/lib/business-development/service"
import { formatInt } from "@/lib/format"
import { isModuleEnabledFor } from "@/lib/modules/access"
import { newestFirst, NOTIFICATION_DAYS, notificationSources, type NotificationItem } from "@/lib/notifications/model"
import { resolveActiveOrganisationMemo, withActiveOrganisationContext } from "@/lib/organisation-context"
import { type CurrentUser, withRequestUser } from "@/lib/session"

const plural = (n: number, one: string, many: string) => `${formatInt(n)} ${n === 1 ? one : many}`

/**
 * The signed-in user's notifications in their active organisation, newest first. Each source runs only for roles that
 * may read it (notificationSources) and through the same row-level security as the pages, so nothing leaks across
 * roles or organisations.
 */
export async function notificationsFor(user: CurrentUser): Promise<NotificationItem[]> {
  if (!(await resolveActiveOrganisationMemo(user.id, user.activeOrganisationId ?? null))) return []
  // One transaction for all sources: the Business Development feed joins it instead of opening its own.
  return withRequestUser(user, () => withActiveOrganisationContext(user.id, user.activeOrganisationId, (tx) => collect(tx, user)))
}

async function collect(tx: Tx, user: CurrentUser): Promise<NotificationItem[]> {
  const allowed = notificationSources(user.role)
  const items: NotificationItem[] = []

  if (allowed.bd && (await isModuleEnabledFor(user, "business-development"))) {
    const feed = await notificationFeed(NOTIFICATION_DAYS)
    for (const q of feed.quotes) {
      const won = q.status === "Accepted"
      items.push({
        id: `quote:${q.id}:${q.status}`,
        kind: won ? "quote-won" : "quote-lost",
        title: won ? "Quotation accepted 🎉" : q.status === "Expired" ? "Quotation expired" : "Quotation not accepted",
        body: `${q.number} · ${q.company} · ${formatMinorAmount(q.amountMinor, q.currency)}`,
        href: `/dashboard/quotations/${q.id}`,
        at: q.at.toISOString(),
      })
    }
    for (const p of feed.payments) {
      items.push({
        id: `payment:${p.id}`,
        kind: "payment",
        title: "Payment received 💰",
        body: `${formatMinorAmount(p.amountMinor, p.currency)} from ${p.company}`,
        href: "/dashboard/payments",
        at: p.at.toISOString(),
      })
    }
    // Daily summaries: one per day, dated the start of that day so they sort below today's events.
    const day = `${feed.today}T00:00:00.000Z`
    if (feed.tasksDue)
      items.push({
        id: `followups-due:${feed.today}`,
        kind: "followups-due",
        title: `${plural(feed.tasksDue, "BD follow-up", "BD follow-ups")} due today`,
        body: "Time for a few calls ☕",
        href: "/dashboard/enquiries?queue=due",
        at: day,
      })
    if (feed.tasksOverdue)
      items.push({
        id: `followups-overdue:${feed.today}`,
        kind: "followups-overdue",
        title: `${plural(feed.tasksOverdue, "BD follow-up is", "BD follow-ups are")} overdue`,
        body: "Clear these first.",
        href: "/dashboard/enquiries?queue=overdue",
        at: day,
      })
    if (feed.invoicesOverdue)
      items.push({
        id: `invoices-overdue:${feed.today}`,
        kind: "invoices-overdue",
        title: `${plural(feed.invoicesOverdue, "invoice is", "invoices are")} overdue`,
        body: "Past the due date and not fully paid.",
        href: "/dashboard/invoices?status=Overdue",
        at: day,
      })
  }

  if (allowed.imports) {
    const since = new Date(Date.now() - NOTIFICATION_DAYS * 86_400_000)
    const batches = await tx
        .select({
          id: s.importBatches.id,
          file: s.importBatches.originalFilename,
          added: s.importBatches.newRows,
          updated: s.importBatches.updatedRows,
          at: s.importBatches.committedAt,
          by: s.user.name,
        })
        .from(s.importBatches)
        .leftJoin(s.user, eq(s.user.id, s.importBatches.committedBy))
        // Someone else's imports only: your own save already told you.
        .where(
          and(
            eq(s.importBatches.status, "committed"),
            gte(s.importBatches.committedAt, since),
            or(isNull(s.importBatches.committedBy), ne(s.importBatches.committedBy, user.id)),
          ),
        )
        .orderBy(desc(s.importBatches.committedAt))
        .limit(10)
    for (const b of batches) {
      if (!b.at) continue
      items.push({
        id: `import:${b.id}`,
        kind: "import",
        title: "New data imported 📥",
        body: `${b.file} · ${formatInt(b.added)} new, ${formatInt(b.updated)} updated${b.by ? ` · by ${b.by}` : ""}`,
        href: `/dashboard/imports/${b.id}`,
        at: b.at.toISOString(),
      })
    }
  }
  return newestFirst(items)
}
