import "server-only"
import { and, eq, inArray, isNull, lte, sql } from "drizzle-orm"
import { requireCurrentOrgId } from "@/db/rls"
import * as s from "@/db/schema"
import { pendingFollowUpCount } from "@/lib/business-development/service"
import { clientProfile } from "@/lib/client-profile"
import { today } from "@/lib/dates"
import { followableCategories } from "@/lib/domain"
import { isModuleEnabledFor } from "@/lib/modules/access"
import { orgRenderContext } from "@/lib/org-render-context"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { can } from "@/lib/permissions"
import type { CurrentUser } from "@/lib/session"

/**
 * Sidebar badge: follow-ups overdue or due today, the sum of the Follow-ups page's "Overdue" and "Due today" tiles for the same user.
 * It follows that page's rules: leads only for roles that may see them (data mode, On Hold setting, HR follow-up date, organisation
 * time zone), and the Business Development tasks the user can open there (an employee's own only).
 */
export async function followUpBadgeCount(user: CurrentUser): Promise<number> {
  try {
    return await withActiveOrganisationContext(user.id, user.activeOrganisationId, async (tx) => {
      const { settings } = await orgRenderContext(user.id, requireCurrentOrgId())
      const day = today(settings.timeZone)
      let leads = 0
      if (can(user.role, "reports:view")) {
        const [row] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(s.leads)
          .innerJoin(s.stageDefinitions, eq(s.stageDefinitions.id, s.leads.stageId))
          .leftJoin(s.hrServiceLeads, eq(s.hrServiceLeads.leadId, s.leads.id))
          .where(
            and(
              isNull(s.leads.archivedAt),
              eq(s.leads.isDemo, settings.dataMode === "demo"),
              lte(sql`coalesce(${s.leads.nextFollowUpDate}, ${s.hrServiceLeads.followUpDate})`, day),
              inArray(s.stageDefinitions.category, followableCategories(settings.overdueIncludesOnHold)),
            ),
          )
        leads = row?.n ?? 0
      }
      const withBd =
        can(user.role, "bd:view") && clientProfile() !== "recruitment" && (await isModuleEnabledFor(user, "business-development"))
      return leads + (withBd ? await pendingFollowUpCount(day) : 0)
    })
  } catch {
    return 0
  }
}
