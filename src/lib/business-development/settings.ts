/** Business Development: settings lookups and assignable employees. Public entry point remains ./service (barrel). */
import "server-only"
import { and, asc, eq, notLike, sql } from "drizzle-orm"
import { PREVIEW_EMAIL_LIKE } from "@/lib/demo-roles"
import { getCurrentOrgId, getUserDb } from "@/db/rls"
import { z } from "zod"
import * as s from "@/db/schema"
import { BusinessRuleError } from "./rules"
import { bd, bdRead, requirePermission } from "./shared"

async function _bdLookups() {
  await requirePermission("bd:view")
  const db = getUserDb()
  const [services, sources] = await Promise.all([
    db.select().from(s.bdServiceTypes).where(eq(s.bdServiceTypes.active, true)).orderBy(asc(s.bdServiceTypes.sortOrder)),
    db.select().from(s.bdLeadSources).where(eq(s.bdLeadSources.active, true)).orderBy(asc(s.bdLeadSources.sortOrder)),
  ])
  return { services, sources }
}

async function _settingsRows() {
  await requirePermission("bd:settings")
  const db = getUserDb()
  const [services, sources] = await Promise.all([
    db.select().from(s.bdServiceTypes).orderBy(asc(s.bdServiceTypes.sortOrder)),
    db.select().from(s.bdLeadSources).orderBy(asc(s.bdLeadSources.sortOrder)),
  ])
  return { services, sources }
}

async function _addSetting(list: "service" | "source", name: string) {
  const me = await requirePermission("bd:settings")
  list = z.enum(["service", "source"]).parse(list)
  name = z.string().trim().min(1).max(120).parse(name)
  const value = name.trim().slice(0, 120)
  if (!value) throw new BusinessRuleError("A setting name is required.")
  const db = getUserDb()
  if (list === "service")
    await db.insert(s.bdServiceTypes).values({ organisationId: getCurrentOrgId()!, name: value }).onConflictDoNothing()
  else await db.insert(s.bdLeadSources).values({ organisationId: getCurrentOrgId()!, name: value }).onConflictDoNothing()
  await db.insert(s.auditLogs).values({
    organisationId: getCurrentOrgId()!,
    userId: me.id,
    userEmail: me.email,
    action: `bd.${list}_setting.add`,
    entity: `bd_${list}_setting`,
    details: { name: value },
  })
}

// ───────────────────────────── editing, history, pagination and finance registers

/** Active, non-banned Employee accounts (the only valid assignees). */
async function _assignableEmployees() {
  await requirePermission("bd:view")
  return getUserDb()
    .select({ id: s.user.id, name: s.user.name })
    .from(s.user)
    .where(and(eq(s.user.role, "employee"), sql`coalesce(${s.user.banned}, false) = false`, notLike(s.user.email, PREVIEW_EMAIL_LIKE)))
    .orderBy(asc(s.user.name))
}

export const settingsRows = bdRead("settingsRows", _settingsRows)
export const addSetting = bd(_addSetting)
export const bdLookups = bdRead("bdLookups", _bdLookups)
export const assignableEmployees = bdRead("assignableEmployees", _assignableEmployees)
