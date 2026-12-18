/**
 * Phase 5 – saving, reloading and isolating dashboard preferences through the REAL server actions, session lookup and organisation
 * context on in-memory PGlite. Only the framework edges and the Better Auth session source are replaced.
 */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { and, eq } from "drizzle-orm"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const { who, auditLog } = vi.hoisted(() => ({
  who: { userId: null as string | null, orgId: null as string | null },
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
vi.mock("@/db/bootstrap", async (orig) => ({ ...(await orig<typeof import("@/db/bootstrap")>()), ensureDatabase: async () => {} }))
vi.mock("@/lib/auth", () => ({
  getAuth: () => ({
    api: {
      getSession: async () => {
        if (!who.userId) return null
        const { getDb } = await import("@/db")
        const { user } = await import("@/db/schema")
        const [u] = await getDb().select().from(user).where(eq(user.id, who.userId))
        return { user: { ...u, banned: false }, session: { id: "s", activeOrganisationId: who.orgId, impersonatedBy: null } }
      },
    },
  }),
}))
vi.mock("@/db/rls", async () => {
  const { getDb: db } = await import("@/db")
  return {
    getCurrentOrgId: () => who.orgId,
    hasVerifiedContext: () => false,
    getUserDb: () => db(),
    requireCurrentOrgId: () => who.orgId,
    withUserContext: async (_u: string, _o: string, fn: (tx: unknown) => Promise<unknown>) => fn(db()),
  }
})

import { getDb, setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { resetDashboardAction, saveDashboardAction } from "@/app/(app)/dashboard/dashboard-actions"
import { DEFAULT_DASHBOARD, normaliseDashboard, resolveDashboard, type DashboardConfig } from "@/lib/dashboard/registry"
import { readUserDashboard } from "@/lib/dashboard/service"
import { enabledModulesFor } from "@/lib/modules/access"
import { saveModules } from "@/lib/modules/service"
import { switchActiveOrganisation } from "@/lib/organisation-context"

const ORG_A = "00000000-0000-0000-0000-0000000000a5"
const ORG_B = "00000000-0000-0000-0000-0000000000b5"
const U = { aAdmin: "d-a-admin", aMgr: "d-a-mgr", aView: "d-a-view", aEmp: "d-a-emp", bAdmin: "d-b-admin", multi: "d-multi" }
const cfg = (over: Partial<DashboardConfig> = {}): DashboardConfig => ({ ...DEFAULT_DASHBOARD, ...over })

let client: PGlite
let db: Db
const as = (userId: string | null, orgId: string | null = null) => {
  who.userId = userId
  who.orgId = orgId
}
async function seed(userId: string, orgId: string, role: string, isDefault = true) {
  await db
    .insert(s.user)
    .values({ id: userId, name: userId, email: `${userId}@example.com`, emailVerified: true, role: "viewer" })
    .onConflictDoNothing()
  await db.insert(s.organisationMembers).values({ organisationId: orgId, userId, role, isDefault })
}
const mine = (userId: string, orgId: string) => readUserDashboard(getDb(), orgId, userId)
const orgDefault = async (orgId: string) =>
  normaliseDashboard(
    (
      await db
        .select()
        .from(s.settings)
        .where(and(eq(s.settings.organisationId, orgId), eq(s.settings.key, "dashboard")))
    )[0]?.value,
  )

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await db.insert(s.organisations).values([
    { id: ORG_A, name: "Org A", slug: "org-a5", status: "active" },
    { id: ORG_B, name: "Org B", slug: "org-b5", status: "active" },
  ])
  await seed(U.aAdmin, ORG_A, "admin")
  await seed(U.aMgr, ORG_A, "manager")
  await seed(U.aView, ORG_A, "viewer")
  await seed(U.aEmp, ORG_A, "employee")
  await seed(U.bAdmin, ORG_B, "owner")
  await seed(U.multi, ORG_A, "viewer")
  await seed(U.multi, ORG_B, "viewer", false)
  await db.insert(s.session).values({ id: "ms", token: "mt", userId: U.multi, expiresAt: new Date(Date.now() + 1e9) })
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})
beforeEach(() => {
  auditLog.length = 0
  as(null)
})

describe("personal dashboard", () => {
  it("saves hide / reorder / layout and reloads them", async () => {
    as(U.aView, ORG_A)
    const c = cfg({
      layout: "analytics",
      order: ["analysis", "glance", "enquiries", "outcomes", "latest-imports"],
      hidden: ["latest-imports"],
      density: "compact",
    })
    expect(await saveDashboardAction({ scope: "me", config: c })).toEqual({ ok: true, data: true })
    expect(await mine(U.aView, ORG_A)).toEqual(c)
    const r = resolveDashboard({
      role: "viewer",
      enabled: await enabledModulesFor({ id: U.aView, activeOrganisationId: ORG_A }),
      organisation: null,
      user: await mine(U.aView, ORG_A),
    })
    expect(r.visible).toEqual(["analysis", "glance", "enquiries", "outcomes"])
    expect(r.density).toBe("compact")
    // Saving again replaces the single row.
    expect(await saveDashboardAction({ scope: "me", config: cfg({ hidden: ["analysis"] }) })).toMatchObject({ ok: true })
    expect((await db.select().from(s.dashboardPreferences).where(eq(s.dashboardPreferences.userId, U.aView))).length).toBe(1)
  })

  it("is private to the user and organisation: others keep the default; one user's save never touches another's", async () => {
    as(U.aMgr, ORG_A)
    expect(await mine(U.aMgr, ORG_A)).toBeNull()
    expect(await mine(U.aAdmin, ORG_A)).toBeNull()
    await saveDashboardAction({ scope: "me", config: cfg({ layout: "operations" }) })
    expect(await mine(U.aMgr, ORG_A)).toMatchObject({ layout: "operations" })
    expect(await mine(U.aView, ORG_A)).toMatchObject({ hidden: ["analysis"] }) // unchanged from the previous test
  })

  it("reset returns to the organisation default", async () => {
    as(U.aView, ORG_A)
    expect(await resetDashboardAction({ scope: "me" })).toEqual({ ok: true, data: true })
    expect(await mine(U.aView, ORG_A)).toBeNull()
  })

  it("rejects unknown widgets, extra keys (a client-supplied organisation) and bad layouts, writing nothing", async () => {
    as(U.aEmp, ORG_A)
    as(U.aView, ORG_A)
    for (const config of [cfg({ order: ["not-a-widget" as never] }), { ...cfg(), organisationId: ORG_B }, cfg({ layout: "x" as never })]) {
      expect((await saveDashboardAction({ scope: "me", config })).ok).toBe(false)
    }
    expect(await mine(U.aView, ORG_A)).toBeNull()
    expect((await db.select().from(s.dashboardPreferences).where(eq(s.dashboardPreferences.organisationId, ORG_B))).length).toBe(0)
  })

  it("signed-out visitors and roles without dashboard access cannot save", async () => {
    expect((await saveDashboardAction({ scope: "me", config: cfg() })).ok).toBe(false)
    as(U.aEmp, ORG_A) // employee: no reports:view
    expect((await saveDashboardAction({ scope: "me", config: cfg() })).ok).toBe(false)
    expect(await mine(U.aEmp, ORG_A)).toBeNull()
  })
})

describe("organisation default", () => {
  it("only an administrator can set or restore it, and the change is audited", async () => {
    for (const uid of [U.aMgr, U.aView, U.aEmp]) {
      as(uid, ORG_A)
      expect((await saveDashboardAction({ scope: "organisation", config: cfg({ layout: "analytics" }) })).ok).toBe(false)
      expect((await resetDashboardAction({ scope: "organisation" })).ok).toBe(false)
    }
    as(U.aAdmin, ORG_A)
    expect(await saveDashboardAction({ scope: "organisation", config: cfg({ layout: "analytics", hidden: ["glance"] }) })).toEqual({
      ok: true,
      data: true,
    })
    expect(await orgDefault(ORG_A)).toMatchObject({ layout: "analytics", hidden: ["glance"] })
    expect(auditLog.find((a) => a.action === "dashboard.defaults_changed")).toMatchObject({ userId: U.aAdmin, organisationId: ORG_A })
  })

  it("applies to people who have not customised, without overwriting those who have", async () => {
    const org = await orgDefault(ORG_A)
    const viewer = resolveDashboard({ role: "viewer", enabled: ["recruitment"], organisation: org, user: await mine(U.aAdmin, ORG_A) })
    expect(viewer.source).toBe("organisation")
    expect(viewer.visible[0]).toBe("analysis")
    expect(await mine(U.aMgr, ORG_A)).toMatchObject({ layout: "operations" }) // personal choice untouched by the org change
  })

  it("is isolated per organisation: A's default is invisible to B, and B's administrator cannot change A's", async () => {
    expect(await orgDefault(ORG_B)).toEqual(DEFAULT_DASHBOARD)
    as(U.bAdmin, ORG_B)
    expect(await saveDashboardAction({ scope: "organisation", config: cfg({ layout: "compact" }) })).toMatchObject({ ok: true })
    expect(await orgDefault(ORG_B)).toMatchObject({ layout: "compact" })
    expect(await orgDefault(ORG_A)).toMatchObject({ layout: "analytics" })
    const rowsA = await db
      .select()
      .from(s.settings)
      .where(and(eq(s.settings.organisationId, ORG_A), eq(s.settings.key, "dashboard")))
    expect(rowsA.length).toBe(1)
  })

  it("restore puts the built-in default back", async () => {
    as(U.aAdmin, ORG_A)
    expect(await resetDashboardAction({ scope: "organisation" })).toEqual({ ok: true, data: true })
    expect(await orgDefault(ORG_A)).toEqual(DEFAULT_DASHBOARD)
    expect(auditLog.some((a) => a.action === "dashboard.defaults_reset")).toBe(true)
  })
})

describe("organisation switching and modules", () => {
  it("a person with a dashboard in A sees B's own arrangement after switching, and A's again on return", async () => {
    as(U.multi, ORG_A)
    await saveDashboardAction({ scope: "me", config: cfg({ layout: "compact" }) })
    await switchActiveOrganisation("ms", U.multi, ORG_B)
    as(U.multi, ORG_B)
    expect(await mine(U.multi, ORG_B)).toBeNull()
    await saveDashboardAction({ scope: "me", config: cfg({ layout: "operations" }) })
    expect(await mine(U.multi, ORG_B)).toMatchObject({ layout: "operations" })
    expect(await mine(U.multi, ORG_A)).toMatchObject({ layout: "compact" })
    expect(
      (await db.select().from(s.dashboardPreferences).where(eq(s.dashboardPreferences.userId, U.multi)))
        .map((r) => r.organisationId)
        .sort(),
    ).toEqual([ORG_A, ORG_B])
  })

  it("module availability is read per organisation and preferences never change it", async () => {
    await saveModules(db, {
      organisationId: ORG_A,
      userId: U.aAdmin,
      input: { enabled: { recruitment: false, "hr-services": true, "business-development": true } },
    })
    expect(await enabledModulesFor({ id: U.aAdmin, activeOrganisationId: ORG_A })).not.toContain("recruitment")
    expect(await enabledModulesFor({ id: U.bAdmin, activeOrganisationId: ORG_B })).toContain("recruitment")
    as(U.aView, ORG_A)
    await saveDashboardAction({ scope: "me", config: cfg({ layout: "analytics" }) })
    expect(await enabledModulesFor({ id: U.aAdmin, activeOrganisationId: ORG_A })).not.toContain("recruitment") // unchanged by dashboard saves
  })
})
