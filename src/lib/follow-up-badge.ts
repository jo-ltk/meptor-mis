import "server-only"
import { and, eq, isNotNull, isNull, lte, sql } from "drizzle-orm"
import * as s from "@/db/schema"
import { today } from "@/lib/dates"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import type { CurrentUser } from "@/lib/session"

/** Sidebar badge: follow-ups overdue or due today (leads + BD tasks), same definition as the Follow-ups page tiles. */
export async function followUpBadgeCount(user: CurrentUser): Promise<number> {
  try {
    return await withActiveOrganisationContext(user.id, user.activeOrganisationId, async (tx) => {
      const day = today()
      const count = sql<number>`count(*)::int`
      const [leads] = await tx
        .select({ n: count })
        .from(s.leads)
        .innerJoin(s.stageDefinitions, eq(s.stageDefinitions.id, s.leads.stageId))
        .where(
          and(
            isNull(s.leads.archivedAt),
            isNotNull(s.leads.nextFollowUpDate),
            lte(s.leads.nextFollowUpDate, day),
            eq(s.stageDefinitions.category, "open"),
          ),
        )
      const [bd] = await tx
        .select({ n: count })
        .from(s.bdFollowUpTasks)
        .innerJoin(s.bdEnquiries, eq(s.bdEnquiries.id, s.bdFollowUpTasks.enquiryId))
        .where(and(eq(s.bdFollowUpTasks.status, "Pending"), lte(s.bdFollowUpTasks.scheduledDate, day), isNull(s.bdEnquiries.archivedAt)))
      return (leads?.n ?? 0) + (bd?.n ?? 0)
    })
  } catch {
    return 0
  }
}
