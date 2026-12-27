/** Business Development: everything about one client company on one page. Public entry point remains ./service (barrel). */
import "server-only"
import { and, desc, eq } from "drizzle-orm"
import { getUserDb } from "@/db/rls"
import * as s from "@/db/schema"
import { inTurn } from "@/lib/in-turn"
import { invoicePage } from "./invoices"
import { paymentRegister } from "./payments"
import { quotePage } from "./quotations"
import { bdRead, notArchived, requirePermission } from "./shared"
import { workPage } from "./work-orders"

/** How many of each kind the company page lists; the rest is on that kind's own page. */
export const CLIENT_OVERVIEW_ROWS = 5

/** The last calls logged on this company's enquiries; an employee sees those of their own enquiries. */
async function recentCalls(companyId: string) {
  const me = await requirePermission("bd:view")
  return getUserDb()
    .select({
      id: s.bdFollowUps.id,
      enquiryId: s.bdFollowUps.enquiryId,
      date: s.bdFollowUps.actualDate,
      outcome: s.bdFollowUps.outcome,
      nextAction: s.bdFollowUps.nextAction,
      notes: s.bdFollowUps.notes,
      by: s.user.name,
    })
    .from(s.bdFollowUps)
    .innerJoin(s.bdEnquiries, eq(s.bdEnquiries.id, s.bdFollowUps.enquiryId))
    .leftJoin(s.user, eq(s.user.id, s.bdFollowUps.performedBy))
    .where(
      and(
        eq(s.bdEnquiries.companyId, companyId),
        notArchived(s.bdEnquiries.archivedAt),
        me.role === "employee" ? eq(s.bdEnquiries.assigneeId, me.id) : undefined,
      ),
    )
    .orderBy(desc(s.bdFollowUps.actualDate), desc(s.bdFollowUps.createdAt))
    .limit(CLIENT_OVERVIEW_ROWS)
}

/**
 * The money, quotations, work, invoices, payments and calls of one company. The same reads as those pages and the balance page, for this
 * company only, so the figures and what an employee may see are the same everywhere.
 */
async function _clientOverview(companyId: string) {
  const [invoices, quotations, work, payments, calls] = await inTurn(
    () => invoicePage({ companyId }),
    () => quotePage({ companyId }),
    () => workPage({ companyId }),
    () => paymentRegister({ companyId }),
    () => recentCalls(companyId),
  )
  return { invoices, quotations, work, payments, calls }
}

export const clientOverview = bdRead("clientOverview", _clientOverview)
