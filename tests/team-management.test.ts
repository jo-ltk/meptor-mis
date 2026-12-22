/**
 * Phase 4 – team, invitations, roles, deactivation and organisation isolation, driven through the REAL route handlers, actions,
 * session lookup and organisation context on in-memory PGlite. Only the framework edges (headers, cache, e-mail, audit sink) and
 * the Better Auth session source are replaced. Every user holds the PLATFORM role "admin" so the tests prove that the role in the
 * ACTIVE ORGANISATION is what decides.
 */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { and, eq, sql } from "drizzle-orm"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const { who, auditLog } = vi.hoisted(() => ({
  who: { userId: null as string | null, orgId: null as string | null, sessionId: "sess-1" },
  auditLog: [] as Array<Record<string, unknown>>,
}))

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
import { GET as listInvitationsRoute, POST as createInvitation } from "@/app/api/organisations/current/invitations/route"
import { DELETE as revokeInvitation } from "@/app/api/organisations/current/invitations/[invitationId]/route"
import { POST as resendInvitation } from "@/app/api/organisations/current/invitations/[invitationId]/resend/route"
import { DELETE as removeMemberRoute, PATCH as patchMember } from "@/app/api/organisations/current/members/[memberId]/route"
import { GET as listMembersRoute } from "@/app/api/organisations/current/members/route"
const listMembers = (req?: Parameters<typeof listMembersRoute>[0]) => listMembersRoute(req as Parameters<typeof listMembersRoute>[0])
const listInvitations = (req?: Parameters<typeof listInvitationsRoute>[0]) => listInvitationsRoute(req as Parameters<typeof listInvitationsRoute>[0])
import { switchActiveOrganisation, withOrganisationContext } from "@/lib/organisation-context"
import { PermissionError, requirePermission } from "@/lib/session"
import { listTeam } from "@/lib/team/service"

const ORG_A = "00000000-0000-0000-0000-00000000000a"
const ORG_B = "00000000-0000-0000-0000-00000000000b"
const U = {
  aOwner: "t-a-owner",
  aAdmin: "t-a-admin",
  aAdmin2: "t-a-admin2",
  aMgr: "t-a-mgr",
  aEmp: "t-a-emp",
  aView: "t-a-view",
  bOwner: "t-b-owner",
  bView: "t-b-view",
  multi: "t-multi",
}

let client: PGlite
let db: Db
const memberId: Record<string, string> = {}
const as = (userId: string | null, orgId: string | null = null) => {
  who.userId = userId
  who.orgId = orgId
}
const json = (url: string, method: string, body?: unknown) =>
  new NextRequest(`http://localhost${url}`, { method, body: body === undefined ? undefined : JSON.stringify(body) })
const ctxFor = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) })
const patch = (id: string, body: unknown) =>
  patchMember(json(`/api/organisations/current/members/${id}`, "PATCH", body), ctxFor({ memberId: id }))
const del = (id: string) => removeMemberRoute(json(`/api/organisations/current/members/${id}`, "DELETE"), ctxFor({ memberId: id }))
const resend = (id: string) =>
  resendInvitation(json(`/api/organisations/current/invitations/${id}/resend`, "POST"), ctxFor({ invitationId: id }))
const revoke = (id: string) =>
  revokeInvitation(json(`/api/organisations/current/invitations/${id}`, "DELETE"), ctxFor({ invitationId: id }))
const invite = (body: unknown) => createInvitation(json("/api/organisations/current/invitations", "POST", body))

async function seedMember(userId: string, orgId: string, role: string, isDefault = true) {
  await db
    .insert(s.user)
    .values({ id: userId, name: userId, email: `${userId}@example.com`, emailVerified: true, role: "admin" })
    .onConflictDoNothing()
  const [row] = await db
    .insert(s.organisationMembers)
    .values({ organisationId: orgId, userId, role, isDefault })
    .returning({ id: s.organisationMembers.id })
  memberId[`${orgId}:${userId}`] = row.id
  return row.id
}
const mid = (userId: string, orgId = ORG_A) => memberId[`${orgId}:${userId}`]
const roleOf = async (userId: string, orgId = ORG_A) =>
  (
    await db
      .select()
      .from(s.organisationMembers)
      .where(and(eq(s.organisationMembers.userId, userId), eq(s.organisationMembers.organisationId, orgId)))
  )[0]?.role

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
  await db.insert(s.organisations).values([
    { id: ORG_A, name: "Org A", slug: "org-a", status: "active" },
    { id: ORG_B, name: "Org B", slug: "org-b", status: "active" },
  ])
  await seedMember(U.aOwner, ORG_A, "owner")
  await seedMember(U.aAdmin, ORG_A, "admin")
  await seedMember(U.aAdmin2, ORG_A, "admin")
  await seedMember(U.aMgr, ORG_A, "manager")
  await seedMember(U.aEmp, ORG_A, "employee")
  await seedMember(U.aView, ORG_A, "viewer")
  await seedMember(U.bOwner, ORG_B, "owner")
  await seedMember(U.bView, ORG_B, "viewer")
  // A person who belongs to both organisations (default: A).
  await seedMember(U.multi, ORG_A, "employee")
  await seedMember(U.multi, ORG_B, "admin", false)
  await db.insert(s.session).values({ id: "sess-1", token: "tok-1", userId: U.aAdmin, expiresAt: new Date(Date.now() + 1e9) })
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})
beforeEach(() => {
  auditLog.length = 0
  as(null)
})

describe("signed-out and non-administrator access is denied on the server", () => {
  it("answers 401 to a signed-out visitor on every team endpoint", async () => {
    expect((await listMembers()).status).toBe(401)
    expect((await listInvitations()).status).toBe(401)
    expect((await invite({ email: "x@example.com", role: "viewer" })).status).toBe(401)
    expect((await patch(mid(U.aView), { role: "admin" })).status).toBe(401)
    expect((await del(mid(U.aView))).status).toBe(401)
  })

  it.each([
    ["manager", U.aMgr],
    ["employee", U.aEmp],
    ["viewer", U.aView],
  ])("a %s cannot invite, change roles, remove, resend or revoke (403), even with the platform role admin", async (_n, uid) => {
    as(uid, ORG_A)
    expect((await invite({ email: "new@example.com", role: "viewer" })).status).toBe(403)
    expect((await patch(mid(U.aView), { role: "manager" })).status).toBe(403)
    expect((await del(mid(U.aView))).status).toBe(403)
    expect((await resend("00000000-0000-4000-8000-000000000001")).status).toBe(403)
    expect((await revoke("00000000-0000-4000-8000-000000000001")).status).toBe(403)
    expect(await roleOf(U.aView)).toBe("viewer")
  })

  it("members.view stays limited: employee and viewer cannot list the team, manager can", async () => {
    as(U.aEmp, ORG_A)
    expect((await listMembers()).status).toBe(403)
    as(U.aView, ORG_A)
    expect((await listMembers()).status).toBe(403)
    as(U.aMgr, ORG_A)
    expect((await listMembers()).status).toBe(200)
  })

  it("permissions follow the role in the active organisation, not the platform role", async () => {
    as(U.aView, ORG_A)
    await expect(requirePermission("users:manage")).rejects.toBeInstanceOf(PermissionError)
    as(U.aAdmin, ORG_A)
    await expect(requirePermission("users:manage")).resolves.toMatchObject({ id: U.aAdmin, role: "admin" })
    as(U.aOwner, ORG_A)
    await expect(requirePermission("users:manage")).resolves.toMatchObject({ role: "admin" })
    // The multi-org user is only an employee in A but an administrator in B.
    as(U.multi, ORG_A)
    await expect(requirePermission("users:manage")).rejects.toBeInstanceOf(PermissionError)
    as(U.multi, ORG_B)
    await expect(requirePermission("users:manage")).resolves.toMatchObject({ role: "admin" })
  })
})

describe("listing the team", () => {
  it("lists only the active organisation's members and pending invitations, never a token", async () => {
    as(U.aAdmin, ORG_A)
    await invite({ email: "listed@example.com", role: "viewer" })
    const team = await withOrganisationContext(U.aAdmin, ORG_A, (tx) => listTeam(tx, ORG_A))
    const emails = team.members.map((m) => m.email)
    expect(emails).toContain("t-a-owner@example.com")
    expect(emails).not.toContain("t-b-owner@example.com")
    expect(emails).not.toContain("t-b-view@example.com")
    expect(team.invitations.map((i) => i.email)).toContain("listed@example.com")
    const body = JSON.stringify(await (await listInvitations()).json())
    expect(body).not.toMatch(/token/i)
    expect(JSON.stringify(team)).not.toMatch(/token/i)
    expect(auditLog.some((a) => a.action === "organisation.invitation_created")).toBe(true)
  })

  it("filters are plain data: members have role/status that a search or facet can use", async () => {
    await db.update(s.user).set({ banned: true }).where(eq(s.user.id, U.aView))
    const team = await withOrganisationContext(U.aAdmin, ORG_A, (tx) => listTeam(tx, ORG_A))
    expect(team.members.find((m) => m.userId === U.aView)).toMatchObject({ role: "viewer", active: false })
    expect(team.members.find((m) => m.userId === U.aEmp)).toMatchObject({ role: "employee", active: true })
    await db.update(s.user).set({ banned: false }).where(eq(s.user.id, U.aView))
  })
})

describe("cross-organisation isolation", () => {
  it("an Organisation A administrator cannot read, change, remove or invite into Organisation B", async () => {
    as(U.aAdmin, ORG_A)
    expect((await patch(mid(U.bView, ORG_B), { role: "admin" })).status).toBe(404)
    expect((await del(mid(U.bView, ORG_B))).status).toBe(404)
    expect(await roleOf(U.bView, ORG_B)).toBe("viewer")
    const members = (await (await listMembers()).json()) as { members: { email: string }[] }
    expect(members.members.map((m) => m.email).some((e) => e.startsWith("t-b-"))).toBe(false)
  })

  it("a client-supplied organisation id is ignored or rejected; the verified membership decides", async () => {
    as(U.aAdmin, ORG_A)
    const mismatch = await invite({ email: "x1@example.com", role: "viewer", expectedOrganisationId: ORG_B })
    expect(mismatch.status).toBe(409)
    const res = await invite({ email: "x2@example.com", role: "viewer", organisationId: ORG_B, organization_id: ORG_B })
    expect(res.status).toBe(201)
    const [inv] = await db.select().from(s.organisationInvitations).where(eq(s.organisationInvitations.email, "x2@example.com"))
    expect(inv.organisationId).toBe(ORG_A)
  })

  it("invitations of another organisation cannot be resent or revoked", async () => {
    as(U.bOwner, ORG_B)
    const created = await invite({ email: "b-only@example.com", role: "viewer" })
    expect(created.status).toBe(201)
    const [inv] = await db.select().from(s.organisationInvitations).where(eq(s.organisationInvitations.email, "b-only@example.com"))
    as(U.aAdmin, ORG_A)
    expect((await resend(inv.id)).status).toBe(404)
    expect((await revoke(inv.id)).status).toBe(404)
    const [after] = await db.select().from(s.organisationInvitations).where(eq(s.organisationInvitations.id, inv.id))
    expect(after.status).toBe("pending")
    expect(after.tokenHash).toBe(inv.tokenHash)
  })

  it("a session that still names Organisation A but whose user is no longer a member there acts only in their real organisation", async () => {
    as(U.bOwner, ORG_A)
    expect((await patch(mid(U.aView), { role: "admin" })).status).toBe(404)
    expect(await roleOf(U.aView)).toBe("viewer")
  })

  it("an administrator of Organisation B manages B's team", async () => {
    as(U.bOwner, ORG_B)
    expect((await patch(mid(U.bView, ORG_B), { role: "manager" })).status).toBe(200)
    expect(await roleOf(U.bView, ORG_B)).toBe("manager")
    expect((await patch(mid(U.bView, ORG_B), { role: "viewer" })).status).toBe(200)
  })
})

describe("invitations", () => {
  it("validates e-mail and role, rejects duplicates and existing members", async () => {
    as(U.aAdmin, ORG_A)
    expect((await invite({ email: "not-an-email", role: "viewer" })).status).toBe(400)
    expect((await invite({ email: "ok@example.com", role: "superuser" })).status).toBe(400)
    expect((await invite({ email: "dupe@example.com", role: "viewer" })).status).toBe(201)
    expect((await invite({ email: "DUPE@example.com", role: "manager" })).status).toBe(409)
    expect((await invite({ email: "t-a-emp@example.com", role: "viewer" })).status).toBe(409)
    expect((await invite({ email: "own@example.com", role: "owner" })).status).toBe(403)
  })

  it("resends with a fresh secret and expiry; the old token stops working; resent expired invitations become pending again", async () => {
    as(U.aAdmin, ORG_A)
    await invite({ email: "again@example.com", role: "employee" })
    const [before] = await db.select().from(s.organisationInvitations).where(eq(s.organisationInvitations.email, "again@example.com"))
    await db
      .update(s.organisationInvitations)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(s.organisationInvitations.id, before.id))
    const res = await resend(before.id)
    expect(res.status).toBe(200)
    const body = (await res.json()) as { acceptUrl: string; emailSent: boolean }
    const [after] = await db.select().from(s.organisationInvitations).where(eq(s.organisationInvitations.id, before.id))
    expect(after.status).toBe("pending")
    expect(after.expiresAt.getTime()).toBeGreaterThan(Date.now() + 6 * 864e5)
    expect(after.tokenHash).not.toBe(before.tokenHash)
    const token = new URL(body.acceptUrl).searchParams.get("token")!
    expect(token).not.toBe(after.tokenHash)
    expect(JSON.stringify(auditLog)).not.toContain(token)
    expect(JSON.stringify(auditLog)).not.toContain(after.tokenHash)
    expect(auditLog.some((a) => a.action === "organisation.invitation_resent")).toBe(true)
  })

  it("shows an expired invitation as expired and refuses to resend accepted or revoked ones", async () => {
    as(U.aAdmin, ORG_A)
    await invite({ email: "gone@example.com", role: "viewer" })
    const [inv] = await db.select().from(s.organisationInvitations).where(eq(s.organisationInvitations.email, "gone@example.com"))
    await db
      .update(s.organisationInvitations)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(s.organisationInvitations.id, inv.id))
    const team = await withOrganisationContext(U.aAdmin, ORG_A, (tx) => listTeam(tx, ORG_A))
    expect(team.invitations.find((i) => i.email === "gone@example.com")?.status).toBe("expired")
    expect((await revoke(inv.id)).status).toBe(200) // a lapsed invitation is still recorded as pending until retired; revoking it is harmless
    await db.update(s.organisationInvitations).set({ status: "revoked" }).where(eq(s.organisationInvitations.id, inv.id))
    expect((await resend(inv.id)).status).toBe(409)
    await db.update(s.organisationInvitations).set({ status: "accepted" }).where(eq(s.organisationInvitations.id, inv.id))
    expect((await resend(inv.id)).status).toBe(409)
  })

  it("revokes a pending invitation and records it", async () => {
    as(U.aAdmin, ORG_A)
    await invite({ email: "revoke-me@example.com", role: "viewer" })
    const [inv] = await db.select().from(s.organisationInvitations).where(eq(s.organisationInvitations.email, "revoke-me@example.com"))
    expect((await revoke(inv.id)).status).toBe(200)
    expect((await resend(inv.id)).status).toBe(409)
    expect(auditLog.some((a) => a.action === "organisation.invitation_revoked" && a.organisationId === ORG_A)).toBe(true)
  })

  it("an invitation cannot be resent when the person has since joined", async () => {
    as(U.aAdmin, ORG_A)
    await db.insert(s.organisationInvitations).values({
      organisationId: ORG_A,
      email: "t-a-emp@example.com",
      role: "viewer",
      tokenHash: "stale-hash",
      invitedByUserId: U.aAdmin,
      status: "expired",
      expiresAt: new Date(Date.now() - 1000),
    })
    const [inv] = await db.select().from(s.organisationInvitations).where(eq(s.organisationInvitations.tokenHash, "stale-hash"))
    expect((await resend(inv.id)).status).toBe(409)
  })
})

describe("role changes", () => {
  it("changes a role, audits it with actor, organisation and target, and takes effect on the next session lookup", async () => {
    as(U.aAdmin, ORG_A)
    expect((await patch(mid(U.aEmp), { role: "manager" })).status).toBe(200)
    expect(await roleOf(U.aEmp)).toBe("manager")
    const entry = auditLog.find((a) => a.action === "organisation.member_role_changed")!
    expect(entry).toMatchObject({
      userId: U.aAdmin,
      organisationId: ORG_A,
      entity: "organisation_member",
      details: { targetUserId: U.aEmp, previousRole: "employee", newRole: "manager" },
    })
    as(U.aEmp, ORG_A)
    await expect(requirePermission("bd:finance")).resolves.toBeTruthy()
    as(U.aAdmin, ORG_A)
    expect((await patch(mid(U.aEmp), { role: "employee" })).status).toBe(200)
    as(U.aEmp, ORG_A)
    await expect(requirePermission("bd:finance")).rejects.toBeInstanceOf(PermissionError)
  })

  it("prevents escalation: an administrator cannot create or modify an owner, or change their own role", async () => {
    as(U.aAdmin, ORG_A)
    expect((await patch(mid(U.aView), { role: "owner" })).status).toBe(403)
    expect((await patch(mid(U.aOwner), { role: "viewer" })).status).toBe(403)
    expect((await del(mid(U.aOwner))).status).toBe(403)
    expect((await patch(mid(U.aAdmin), { role: "viewer" })).status).toBe(403)
    expect((await patch(mid(U.aView), { role: "not-a-role" })).status).toBe(400)
    expect(await roleOf(U.aOwner)).toBe("owner")
  })

  it("never leaves the organisation without an owner or an administrator", async () => {
    as(U.aOwner, ORG_A)
    expect((await patch(mid(U.aOwner), { role: "admin" })).status).toBe(403) // own role
    // Org B has one owner and one viewer: the owner cannot be demoted or removed by anyone, including themselves.
    as(U.bOwner, ORG_B)
    expect((await del(mid(U.bOwner, ORG_B))).status).toBe(403)
    // Make B's only owner the target of another admin: promote bView to admin, then they try to demote/remove the owner.
    expect((await patch(mid(U.bView, ORG_B), { role: "admin" })).status).toBe(200)
    as(U.bView, ORG_B)
    expect((await patch(mid(U.bOwner, ORG_B), { role: "viewer" })).status).toBe(403)
    expect((await del(mid(U.bOwner, ORG_B))).status).toBe(403)
    as(U.bOwner, ORG_B)
    expect((await patch(mid(U.bView, ORG_B), { role: "viewer" })).status).toBe(200)
  })

  it("protects the last administrator when only administrators (no owner) remain", async () => {
    // Org C: a single admin plus a manager, no owner.
    const ORG_C = "00000000-0000-0000-0000-00000000000c"
    await db.insert(s.organisations).values({ id: ORG_C, name: "Org C", slug: "org-c", status: "active" })
    await seedMember("t-c-admin", ORG_C, "admin")
    await seedMember("t-c-admin2", ORG_C, "admin")
    as("t-c-admin", ORG_C)
    expect((await patch(mid("t-c-admin2", ORG_C), { role: "viewer" })).status).toBe(200) // one admin left (the actor)
    as("t-c-admin2", ORG_C) // now a viewer
    expect((await patch(mid("t-c-admin", ORG_C), { role: "viewer" })).status).toBe(403)
    as("t-c-admin", ORG_C)
    await seedMember("t-c-admin3", ORG_C, "admin")
    expect((await del(mid("t-c-admin3", ORG_C))).status).toBe(200)
    expect((await del(mid("t-c-admin2", ORG_C))).status).toBe(200)
  })
})

describe("removal and deactivation preserve history", () => {
  it("removes only the membership: the account, authored records and audit history stay", async () => {
    await seedMember("t-leaver", ORG_A, "employee")
    await db
      .insert(s.auditLogs)
      .values({ organisationId: ORG_A, userId: "t-leaver", userEmail: "t-leaver@example.com", action: "demo.history" })
    as(U.aAdmin, ORG_A)
    expect((await del(mid("t-leaver"))).status).toBe(200)
    expect(await roleOf("t-leaver")).toBeUndefined()
    expect((await db.select().from(s.user).where(eq(s.user.id, "t-leaver"))).length).toBe(1)
    expect((await db.select().from(s.auditLogs).where(eq(s.auditLogs.userId, "t-leaver"))).length).toBe(1)
    expect(auditLog.find((a) => a.action === "organisation.member_removed")).toMatchObject({
      organisationId: ORG_A,
      details: { targetUserId: "t-leaver", role: "employee" },
    })
  })

  it("a removed member loses access immediately, even with a session that still names the organisation", async () => {
    await seedMember("t-ex", ORG_A, "admin", false)
    await seedMember("t-ex", ORG_B, "viewer", true)
    as("t-ex", ORG_A)
    await expect(requirePermission("users:manage")).resolves.toBeTruthy()
    as(U.aAdmin, ORG_A)
    expect((await del(mid("t-ex"))).status).toBe(200)
    as("t-ex", ORG_A)
    await expect(requirePermission("users:manage")).rejects.toBeInstanceOf(PermissionError) // falls back to Org B, where they are a viewer
  })

  it("deactivates and reactivates a person who belongs to this organisation only, ends their sessions and audits it", async () => {
    await seedMember("t-solo", ORG_A, "employee")
    await db.insert(s.session).values({ id: "solo-sess", token: "solo-tok", userId: "t-solo", expiresAt: new Date(Date.now() + 1e9) })
    as(U.aAdmin, ORG_A)
    const off = await setMemberActive({ memberId: mid("t-solo"), active: false })
    expect(off).toEqual({ ok: true, data: true })
    const [u] = await db.select().from(s.user).where(eq(s.user.id, "t-solo"))
    expect(u.banned).toBe(true)
    expect((await db.select().from(s.session).where(eq(s.session.userId, "t-solo"))).length).toBe(0)
    expect(await roleOf("t-solo")).toBe("employee") // membership and history untouched
    expect(auditLog.find((a) => a.action === "organisation.member_deactivated")).toMatchObject({ organisationId: ORG_A })
    expect(await setMemberActive({ memberId: mid("t-solo"), active: true })).toEqual({ ok: true, data: true })
    expect((await db.select().from(s.user).where(eq(s.user.id, "t-solo")))[0].banned).toBe(false)
    expect(auditLog.some((a) => a.action === "organisation.member_activated")).toBe(true)
  })

  it("refuses to deactivate: yourself, a person in another organisation too, another organisation's member, the last administrator, or as a non-administrator", async () => {
    as(U.aAdmin, ORG_A)
    expect((await setMemberActive({ memberId: mid(U.aAdmin), active: false })).ok).toBe(false)
    const multi = await setMemberActive({ memberId: mid(U.multi), active: false })
    expect(multi.ok).toBe(false)
    expect((await db.select().from(s.user).where(eq(s.user.id, U.multi)))[0].banned).toBeFalsy()
    expect((await setMemberActive({ memberId: mid(U.bView, ORG_B), active: false })).ok).toBe(false)
    expect((await setMemberActive({ memberId: mid(U.aOwner), active: false })).ok).toBe(false) // owner, actor is an administrator
    as(U.aMgr, ORG_A)
    expect((await setMemberActive({ memberId: mid(U.aEmp), active: false })).ok).toBe(false)
    expect((await db.select().from(s.user).where(eq(s.user.id, U.aEmp)))[0].banned).toBeFalsy()
  })
})

describe("organisation switching (Phase 4.2)", () => {
  it("switch A to B and back: the session, the resolved role and the visible team follow, with no data from the other organisation", async () => {
    as(U.multi, null)
    const { getCurrentUser } = await import("@/lib/session")
    await db.insert(s.session).values({ id: "multi-sess", token: "multi-tok", userId: U.multi, expiresAt: new Date(Date.now() + 1e9) })
    who.sessionId = "multi-sess"
    expect((await getCurrentUser())?.activeOrganisationId).toBe(ORG_A) // default organisation

    await switchActiveOrganisation("multi-sess", U.multi, ORG_B)
    expect((await db.select().from(s.session).where(eq(s.session.id, "multi-sess")))[0].activeOrganisationId).toBe(ORG_B)
    as(U.multi, ORG_B)
    await expect(requirePermission("users:manage")).resolves.toMatchObject({ role: "admin", activeOrganisationId: ORG_B })
    const teamB = (await (await listMembers()).json()) as { members: { email: string }[] }
    expect(teamB.members.map((m) => m.email)).toContain("t-b-owner@example.com")
    expect(teamB.members.some((m) => m.email.startsWith("t-a-"))).toBe(false)

    await switchActiveOrganisation("multi-sess", U.multi, ORG_A)
    as(U.multi, ORG_A)
    await expect(requirePermission("users:manage")).rejects.toBeInstanceOf(PermissionError) // employee in A
    expect((await listMembers()).status).toBe(403)
    who.sessionId = "sess-1"
  })

  it("switching to an organisation you do not belong to is refused and changes nothing", async () => {
    const ORG_D = "00000000-0000-0000-0000-00000000000d"
    await db.insert(s.organisations).values({ id: ORG_D, name: "Org D", slug: "org-d", status: "active" })
    await expect(switchActiveOrganisation("sess-1", U.aAdmin, ORG_D)).rejects.toThrow()
    expect((await db.select().from(s.session).where(eq(s.session.id, "sess-1")))[0].activeOrganisationId).toBeNull()
  })
})

describe("member and invitation lists are paged on the server", () => {
  it("pages members by name with a stable cursor, never mixing organisations, and refuses a manipulated cursor", async () => {
    as(U.aMgr, ORG_A)
    const seen: string[] = []
    let cursor: string | null = null
    let pages = 0
    do {
      const url: string = `/api/organisations/current/members?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`
      const res = await listMembers(json(url, "GET"))
      expect(res.status).toBe(200)
      expect(res.headers.get("cache-control")).toContain("no-store")
      const body = (await res.json()) as { members: { email: string; name: string }[]; nextCursor: string | null; pageSize: number }
      expect(body.members.length).toBeLessThanOrEqual(2)
      expect(body.pageSize).toBe(2)
      seen.push(...body.members.map((m) => m.email))
      cursor = body.nextCursor
      pages++
    } while (cursor && pages < 20)
    // Every organisation-A member exactly once, in name order, and nobody from organisation B.
    const all = (await (await listMembers()).json()) as { members: { email: string; name: string }[] }
    expect(seen).toEqual(all.members.map((m) => m.email))
    expect(new Set(seen).size).toBe(seen.length)
    expect(seen.some((e) => e.startsWith("t-b-"))).toBe(false)
    expect(pages).toBeGreaterThan(1)

    expect((await listMembers(json("/api/organisations/current/members?cursor=not-a-cursor", "GET"))).status).toBe(400)
    // Page size is clamped to 1..100.
    const big = (await (await listMembers(json("/api/organisations/current/members?limit=100000", "GET"))).json()) as { pageSize: number }
    expect(big.pageSize).toBe(100)
  })

  it("pages invitations newest first and validates the cursor", async () => {
    as(U.aOwner, ORG_A)
    for (const n of [1, 2, 3])
      await db
        .insert(s.organisationInvitations)
        .values({
          organisationId: ORG_A,
          email: `paged-${n}@example.com`,
          role: "viewer",
          tokenHash: `paged-hash-${n}`,
          invitedByUserId: U.aOwner,
          expiresAt: new Date(Date.now() + 1e9),
        })
        .onConflictDoNothing()
    const first = (await (await listInvitations(json("/api/organisations/current/invitations?limit=2", "GET"))).json()) as {
      invitations: { id: string }[]
      nextCursor: string | null
    }
    expect(first.invitations).toHaveLength(2)
    expect(first.nextCursor).toBeTruthy()
    const second = (await (
      await listInvitations(json(`/api/organisations/current/invitations?limit=2&cursor=${encodeURIComponent(first.nextCursor!)}`, "GET"))
    ).json()) as { invitations: { id: string }[] }
    const ids = [...first.invitations, ...second.invitations].map((i) => i.id)
    expect(new Set(ids).size).toBe(ids.length)
    const bogus = Buffer.from(JSON.stringify({ k: "drop table", id: "x" })).toString("base64url")
    expect((await listInvitations(json(`/api/organisations/current/invitations?cursor=${bogus}`, "GET"))).status).toBe(400)
    // Another organisation's administrator never sees organisation A's invitations.
    as(U.bOwner, ORG_B)
    const b = (await (await listInvitations()).json()) as { invitations: { email: string }[] }
    expect(b.invitations.some((i) => i.email.startsWith("paged-"))).toBe(false)
  })
})
