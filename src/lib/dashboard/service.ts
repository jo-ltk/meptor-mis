/** Dashboard preference persistence. Server only. Callers pass a transaction that already carries the verified user + organisation context. */
import { and, eq } from "drizzle-orm"
import type { DbOrTx } from "@/db"
import * as s from "@/db/schema"
import { setSetting } from "@/lib/settings"
import { dashboardConfigSchema, DEFAULT_DASHBOARD, normaliseDashboard, type DashboardConfig } from "./registry"

/** The user's own saved arrangement in this organisation, or null when they follow the organisation default. */
export async function readUserDashboard(db: DbOrTx, organisationId: string, userId: string): Promise<DashboardConfig | null> {
  const [row] = await db
    .select({ config: s.dashboardPreferences.config })
    .from(s.dashboardPreferences)
    .where(and(eq(s.dashboardPreferences.organisationId, organisationId), eq(s.dashboardPreferences.userId, userId)))
  return row ? normaliseDashboard(row.config) : null
}

/** Validates the whole submission first; a rejected config writes nothing. The row key is (verified organisation, verified user) only. */
export async function saveUserDashboard(
  db: DbOrTx,
  p: { organisationId: string; userId: string; input: unknown },
): Promise<DashboardConfig> {
  const config = dashboardConfigSchema.parse(p.input)
  await db
    .insert(s.dashboardPreferences)
    .values({ organisationId: p.organisationId, userId: p.userId, config })
    .onConflictDoUpdate({
      target: [s.dashboardPreferences.organisationId, s.dashboardPreferences.userId],
      set: { config, updatedAt: new Date() },
    })
  return config
}

/** Back to "follow the organisation default". */
export async function resetUserDashboard(db: DbOrTx, p: { organisationId: string; userId: string }): Promise<void> {
  await db
    .delete(s.dashboardPreferences)
    .where(and(eq(s.dashboardPreferences.organisationId, p.organisationId), eq(s.dashboardPreferences.userId, p.userId)))
}

export async function saveOrganisationDashboard(
  db: DbOrTx,
  p: { organisationId: string; userId: string; input: unknown },
): Promise<DashboardConfig> {
  const config = dashboardConfigSchema.parse(p.input)
  await setSetting("dashboard", config, p.userId, db, p.organisationId)
  return config
}

export function resetOrganisationDashboard(db: DbOrTx, p: { organisationId: string; userId: string }) {
  return saveOrganisationDashboard(db, { ...p, input: DEFAULT_DASHBOARD })
}
