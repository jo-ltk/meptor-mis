import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { eq } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

import { setDbForTests, type Db } from "@/db"
import { runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"

let client: PGlite
let db: Db

/**
 * Phase 4.2 – organisation switching against the REAL Better Auth session lookup (earlier tests mocked getSession and so could not
 * see that Better Auth only returns declared session fields).
 */
describe("active organisation survives the real Better Auth session lookup", () => {
  beforeAll(async () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-not-used-in-production-0123456789")
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000")
    client = new PGlite()
    db = drizzle({ client, schema: s }) as unknown as Db
    await runMigrations(db, "pglite")
    setDbForTests(db)
  })
  afterAll(async () => {
    setDbForTests(undefined)
    vi.unstubAllEnvs()
    await client.close()
  })

  it("returns session.activeOrganisationId after it is written to the session row", async () => {
    const { getAuth } = await import("@/lib/auth")
    const auth = getAuth()
    await auth.api.createUser({ body: { email: "switch@example.com", password: "A-long-test-password-1", name: "Switch", role: "admin" } })
    const res = await auth.handler(
      new Request("http://localhost:3000/api/auth/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost:3000" },
        body: JSON.stringify({ email: "switch@example.com", password: "A-long-test-password-1" }),
      }),
    )
    expect(res.status).toBe(200)
    const cookie = res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ")
    const [u] = await db.select().from(s.user).where(eq(s.user.email, "switch@example.com"))
    const [org] = await db.insert(s.organisations).values({ name: "Org B", slug: "org-b", status: "active" }).returning()
    await db.update(s.session).set({ activeOrganisationId: org.id }).where(eq(s.session.userId, u.id))

    const got = await auth.api.getSession({ headers: new Headers({ cookie }) })
    expect((got?.session as { activeOrganisationId?: string | null }).activeOrganisationId).toBe(org.id)
  })
})
