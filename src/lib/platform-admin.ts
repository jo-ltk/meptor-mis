/**
 * Platform-level administration helpers.
 *
 * Platform admin privileges are strictly separated from organisation roles:
 * an organisation `owner` or `admin` is NEVER automatically a platform admin.
 */
import "server-only"
import { desc, eq, sql } from "drizzle-orm"
import { getDb } from "@/db"
import { organisationMembers, organisations } from "@/db/schema"
import { audit } from "@/lib/audit"
import { getCurrentUser, getRequestUser, PermissionError, SessionEndedError, type CurrentUser } from "@/lib/session"

export function isPlatformAdmin(user: Pick<CurrentUser, "role" | "email"> | null | undefined): boolean {
  if (!user) return false
  if (user.role !== "admin") return false
  const allowlist = process.env.PLATFORM_ADMIN_EMAILS?.split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
  if (allowlist && allowlist.length > 0) {
    return allowlist.includes(user.email.toLowerCase())
  }
  return true
}

export async function requirePlatformAdmin(): Promise<CurrentUser> {
  const user = getRequestUser() ?? (await getCurrentUser())
  if (!user) throw new SessionEndedError()
  if (!isPlatformAdmin(user)) {
    throw new PermissionError("Platform administrator access is required.")
  }
  return user
}

export type PlatformOrganisationSummary = {
  id: string
  name: string
  slug: string
  status: string
  plan: string
  memberCount: number
  createdAt: Date
}

export async function listPlatformOrganisations(): Promise<PlatformOrganisationSummary[]> {
  const rows = await getDb()
    .select({
      id: organisations.id,
      name: organisations.name,
      slug: organisations.slug,
      status: organisations.status,
      plan: organisations.plan,
      memberCount: sql<number>`count(${organisationMembers.id})::int`,
      createdAt: organisations.createdAt,
    })
    .from(organisations)
    .leftJoin(organisationMembers, eq(organisations.id, organisationMembers.organisationId))
    .groupBy(organisations.id)
    .orderBy(desc(organisations.createdAt))

  return rows
}

export async function updatePlatformOrganisationStatus(input: {
  adminUser: CurrentUser
  organisationId: string
  status: "active" | "suspended"
}): Promise<{ id: string; status: string }> {
  const [updated] = await getDb()
    .update(organisations)
    .set({ status: input.status, updatedAt: new Date() })
    .where(eq(organisations.id, input.organisationId))
    .returning({ id: organisations.id, status: organisations.status })

  if (!updated) {
    throw new Error("Organisation not found.")
  }

  await audit({
    userId: input.adminUser.id,
    userEmail: input.adminUser.email,
    organisationId: updated.id,
    action: "platform.organisation_status_changed",
    entity: "organisation",
    entityId: updated.id,
    details: { status: input.status },
  }).catch(() => {})

  return updated
}
