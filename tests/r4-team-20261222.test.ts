/** R4-06 (22 Dec 2026): change role / deactivate for a member, the owner and yourself, through the real route, action and database rules. */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { and, eq, sql } from "drizzle-orm"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const { who, auditLog } = vi.hoisted(() => {
  // Sign-in rows live in the same in-memory database here, never in one named by this computer's environment.
  delete process.env.AUTH_DATABASE_URL
  return {
    who: { userId: null as string | null, orgId: null as string | null, sessionId: "sess-1" },
    auditLog: [] as Array<Record<string, unknown>>,
  }
})

vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: () => unknown) => fn }))
vi.mock("next/headers", () => ({ headers: async () => new Headers() }))
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND")
  },
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`)
  },
}))
vi.mock("@/lib/audit", () => ({ audit: async (e: Record<string, unknown>) => void auditLog.push(e) }))
vi.mock("@/lib/email", () => ({ EmailNotConfiguredError: class extends Error {}, sendEmail: async () => undefined }))
vi.mock("@/lib/rate-limit", () => ({ rateLimitedResponse: async () => null }))
vi.mock("@/db/bootstrap", async (orig) => ({ ...(await orig<typeof import("@/db/bootstrap")>()), ensureDatabase: async () => {} }))
// The session source: signed out when no user; otherwise the stored active organisation of the (single) session row, like Better Auth now returns.
vi.mock("@/lib/auth", () => ({
  getAuth: () => ({
    api: {
      getSession: async () => {
        if (!who.userId) return null
        const { getDb } = await import("@/db")
        const { session, user } = await import("@/db/schema")
        const [u] = await getDb().select().from(user).where(eq(user.id, who.userId))
        const [sess] = await getDb().select().from(session).where(eq(session.id, who.sessionId))
        return {
          user: { ...u, banned: u.banned ?? false },
          session: { id: who.sessionId, activeOrganisationId: sess?.activeOrganisationId ?? who.orgId, impersonatedBy: null },
        }
      },
    },
  }),
}))
vi.mock("@/db/rls", async () => {
  const { getDb: db, withScopedTransaction } = await import("@/db")
  const { AsyncLocalStorage } = await import("node:async_hooks")
  const open = new AsyncLocalStorage<unknown>()
  return {
    getCurrentOrgId: () => who.orgId,
    hasVerifiedContext: () => false,
    getUserDb: () => db(),
    requireCurrentOrgId: () => who.orgId,
    withUserContext: async (userId: string, orgId: string | null | undefined, fn: (tx: unknown) => Promise<unknown>) => {
      // Like the real one: a nested call reuses the open transaction (a second one would wait for ever on this single connection).
      const current = open.getStore()
      if (current) return fn(current)
      return db().transaction(async (tx) => {
        await tx.execute(
          sql`SELECT set_config('app.test_verified_claims', ${JSON.stringify({ sub: userId, org_id: orgId ?? null })}, true)`,
        )
        return withScopedTransaction(tx, () => open.run(tx, () => fn(tx)))
      })
    },
  }
})

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { setMemberActive } from "@/app/(app)/dashboard/admin/users/actions"
import { PATCH as patchMember } from "@/app/api/organisations/current/members/[memberId]/route"
import { memberActionBlocks } from "@/lib/team/rules"

const ORG = "00000000-0000-0000-0000-00000000000a"
let client: PGlite
let db: Db
const member: Record<string, string> = {}
const ROLES = { owner: "owner", admin: "admin", test: "employee" } as const
type Who = keyof typeof ROLES

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await db.execute(sql`
    CREATE OR REPLACE FUNCTION public.app_verified_claims() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
    AS $$ SELECT NULLIF(current_setting('app.test_verified_claims', true), '')::jsonb $$
  `)
  await db.insert(s.organisations).values({ id: ORG, name: "Org", slug: "org-r4", status: "active" })
  for (const [id, role] of Object.entries(ROLES)) {
    await db.insert(s.user).values({ id: `r4-${id}`, name: id, email: `r4-${id}@example.com`, emailVerified: true, role: "admin" })
    const [row] = await db
      .insert(s.organisationMembers)
      .values({ organisationId: ORG, userId: `r4-${id}`, role, isDefault: true })
      .returning({ id: s.organisationMembers.id })
    member[id] = row.id
  }
  await db.insert(s.session).values({ id: "sess-1", token: "tok-1", userId: "r4-admin", expiresAt: new Date(Date.now() + 1e9) })
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

const as = (id: Who) => {
  who.userId = `r4-${id}`
  who.orgId = ORG
}
const changeRole = async (target: Who, role: string) => {
  const url = `http://localhost/api/organisations/current/members/${member[target]}`
  const res = await patchMember(new NextRequest(url, { method: "PATCH", body: JSON.stringify({ role }) }), {
    params: Promise.resolve({ memberId: member[target] }),
  })
  return { status: res.status, body: (await res.json()) as { error?: string } }
}
const roleOf = async (id: Who) =>
  (
    await db
      .select({ role: s.organisationMembers.role })
      .from(s.organisationMembers)
      .where(and(eq(s.organisationMembers.id, member[id]), eq(s.organisationMembers.organisationId, ORG)))
  )[0].role
const bannedOf = async (id: Who) =>
  (
    await db
      .select({ banned: s.user.banned })
      .from(s.user)
      .where(eq(s.user.id, `r4-${id}`))
  )[0].banned
const blocks = (actor: Who, target: Who) =>
  memberActionBlocks({ actorRole: ROLES[actor], isMe: actor === target, targetRole: ROLES[target] })

describe("R4-06 role change and deactivation", () => {
  it.each(["owner", "admin"] as const)("%s can change a test member's role, deactivate and activate them", async (actor) => {
    as(actor)
    expect(blocks(actor, "test")).toEqual({ role: null, deactivate: null })
    expect((await changeRole("test", "viewer")).status).toBe(200)
    expect(await roleOf("test")).toBe("viewer")
    expect(await setMemberActive({ memberId: member.test, active: false })).toEqual({ ok: true, data: true })
    expect(await bannedOf("test")).toBe(true)
    expect(await setMemberActive({ memberId: member.test, active: true })).toEqual({ ok: true, data: true })
    expect(await bannedOf("test")).toBe(false)
    expect((await changeRole("test", "employee")).status).toBe(200)
  })

  it.each([
    ["admin", "owner"],
    ["owner", "owner"],
    ["admin", "admin"],
  ] as const)("%s cannot do either to %s: the menu says why, and the server refuses too", async (actor, target) => {
    as(actor)
    const reason = blocks(actor, target)
    expect(reason.role).toBeTruthy()
    expect(reason.deactivate).toBeTruthy()
    const before = await roleOf(target)
    expect((await changeRole(target, "viewer")).status).toBeGreaterThanOrEqual(400)
    expect((await setMemberActive({ memberId: member[target], active: false })).ok).toBe(false)
    expect(await roleOf(target)).toBe(before)
    expect(await bannedOf(target)).toBeFalsy()
  })

  it("names the owner rule for the owner's own row", () => {
    expect(blocks("owner", "owner").deactivate).toBe("The owner cannot be deactivated.")
    expect(blocks("owner", "admin")).toEqual({ role: null, deactivate: null })
  })
})
