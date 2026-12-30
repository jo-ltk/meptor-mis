/** An administrator creates an account with e-mail and password: no message is sent, and the person signs in at once with the given role. */
import { PGlite } from "@electric-sql/pglite"
import { APIError } from "better-auth/api"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, expect, it, vi } from "vitest"

const { mail } = vi.hoisted(() => {
  delete process.env.AUTH_DATABASE_URL
  process.env.BETTER_AUTH_SECRET = "r17-test-secret-r17-test-secret-r17"
  process.env.BETTER_AUTH_URL = "http://localhost:3000"
  return { mail: vi.fn() }
})
vi.mock("server-only", () => ({}))
vi.mock("@/lib/email", () => ({ EmailNotConfiguredError: class extends Error {}, sendEmail: mail, sendPasswordResetEmail: mail }))

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { getAuth } from "@/lib/auth"
import type { CurrentUser } from "@/lib/session"
import { addMemberWithSignIn } from "@/lib/team/add-member"
import { ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

let client: PGlite
let db: Db
beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: "r17-boss", name: "Boss", email: "boss@example.com", role: "admin" })
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

const signIn = (email: string, password: string, cookie?: string) =>
  getAuth().handler(
    new Request(`http://localhost:3000/api/auth/${cookie ? "get-session" : "sign-in/email"}`, {
      method: cookie ? "GET" : "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3000", ...(cookie ? { cookie } : {}) },
      ...(cookie ? {} : { body: JSON.stringify({ email, password, rememberMe: true }) }),
    }),
  )

it("creates, signs in, keeps the session, hashes the password, records it and sends nothing", async () => {
  const boss = { id: "r17-boss", name: "Boss", email: "boss@example.com", role: "admin" } as CurrentUser
  const password = "First-Password-17"
  const { userId } = await addMemberWithSignIn(boss, TEST_ORG_ID, { name: "New Person", email: "New.Person@example.com", role: "employee", password })

  const good = await signIn("new.person@example.com", password)
  expect(good.status).toBe(200)
  const cookie = good.headers.getSetCookie()
  expect(cookie.some((c) => /session_token=.*Max-Age=604800/i.test(c))).toBe(true)
  const session = await signIn("", "", cookie.map((c) => c.split(";", 1)[0]).join("; "))
  expect(((await session.json()) as { user: { id: string } }).user.id).toBe(userId)

  const wrong = await signIn("new.person@example.com", "Not-the-password-1")
  expect(wrong.status).toBe(401)
  expect(((await wrong.json()) as { code: string }).code).toBe("INVALID_EMAIL_OR_PASSWORD")

  const [account] = await db.select().from(s.account).where(eq(s.account.userId, userId))
  expect(account.password).toBeTruthy()
  expect(account.password).not.toContain(password)
  const [member] = await db.select().from(s.organisationMembers).where(eq(s.organisationMembers.userId, userId))
  expect(member).toMatchObject({ organisationId: TEST_ORG_ID, role: "employee" })
  const [entry] = await db.select().from(s.auditLogs).where(eq(s.auditLogs.entityId, userId))
  expect(entry).toMatchObject({ action: "user.create", userId: "r17-boss" })
  expect(JSON.stringify(entry)).not.toContain(password)
  expect(mail).not.toHaveBeenCalled()

  await expect(addMemberWithSignIn(boss, TEST_ORG_ID, { name: "Again", email: "new.person@example.com", role: "viewer", password })).rejects.toThrow(/already exists/)
})

// The first check sees only this organisation's members (row security, which PGlite skips), so for somebody else's account it is
// Better Auth that refuses the address. The form must say why.
it("says the email is taken when only the sign-in service can see the account", async () => {
  const boss = { id: "r17-boss", name: "Boss", email: "boss@example.com", role: "admin" } as CurrentUser
  const spy = vi.spyOn(getAuth().api, "createUser").mockRejectedValueOnce(new APIError("BAD_REQUEST", { code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" }))
  await expect(
    addMemberWithSignIn(boss, TEST_ORG_ID, { name: "Rose", email: "elsewhere@example.com", role: "manager", password: "First-Password-17" }),
  ).rejects.toThrow("This email is not available. Please use a different email.")
  spy.mockRestore()
})
