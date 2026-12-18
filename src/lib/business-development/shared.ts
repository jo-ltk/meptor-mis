/** Shared Business Development plumbing: verified-user/RLS wrapper, permissions, audit, input primitives and pagination constants. Domain modules import from here; service.ts is the public barrel. */
import "server-only"
import { sql } from "drizzle-orm"
import type { Tx } from "@/db"
import { getCurrentOrgId } from "@/db/rls"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { z } from "zod"
import * as s from "@/db/schema"
import { isISODate, today } from "@/lib/dates"
import { AsyncLocalStorage } from "node:async_hooks"
import { can, type Permission } from "@/lib/permissions"
import {
  ModuleDisabledError,
  PermissionError,
  SessionEndedError,
  getCurrentUser,
  getRequestUser,
  requirePermission as requireSessionPermission,
  type CurrentUser,
} from "@/lib/session"
import { isModuleEnabledFor } from "@/lib/modules/access"
import { requestMemo } from "@/lib/request-memo"
import { BusinessRuleError } from "./rules"

export const isoToday = () => today("Asia/Kolkata")

export const currencyCode = (v: string) => {
  const value = v.trim().toUpperCase()
  if (!/^[A-Z]{3}$/.test(value)) throw new BusinessRuleError("Choose a valid ISO currency code.")
  return value
}

export const clean = (v: unknown, max = 4000) => (typeof v === "string" ? v.trim().slice(0, max) || null : null)

/** A real calendar date (YYYY-MM-DD): "2026-02-31" has the right shape but is not a date, and Postgres would refuse it with a raw error. */
export const isoDate = z.string().refine(isISODate, "Enter a valid date.")

export const phoneField = z
  .union([
    z.literal(""),
    z
      .string()
      .trim()
      .regex(/^[0-9+()\-\s.]{6,40}$/, "Enter a valid phone number (digits, spaces, +, ( ) and - only)."),
  ])
  .optional()

export const settingId = z.string().regex(/^\d*$/).optional()

export const audit = (
  tx: Tx,
  actor: { id: string; email: string },
  action: string,
  entity: string,
  entityId: string,
  details: Record<string, unknown>,
) =>
  tx.insert(s.auditLogs).values({
    organisationId: getCurrentOrgId()!,
    userId: actor.id,
    userEmail: actor.email,
    action: `bd.${action}`,
    entity,
    entityId,
    details,
  })

/**
 * Runs a Business Development operation inside a transaction carrying the verified user's RLS context (fail closed).
 * The user verified here is reused for the permission checks inside the operation, so no second session lookup runs
 * while the transaction holds its connection (that would deadlock single-connection PGlite and waste a pooled one).
 */
const verifiedUser = new AsyncLocalStorage<CurrentUser>()

export function bd<A extends unknown[], R>(fn: (...args: A) => Promise<R>) {
  return async (...args: A): Promise<R> => {
    const nested = verifiedUser.getStore() !== undefined
    const user = verifiedUser.getStore() ?? getRequestUser() ?? (await getCurrentUser())
    if (!user) throw new SessionEndedError() // API routes answer 401 (not 403) when the session is gone
    return verifiedUser.run(user, () =>
      withActiveOrganisationContext(user.id, user.activeOrganisationId, async () => {
        // Organisation module switch. Inside this wrapper requirePermission below only checks the role, so the switch is enforced once here, at entry.
        if (!nested && !(await isModuleEnabledFor(user, "business-development"))) throw new ModuleDisabledError("business-development")
        return fn(...args)
      }),
    )
  }
}

/**
 * `bd()` for read-only operations used while rendering pages. A page is rendered in more than one pass per request; this loads the
 * data once per read-only request through request-memo.ts (keyed by the proxy's request id plus the cookie, never shared across
 * requests or users, and off for server actions and non-GET requests). Calls nested inside another operation, and arguments that
 * cannot be serialised, simply run as before. Only list functions here that change nothing.
 */
export function bdRead<A extends unknown[], R>(name: string, fn: (...args: A) => Promise<R>) {
  const run = bd(fn)
  return async (...args: A): Promise<R> => {
    if (verifiedUser.getStore() !== undefined) return run(...args)
    let key: string
    try {
      key = JSON.stringify(args) ?? ""
    } catch {
      return run(...args)
    }
    return requestMemo(`bd:${name}`, [key], () => run(...args))
  }
}

export async function requirePermission(permission: Permission): Promise<CurrentUser> {
  const user = verifiedUser.getStore()
  if (!user) return requireSessionPermission(permission)
  if (!can(user.role, permission)) throw new PermissionError()
  return user
}

export async function manage() {
  return requirePermission("bd:manage")
}

export async function finance() {
  return requirePermission("bd:finance")
}

/** The last `n` calendar months ending with the month of `isoDate`, oldest first. */
export function lastMonths(isoDate: string, n: number) {
  const [y, m] = isoDate.split("-").map(Number)
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (n - 1 - i), 1))
    return { key: d.toISOString().slice(0, 7), label: d.toLocaleString("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" }) }
  })
}

export function localDate(date: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(date)
}

export const PAGE_SIZE = 50

export const HISTORY_PAGE_SIZE = 25

export const EXPORT_LIMIT = 50_000

export const like = (search: string) => `%${search.trim().replace(/[\\%_]/g, "\\$&")}%`

export type Changes = Record<string, { from: unknown; to: unknown }>

export function diff(before: Record<string, unknown>, after: Record<string, unknown>): Changes {
  const out: Changes = {}
  for (const [k, v] of Object.entries(after))
    if (v !== undefined && (before[k] ?? null) !== (v ?? null)) out[k] = { from: before[k] ?? null, to: v ?? null }
  return out
}

/** Partial update helper: an omitted field (undefined) means "leave unchanged"; an empty string clears it. */
export const opt = <T>(v: string | undefined, f: (x: string) => T) => (v === undefined ? undefined : f(v))

export const phoneMatch = (phone: string) =>
  sql`regexp_replace(lower(coalesce(${s.bdCompanies.phone}, '')), '[\s()-]+', '', 'g') = ${phone}`

export function addDays(isoDay: string, days: number) {
  const d = new Date(`${isoDay}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/* ---- Keyset ("cursor") pagination. Stable unique sort; org/RLS scope re-applied; invalid cursor -> first page. ---- */
export const likePat = (q: string) => `%${q.trim().replace(/[\%_]/g, "\\$&")}%`
