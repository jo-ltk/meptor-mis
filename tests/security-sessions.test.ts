/**
 * A changed password, a removed right or a suspended company must end access at once, and an address or a name typed by a visitor must
 * never open somebody else's workspace. Real sign-ins through the real Better Auth handler.
 */
import { PGlite } from "@electric-sql/pglite"
import { eq, sql } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const { jar, mails } = vi.hoisted(() => {
  delete process.env.AUTH_DATABASE_URL
  process.env.BETTER_AUTH_SECRET = "sec-session-test-secret-sec-session"
  process.env.BETTER_AUTH_URL = "http://localhost:3000"
  process.env.PLATFORM_ADMIN_EMAILS = "boss-of-all@example.com"
  return { jar: { cookie: "" }, mails: [] as string[] }
})
vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, refresh: () => {} }))
vi.mock("next/headers", () => ({ headers: async () => new Headers({ cookie: jar.cookie }), cookies: async () => ({ get: () => undefined }) }))
vi.mock("@/lib/email", () => ({
  EmailNotConfiguredError: class extends Error {},
  sendEmail: vi.fn(),
  sendPasswordResetEmail: vi.fn(async (_to: string, url: string) => void mails.push(url)),
}))

import { POST as accept } from "@/app/api/organisations/invitations/accept/route"
import { resetPassword, setMemberActive } from "@/app/(app)/dashboard/admin/users/actions"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { getAuth } from "@/lib/auth"
import { demoSignupSchema } from "@/lib/demo/model"
import { createDemoAccount } from "@/lib/demo/service"
import type { OrgRole } from "@/lib/organisation-roles"
import { getCurrentUser, type CurrentUser } from "@/lib/session"
import { addMemberWithSignIn } from "@/lib/team/add-member"
import { reissueInvitation, removeMember } from "@/lib/team/service"
import { withOrganisationContext } from "@/lib/organisation-context"
import { createHash } from "node:crypto"
import { ensureTestOrganisation, ensureTestUserWithOrg } from "./helpers/tenant-fixture"

const A = "aaaaaaaa-0000-4000-8000-000000000001"
const B = "bbbbbbbb-0000-4000-8000-000000000002"
const OLD = "Original-Password-1"
const NEW = "Fresh-Password-22"
let client: PGlite
let db: Db
const id: Record<string, string> = {}

const auth = (path: string, body?: unknown, cookie = "") =>
  getAuth().handler(
    new Request(`http://localhost:3000/api/auth${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3000", cookie },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  )
const signIn = async (name: string, password = OLD) => {
  const r = await auth("/sign-in/email", { email: `${name}@example.com`, password })
  return r.status === 200 ? r.headers.getSetCookie().map((c) => c.split(";", 1)[0]).join("; ") : null
}
/** Who this cookie is signed in as, read by Better Auth and by the app itself. */
const who = async (cookie: string) => {
  jar.cookie = cookie
  const session = (await (await auth("/get-session", undefined, cookie)).json()) as { user: { email: string } } | null
  const user = await getCurrentUser()
  return { session: session?.user.email ?? null, app: user?.email ?? null, user }
}
/** Team changes check a signed identity that the local database does not have: stand in for it (as team-members-list-db.test does). */
const verifiedAs = (sub: string, org: string) => db.execute(sql`select set_config('app.test_verified_claims', ${JSON.stringify({ sub, org_id: org })}, false)`)
const add = async (boss: string, org: string, name: string, role: OrgRole) => {
  const actor = { id: boss, name: boss, email: `${boss}@example.com`, role: "admin" } as CurrentUser
  id[name] = (await addMemberWithSignIn(actor, org, { name, email: `${name}@example.com`, role, password: OLD })).userId
  return id[name]
}
const memberId = async (name: string) =>
  (await db.select({ id: s.organisationMembers.id }).from(s.organisationMembers).where(eq(s.organisationMembers.userId, id[name])))[0].id
const count = async (query: ReturnType<typeof sql>) => Number(((await db.execute(query)) as unknown as { rows: { n: number }[] }).rows[0].n)
/** A role preview as rolePreview() writes it: the session belongs to the preview account. */
const openPreview = async (startedBy: string) => {
  const cookie = (await signIn("holder"))!
  await db.execute(sql`update session set impersonated_by = ${id[startedBy]} where user_id = ${id["holder"]}`)
  return cookie
}

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await db.execute(sql.raw(`CREATE OR REPLACE FUNCTION public.app_verified_claims() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
    AS $f$ SELECT NULLIF(current_setting('app.test_verified_claims', true), '')::jsonb $f$`))
  await ensureTestOrganisation(db, [], { id: A, name: "Org A", slug: "org-a" })
  await ensureTestOrganisation(db, [], { id: B, name: "Org B", slug: "org-b" })
  await ensureTestUserWithOrg(db, { id: "root-a", email: "root-a@example.com" }, A)
  await ensureTestUserWithOrg(db, { id: "root-b", email: "root-b@example.com" }, B)
  await db.execute(sql`update organisation_members set role = 'owner'`)
  await add("root-a", A, "admin", "admin")
  await add("root-a", A, "second", "admin")
  await add("root-a", A, "staff", "employee")
  await add("root-a", A, "holder", "viewer")
}, 90_000)
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})
beforeEach(async () => {
  await db.execute(sql`delete from session`)
  await db.execute(sql`update "user" set banned = false`)
  await db.execute(sql`update organisation_members set role = 'admin' where user_id = ${id.admin}`)
  mails.length = 0
})

describe("a new password ends every session opened with the old one", () => {
  it("after the reset link from the e-mail", async () => {
    const thief = (await signIn("staff"))!
    expect((await who(thief)).app).toBe("staff@example.com")
    expect((await auth("/request-password-reset", { email: "staff@example.com", redirectTo: "/login" })).status).toBe(200)
    const token = /reset-password\/([^?/]+)/.exec(mails[0])![1]
    expect((await auth("/reset-password", { newPassword: NEW, token })).status).toBe(200)

    expect(await who(thief)).toMatchObject({ session: null, app: null })
    expect(await signIn("staff")).toBeNull()
    expect(await who((await signIn("staff", NEW))!)).toMatchObject({ app: "staff@example.com" })
    // The link works once.
    expect((await auth("/reset-password", { newPassword: OLD, token })).status).toBe(400)
  })

  it("after an administrator sets it, from the Team page and over HTTP", async () => {
    const boss = (await signIn("admin"))!
    for (const [from, to, set] of [
      [NEW, OLD, () => ((jar.cookie = boss), resetPassword({ userId: id.staff, password: OLD }))],
      [OLD, NEW, () => auth("/admin/set-user-password", { userId: id.staff, newPassword: NEW }, boss)],
    ] as const) {
      const thief = (await signIn("staff", from))!
      expect(await set()).toMatchObject(to === OLD ? { ok: true } : { status: 200 })
      expect(await who(thief)).toMatchObject({ session: null, app: null })
    }
    expect((await who(boss)).app).toBe("admin@example.com")
  })

  it("after the person changes it, also when the request does not ask for it, and keeps the one they are using", async () => {
    const other = (await signIn("staff", NEW))!
    const mine = (await signIn("staff", NEW))!
    expect((await auth("/change-password", { currentPassword: NEW, newPassword: OLD }, mine)).status).toBe(200)
    expect((await who(other)).session).toBeNull()
    expect((await who(mine)).app).toBe("staff@example.com")
  })

  it("and the role previews an administrator had open", async () => {
    const preview = await openPreview("admin")
    expect((await who(preview)).app).toBe("holder@example.com")
    await auth("/request-password-reset", { email: "admin@example.com" })
    await auth("/reset-password", { newPassword: OLD, token: /reset-password\/([^?/]+)/.exec(mails[0])![1] })
    expect(await who(preview)).toMatchObject({ session: null, app: null })
  })

  it("never lets an open screen take the account: your own password needs the current one", async () => {
    const boss = (await signIn("admin"))!
    jar.cookie = boss
    expect(await resetPassword({ userId: id.admin, password: NEW })).toMatchObject({ ok: false })
    expect((await auth("/admin/set-user-password", { userId: id.admin, newPassword: NEW }, boss)).status).toBe(403)
    expect(await signIn("admin")).not.toBeNull()
  })
})

describe("a role preview ends with the right to open one", () => {
  it.each([
    ["demoted", () => db.execute(sql`update organisation_members set role = 'employee' where user_id = ${id.admin}`)],
    ["deactivated", () => db.execute(sql`update "user" set banned = true where id = ${id.admin}`)],
    ["removed", () => db.execute(sql`update organisation_members set role = 'viewer' where user_id = ${id.admin}`)],
  ])("%s", async (_what, change) => {
    const preview = await openPreview("admin")
    expect((await who(preview)).app).toBe("holder@example.com")
    await change()
    expect((await who(preview)).app).toBeNull()
  })

  it("and the Team page's Deactivate deletes it", async () => {
    await openPreview("second")
    jar.cookie = (await signIn("admin"))!
    await verifiedAs(id.admin, A)
    expect(await setMemberActive({ memberId: await memberId("second"), active: false })).toEqual({ ok: true, data: true })
    expect(await count(sql`select count(*)::int as n from session where impersonated_by = ${id.second}`)).toBe(0)
  })
})

describe("suspended company and deactivated person", () => {
  it("give no company data, and no new workspace to go around it", async () => {
    const staff = (await signIn("staff"))!
    const before = await count(sql`select count(*)::int as n from organisations`)
    try {
      await db.execute(sql`update organisations set status = 'suspended' where id = ${A}::uuid`)
      expect((await who(staff)).user?.activeOrganisationId ?? null).toBeNull()
      expect(await count(sql`select count(*)::int as n from organisations`)).toBe(before)
    } finally {
      await db.execute(sql`update organisations set status = 'active' where id = ${A}::uuid`)
    }
    expect((await who(staff)).user?.activeOrganisationId).toBe(A)
    await db.execute(sql`update "user" set banned = true where id = ${id.staff}`)
    expect((await who(staff)).app).toBeNull()
  })
})

describe("an address or a name is no proof of who somebody is", () => {
  it("refuses sign-up, Add user and a changed address for the administrators' own addresses", async () => {
    expect(demoSignupSchema.safeParse({ name: "Visitor", email: "Admin@Meptor.com", password: NEW }).success).toBe(false)
    for (const email of ["admin@meptor.com", "boss-of-all@example.com"])
      expect(await createDemoAccount({ name: "Visitor", email, password: NEW })).toMatchObject({ ok: false })
    await expect(add("root-b", B, "boss-of-all", "admin")).rejects.toThrow(/different email/)
    const boss = (await signIn("admin"))!
    for (const userId of [id.admin, id.staff])
      expect((await auth("/admin/update-user", { userId, data: { email: "boss-of-all@example.com" } }, boss)).status).toBe(400)
    expect(await count(sql`select count(*)::int as n from "user" where email in ('admin@meptor.com', 'boss-of-all@example.com')`)).toBe(0)
  })

  it("does not hand an organisation without members to whoever types its name", async () => {
    await db.execute(sql`insert into organisations (name, slug, status) values ('Left Behind', 'left-behind', 'suspended')`)
    id.stranger = (await getAuth().api.createUser({ body: { email: "stranger@example.com", password: OLD, name: "Left Behind", role: "viewer" } })).user.id
    const { user } = await who((await signIn("stranger"))!)
    expect(user?.activeOrganisationId).toBeTruthy()
    const rows = await db.execute(sql`select o.status, (select count(*)::int from organisation_members m where m.organisation_id = o.id) as n from organisations o where slug = 'left-behind'`)
    expect((rows as unknown as { rows: unknown[] }).rows).toEqual([{ status: "suspended", n: 0 }])
  })

  it("does not give a trial account a workspace without a trial licence", async () => {
    expect(await createDemoAccount({ name: "Trial Person", email: "trial@example.com", password: OLD })).toMatchObject({ ok: true })
    expect((await who((await signIn("trial"))!)).user).toMatchObject({ email: "trial@example.com", activeOrganisationId: null })
    expect(await count(sql`select count(*)::int as n from organisations where slug like 'trial%'`)).toBe(0)
  })
})

describe("invitations", () => {
  const hash = (t: string) => createHash("sha256").update(t).digest("hex")
  const invite = async (org: string, by: string, email: string, role: string, token: string) =>
    (
      (await db.execute(sql`insert into organisation_invitations (organisation_id, email, role, token_hash, status, invited_by_user_id, expires_at)
        values (${org}::uuid, ${email}, ${role}, ${hash(token)}, 'pending', ${by}, now() + interval '7 days') returning id`)) as unknown as { rows: { id: string }[] }
    ).rows[0].id
  const status = async (inv: string) =>
    ((await db.execute(sql`select status from organisation_invitations where id = ${inv}::uuid`)) as unknown as { rows: { status: string }[] }).rows[0].status
  const open = async (cookie: string, token: string) => {
    jar.cookie = cookie
    return accept(new Request("http://localhost:3000/x", { method: "POST", body: JSON.stringify({ token }), headers: { "content-type": "application/json" } }) as never)
  }

  it("only an owner may resend an owner's invitation, because the link is shown to whoever resends it", async () => {
    const inv = await invite(A, "root-a", "new-owner@example.com", "owner", "t-owner")
    const resend = (role: string) => withOrganisationContext("root-a", A, (tx) => reissueInvitation(tx, A, inv, hash("t2"), role))
    expect(await resend("admin")).toMatchObject({ ok: false, status: 403 })
    expect(await resend("owner")).toMatchObject({ ok: true })
  })

  it("an old link does not bring a removed person back", async () => {
    const first = await invite(A, "root-a", "leaver@example.com", "manager", "t-leaver")
    await add("root-a", A, "leaver", "viewer")
    expect(await status(first)).toBe("revoked")
    const second = await invite(A, "root-a", "leaver@example.com", "manager", "t-leaver-2")
    const leaver = await memberId("leaver")
    await verifiedAs("root-a", A)
    const removed = await withOrganisationContext("root-a", A, (tx) => removeMember(tx, A, leaver))
    expect(removed).toMatchObject({ ok: true })
    expect(await status(second)).toBe("revoked")
  })

  it("an account whose password an administrator knows joins another company only after the person sets their own", async () => {
    await invite(B, "root-b", "staff@example.com", "manager", "t-join")
    let cookie = (await signIn("staff"))!
    jar.cookie = (await signIn("admin"))!
    await resetPassword({ userId: id.staff, password: NEW })
    cookie = (await signIn("staff", NEW))!
    expect((await open(cookie, "t-join")).status).toBe(409)
    expect((await auth("/change-password", { currentPassword: NEW, newPassword: OLD }, cookie)).status).toBe(200)
    expect((await open((await signIn("staff"))!, "t-join")).status).toBe(200)
  })
})
