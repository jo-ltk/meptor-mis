import "server-only"
import { and, asc, eq, notLike, sql } from "drizzle-orm"
import type { DbOrTx } from "@/db"
import * as s from "@/db/schema"
import { PREVIEW_EMAIL_LIKE } from "@/lib/demo-roles"

/** The people a record can be assigned to: everyone who can sign in to this organisation, each name once. */
export async function teamNames(db: DbOrTx, organisationId: string): Promise<string[]> {
  const rows = await db
    .select({ name: s.user.name })
    .from(s.user)
    .where(
      and(
        // A person's own row is always visible to them, so the membership is asked for as well as RLS.
        sql`public.app_is_org_member(${s.user.id}, ${organisationId}::uuid)`,
        eq(sql`coalesce(${s.user.banned}, false)`, false),
        notLike(s.user.email, PREVIEW_EMAIL_LIKE),
      ),
    )
    .orderBy(asc(s.user.name))
  return [...new Set(rows.map((x) => x.name.trim()).filter(Boolean))]
}

/** Who a new record starts with: the person adding it. Someone who is not in the team themselves (a role preview) starts with nobody. */
export const defaultAssignee = (team: readonly string[], userName: string) => team.find((x) => x === userName.trim())

export const NOT_IN_TEAM = "Choose someone from your team."

/**
 * The name to save for "Assigned to": null = nobody, undefined = not a team member, so it must not be saved.
 * `kept` = what the record already has: an older import may name someone who is not in the team, and that must not block other edits.
 */
export async function assigneeFor(db: DbOrTx, organisationId: string, said: string, kept?: string | null): Promise<string | null | undefined> {
  const name = said.trim()
  if (!name) return null
  if (kept && name === kept.trim()) return kept
  return (await teamNames(db, organisationId)).find((x) => x.toLowerCase() === name.toLowerCase())
}
