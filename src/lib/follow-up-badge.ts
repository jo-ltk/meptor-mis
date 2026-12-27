import "server-only"
import { and, eq, inArray, isNull, lte, sql } from "drizzle-orm"
import { serverEnv } from "@/config/server"
import { requireCurrentOrgId } from "@/db/rls"
import * as s from "@/db/schema"
import { executeRows } from "@/db/schema-requirements"
import { bdWaitingAnd } from "@/lib/business-development/service"
import { clientProfile } from "@/lib/client-profile"
import { today } from "@/lib/dates"
import { followableCategories, LEAD_TYPES } from "@/lib/domain"
import { isModuleEnabledFor, isPartEnabledFor } from "@/lib/modules/access"
import type { NavBadges } from "@/lib/nav"
import { orgRenderContext } from "@/lib/org-render-context"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { can, leadPermission } from "@/lib/permissions"
import { requestMemo } from "@/lib/request-memo"
import type { CurrentUser } from "@/lib/session"

/**
 * The menu's badges, read in one transaction. Overdue invoices with money to collect, for finance roles.
 * Follow-ups overdue or due today: the sum of the Follow-ups page's "Overdue" and "Due today" tiles for the same user, and the unpaid
 * invoices to collect now from its "Money to collect" (late, due today or without a due date).
 * It follows that page's rules: leads only for roles that may see them (data mode, On Hold setting, HR follow-up date, organisation
 * time zone), and the Business Development tasks the user can open there (an employee's own only).
 */
export const navBadges = async (user: CurrentUser) => (await navFigures(user)).badges
/** Is there any invoice to pay? For finance roles; asked with the badges, which every page reads. */
export const anyInvoiceUnpaid = async (user: CurrentUser) => (await navFigures(user)).owed

const navFigures = (user: CurrentUser) =>
  requestMemo("navBadges", [user.id, user.role, user.activeOrganisationId ?? ""], () => readNavFigures(user))

async function readNavFigures(user: CurrentUser): Promise<{ badges: NavBadges; owed: boolean }> {
  try {
    return await withActiveOrganisationContext(user.id, user.activeOrganisationId, async (tx) => {
      const organisationId = requireCurrentOrgId()
      const { settings } = await orgRenderContext(user.id, organisationId)
      const day = today(settings.timeZone)
      let leads = sql<{ n: number }>`SELECT 0 AS n`
      const types = LEAD_TYPES.filter((t) => can(user.role, leadPermission(t, "view")))
      if (types.length) {
        const live = and(
          eq(s.leads.organisationId, organisationId),
          isNull(s.leads.archivedAt),
          types.length < LEAD_TYPES.length ? inArray(s.leads.leadType, types) : undefined,
          eq(s.leads.isDemo, settings.dataMode === "demo"),
          inArray(s.stageDefinitions.category, followableCategories(settings.overdueIncludesOnHold)),
        )
        const n = { n: sql<number>`count(*)::int`.as("n") }
        const stage = eq(s.stageDefinitions.id, s.leads.stageId)
        // The date is on the lead, or else on its HR row. Asked apart, each half can use its index.
        leads = sql`${tx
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
          )}`
      }
      const withBd =
        can(user.role, "bd:view") && clientProfile(serverEnv) !== "recruitment" && (await isModuleEnabledFor(user, "business-development"))
      const {
        waiting: bd,
        rest,
        owed,
      } = withBd
        ? await bdWaitingAnd(day, leads)
        : { waiting: null, owed: false, rest: executeRows<{ n: number }>(await tx.execute(leads)) }
      const tasks = bd ? bd.tasksDue + bd.tasksOverdue : 0
      const { invoicesDue, invoicesOverdue } =
        bd && (await isPartEnabledFor(user, "bd-invoices")) ? bd : { invoicesDue: 0, invoicesOverdue: 0 }
      const calls = rest.reduce((sum, r) => sum + r.n, tasks)
      const badges = {
        "/dashboard/follow-ups": {
          count: calls + invoicesDue,
          calls,
          label: invoicesDue ? "follow-ups and unpaid invoices due" : "follow-ups overdue or due today",
        },
        "/dashboard/invoices": { count: invoicesOverdue, label: "overdue invoices to collect" },
      }
      return { badges, owed }
    })
  } catch {
    return { badges: {}, owed: false }
  }
}
