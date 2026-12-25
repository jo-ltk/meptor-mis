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
      const organisationId = requireCurrentOrgId()
      const { settings } = await orgRenderContext(user.id, organisationId)
      const day = today(settings.timeZone)
      let leads = 0
      if (can(user.role, "reports:view")) {
        const live = and(
          eq(s.leads.organisationId, organisationId),
          isNull(s.leads.archivedAt),
          eq(s.leads.isDemo, settings.dataMode === "demo"),
          inArray(s.stageDefinitions.category, followableCategories(settings.overdueIncludesOnHold)),
        )
        const n = { n: sql<number>`count(*)::int` }
        const stage = eq(s.stageDefinitions.id, s.leads.stageId)
        // The date is on the lead, or else on its HR row. Asked apart, each half can use its index.
        const rows = await tx
          .select(n)
          .from(s.leads)
          .innerJoin(s.stageDefinitions, stage)
          .where(and(live, lte(s.leads.nextFollowUpDate, day)))
          .unionAll(
            tx
              .select(n)
              .from(s.hrServiceLeads)
              .innerJoin(s.leads, eq(s.leads.id, s.hrServiceLeads.leadId))
              .innerJoin(s.stageDefinitions, stage)
              .where(and(live, isNull(s.leads.nextFollowUpDate), lte(s.hrServiceLeads.followUpDate, day))),
          )
        leads = rows.reduce((sum, r) => sum + r.n, 0)
      }
      const withBd =
        can(user.role, "bd:view") && clientProfile() !== "recruitment" && (await isModuleEnabledFor(user, "business-development"))
      return leads + (withBd ? await pendingFollowUpCount(day) : 0)
    })
  } catch {
    return 0
  }
}
