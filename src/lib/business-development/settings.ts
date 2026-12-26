/** Business Development: settings lookups and assignable employees. Public entry point remains ./service (barrel). */
import "server-only"
import { and, asc, eq, notLike, sql } from "drizzle-orm"
import { PREVIEW_EMAIL_LIKE } from "@/lib/demo-roles"
import { getCurrentOrgId, getUserDb } from "@/db/rls"
import { z } from "zod"
import * as s from "@/db/schema"
import { BusinessRuleError } from "./rules"
import { bd, bdRead, requirePermission, requireReadPermission, withoutKey } from "./shared"

/** Service types and lead sources. Plain (no bd wrapper): the caller must already be inside a bd() context with its permission checked. */
export function lookupsRead(activeOnly: boolean) {
  const db = getUserDb()
  const cols = (t: typeof s.bdServiceTypes, kind: string) => ({
    kind: sql<string>`${kind}`,
    id: t.id,
    organisationId: t.organisationId,
    name: t.name,
    active: t.active,
    sortOrder: t.sortOrder,
  })
  return db
    .select(cols(s.bdServiceTypes, "service"))
    .from(s.bdServiceTypes)
    .where(activeOnly ? eq(s.bdServiceTypes.active, true) : undefined)
    .unionAll(
      db
        .select(cols(s.bdLeadSources as unknown as typeof s.bdServiceTypes, "source"))
        .from(s.bdLeadSources)
        .where(activeOnly ? eq(s.bdLeadSources.active, true) : undefined),
    )
}
export function lookupsOf(rows: Awaited<ReturnType<typeof lookupsRead>>) {
  const split = (kind: string) =>
    rows
      .filter((r) => r.kind === kind)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((r) => withoutKey(r, "kind"))
  return { services: split("service"), sources: split("source") }
}

async function _bdLookups() {
  await requirePermission("bd:view")
  return lookupsOf(await lookupsRead(true))
}

async function _settingsRows() {
  await requireReadPermission("bd:settings")
  return lookupsOf(await lookupsRead(false))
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
export const employeesRead = () =>
  getUserDb()
    .select({ id: s.user.id, name: s.user.name })
    .from(s.user)
    .where(and(eq(s.user.role, "employee"), sql`coalesce(${s.user.banned}, false) = false`, notLike(s.user.email, PREVIEW_EMAIL_LIKE)))
    .orderBy(asc(s.user.name))
async function _assignableEmployees() {
  await requirePermission("bd:view")
  return employeesRead()
}

export const settingsRows = bdRead("settingsRows", _settingsRows)
export const addSetting = bd(_addSetting)
export const bdLookups = bdRead("bdLookups", _bdLookups)
export const assignableEmployees = bdRead("assignableEmployees", _assignableEmployees)
