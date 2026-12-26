import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { count, eq } from "drizzle-orm"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const { auth, ctx } = vi.hoisted(() => ({
  auth: {
    signedOut: false,
    user: { id: "mod-admin", name: "Admin", email: "mod-admin@example.com", role: "admin" } as {
      id: string
      name: string
      email: string
      role: string
    },
  },
  ctx: { orgId: "00000000-0000-0000-0000-000000000001" as string | null },
}))

// The real session.ts, modules/access.ts, settings.ts and BD service run; only the framework edges and the identity source are replaced.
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
vi.mock("@/lib/audit", () => ({ audit: async () => {} }))
vi.mock("@/db/bootstrap", async (orig) => ({ ...(await orig<typeof import("@/db/bootstrap")>()), ensureDatabase: async () => {} }))
vi.mock("@/lib/auth", () => ({
  getAuth: () => ({
    api: {
      getSession: async () =>
        auth.signedOut
          ? null
          : { user: { ...auth.user, banned: false }, session: { id: "s1", activeOrganisationId: ctx.orgId, impersonatedBy: null } },
    },
  }),
}))
vi.mock("@/db/rls", async () => {
  const { getDb: db } = await import("@/db")
  return {
    requireCurrentOrgId: () => {
      if (!ctx.orgId) throw new Error("No active organisation context")
      return ctx.orgId
    },
    getCurrentOrgId: () => ctx.orgId,
    hasVerifiedContext: () => false,
    getUserDb: () => db(),
    withUserContext: async (_u: string, _o: string, fn: (tx: unknown) => Promise<unknown>) => fn(db()),
  }
})
vi.mock("@/lib/organisation-context", async () => {
  const resolve = async () =>
    ctx.orgId ? { organisationId: ctx.orgId, slug: "x", name: "Org", role: auth.user.role, isDefault: true } : null
  return {
    resolveActiveOrganisation: resolve,
    resolveActiveOrganisationForRender: resolve,
    resolveActiveOrganisationMemo: resolve,
    withActiveOrganisationContext: async (_u: string, _o: unknown, fn: (tx: unknown) => Promise<unknown>) =>
      fn((await import("@/db")).getDb()),
  }
})

import { getDb, setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import * as bdActions from "@/app/(app)/dashboard/business-development/actions"
import * as bdFlowActions from "@/app/(app)/dashboard/business-development/flow-actions"
import { completeBdFollowUpAction } from "@/app/(app)/dashboard/follow-ups/actions"
import { saveModulesAction } from "@/app/(app)/dashboard/admin/settings/modules/actions"
import { getLeadDetail } from "@/app/(app)/dashboard/leads-actions"
import { POST as createCompanyRoute } from "@/app/api/business-development/companies/route"
import { GET as invoicePdfRoute } from "@/app/api/business-development/invoices/[id]/pdf/route"
import { createCompany, listCompanies } from "@/lib/business-development/service"
import { inTurn } from "@/lib/in-turn"
import { enabledModulesFor, isModuleEnabledFor } from "@/lib/modules/access"
import { DEFAULT_MODULES } from "@/lib/modules/config"
import { readModules, resetModules } from "@/lib/modules/service"
import {
  ModuleDisabledError,
  PermissionError,
  requireLeadTypeModule,
  requireModule,
  requireModulePage,
  requirePage,
  requirePermission,
} from "@/lib/session"
import { ensureTestOrganisation, ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

const ORG_B = "00000000-0000-0000-0000-0000000000b2"
const ALL_ON = { enabled: { recruitment: true, "hr-services": true, "business-development": true } }
const set = (over: Partial<typeof ALL_ON.enabled>) => ({ enabled: { ...ALL_ON.enabled, ...over } })

let client: PGlite
let db: Db
const asOrg = (id: string | null) => void (ctx.orgId = id)
const asRole = (role: string) => void (auth.user = { ...auth.user, role })

async function save(over: Partial<typeof ALL_ON.enabled>) {
  const r = await saveModulesAction(set(over))
  expect(r.ok, JSON.stringify(r)).toBe(true)
}

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, auth.user)
  await ensureTestOrganisation(db, [], { id: ORG_B, name: "Org B", slug: "org-b" })
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})
beforeEach(async () => {
  auth.signedOut = false
  auth.user = { id: "mod-admin", name: "Admin", email: "mod-admin@example.com", role: "admin" }
  for (const org of [TEST_ORG_ID, ORG_B]) {
    asOrg(org)
    await resetModules(db, { organisationId: org, userId: null })
  }
  asOrg(TEST_ORG_ID)
})

describe("module configuration persistence", () => {
  it("starts with every module on and keeps the choice after a reload", async () => {
    await db.delete(s.settings).where(eq(s.settings.key, "modules"))
    expect((await readModules(db, TEST_ORG_ID)).enabled).toEqual(ALL_ON.enabled)
    await save({ "business-development": false })
    expect((await readModules(db, TEST_ORG_ID)).enabled).toEqual(set({ "business-development": false }).enabled)
    expect(await enabledModulesFor(auth.user)).toEqual(["recruitment", "hr-services"])
    await save({})
    expect(await enabledModulesFor(auth.user)).toEqual(["recruitment", "hr-services", "business-development"])
  })

  it("restores the defaults", async () => {
    await save({ recruitment: false, "hr-services": false })
    await resetModules(db, { organisationId: TEST_ORG_ID, userId: auth.user.id })
    expect((await readModules(db, TEST_ORG_ID)).enabled).toEqual(DEFAULT_MODULES.enabled)
  })

  it("rejects invalid submissions and leaves the saved choice untouched", async () => {
    await save({ recruitment: false })
    const before = await readModules(db, TEST_ORG_ID)
    for (const bad of [
      { enabled: { recruitment: true } },
      { enabled: { ...ALL_ON.enabled, payroll: true } },
      { enabled: { ...ALL_ON.enabled, recruitment: "no" } },
      null,
      "x",
    ]) {
      expect((await saveModulesAction(bad)).ok).toBe(false)
    }
    expect(await readModules(db, TEST_ORG_ID)).toEqual(before)
  })
})

describe("who may change module availability", () => {
  it.each(["manager", "employee", "viewer"])("forbids the %s role", async (role) => {
    asRole(role)
    const before = await readModules(db, TEST_ORG_ID)
    const r = await saveModulesAction(set({ "business-development": false }))
    expect(r.ok).toBe(false)
    expect(await readModules(db, TEST_ORG_ID)).toEqual(before)
  })

  it("rejects a signed-out request", async () => {
    auth.signedOut = true
    expect((await saveModulesAction(set({ recruitment: false }))).ok).toBe(false)
    auth.signedOut = false
    expect((await readModules(db, TEST_ORG_ID)).enabled.recruitment).toBe(true)
  })
})

describe("organisation isolation", () => {
  it("keeps each organisation's choice separate, read and written through its own context", async () => {
    await save({ "business-development": false })
    asOrg(ORG_B)
    expect(await enabledModulesFor(auth.user)).toEqual(["recruitment", "hr-services", "business-development"])
    await save({ recruitment: false })
    expect(await enabledModulesFor(auth.user)).toEqual(["hr-services", "business-development"])
    asOrg(TEST_ORG_ID)
    expect(await enabledModulesFor(auth.user)).toEqual(["recruitment", "hr-services"])
    expect((await readModules(db, ORG_B)).enabled.recruitment).toBe(false)
    expect((await readModules(db, TEST_ORG_ID)).enabled.recruitment).toBe(true)
  })

  it("ignores an organisation id supplied by the client: it is rejected, and the write goes only to the session's organisation", async () => {
    const r = await saveModulesAction({ ...set({ recruitment: false }), organisationId: ORG_B })
    expect(r.ok).toBe(false)
    const r2 = await saveModulesAction({ enabled: { ...ALL_ON.enabled, recruitment: false, organisationId: ORG_B } })
    expect(r2.ok).toBe(false)
    expect((await readModules(db, ORG_B)).enabled.recruitment).toBe(true)
    expect((await readModules(db, TEST_ORG_ID)).enabled.recruitment).toBe(true)
    await save({ recruitment: false })
    expect((await readModules(db, ORG_B)).enabled.recruitment).toBe(true)
  })

  it("gives a user with no organisation the defaults, and no tenant data comes with them", async () => {
    asOrg(null)
    expect(await enabledModulesFor({ id: "nobody", activeOrganisationId: null })).toEqual([
      "recruitment",
      "hr-services",
      "business-development",
    ])
  })
})

describe("server-side enforcement", () => {
  it("lets Business Development through while it is on, and blocks every bd permission once it is off, even for an administrator", async () => {
    await expect(requirePermission("bd:view")).resolves.toMatchObject({ id: "mod-admin" })
    await save({ "business-development": false })
    for (const p of ["bd:view", "bd:manage", "bd:finance", "bd:assigned:write", "bd:reopen", "bd:settings"] as const) {
      await expect(requirePermission(p), p).rejects.toBeInstanceOf(ModuleDisabledError)
      await expect(requirePermission(p), p).rejects.toThrow(/Business Development is turned off for your organisation/)
    }
    // A module error is a permission error: callers that map PermissionError to 403 keep working.
    await expect(requirePermission("bd:view")).rejects.toBeInstanceOf(PermissionError)
  })

  it("does not disturb shared permissions or other organisations", async () => {
    await save({ "business-development": false, recruitment: false, "hr-services": false })
    for (const p of ["reports:view", "reports:export", "imports:manage", "settings:manage", "users:manage"] as const)
      await expect(requirePermission(p), p).resolves.toBeTruthy()
    asOrg(ORG_B)
    await expect(requirePermission("bd:view")).resolves.toBeTruthy()
    await expect(requireModule("recruitment")).resolves.toBeUndefined()
  })

  it("keeps ordinary permission checks first and separate: enabling a module grants no one anything", async () => {
    asRole("viewer")
    await expect(requirePermission("bd:manage")).rejects.toThrow(/permission/i)
    await expect(requirePermission("bd:manage")).rejects.not.toBeInstanceOf(ModuleDisabledError)
    asRole("employee")
    await expect(requirePermission("reports:view")).rejects.toBeInstanceOf(PermissionError)
    await expect(requirePermission("bd:view")).resolves.toBeTruthy()
    asRole("admin")
    await save({ "business-development": false })
    asRole("employee")
    await expect(requirePermission("bd:view")).rejects.toBeInstanceOf(ModuleDisabledError)
    asRole("manager")
    await expect(requirePermission("bd:manage")).rejects.toBeInstanceOf(ModuleDisabledError)
    asRole("admin")
    await save({})
    asRole("manager")
    await expect(requirePermission("bd:manage")).resolves.toBeTruthy()
  })

  it("never sends a role to a page that sends it back: without one it can open, the no access page", async () => {
    asRole("employee")
    await expect(requirePage("reports:view")).rejects.toThrow("NEXT_REDIRECT /dashboard/business-development?denied=1")
    vi.stubEnv("MEPTOR_CLIENT_PROFILE", "recruitment")
    await expect(requirePage("reports:view")).rejects.toThrow("NEXT_REDIRECT /dashboard/no-access")
    vi.unstubAllEnvs()
    asRole("admin")
    await save({ "business-development": false })
    asRole("employee")
    await expect(requirePage("reports:view")).rejects.toThrow("NEXT_REDIRECT /dashboard/no-access")
    asRole("recruiter")
    await expect(requirePage("reports:view")).rejects.toThrow("NEXT_REDIRECT /dashboard/candidates?denied=1")
  })

  it("answers signed-out requests with a session error, not a module error", async () => {
    auth.signedOut = true
    await expect(requirePermission("bd:view")).rejects.toThrow(/session has ended/i)
    await expect(requireModule("recruitment")).rejects.toThrow(/session has ended/i)
  })

  it("makes module pages 'not found' when off, and leaves shared pages alone", async () => {
    await expect(requirePage("bd:view")).resolves.toBeTruthy()
    await expect(requireModulePage("recruitment")).resolves.toBeUndefined()
    await save({ "business-development": false, recruitment: false })
    await expect(requirePage("bd:view")).rejects.toThrow("NEXT_NOT_FOUND")
    await expect(requireModulePage("recruitment")).rejects.toThrow("NEXT_NOT_FOUND")
    await expect(requireModulePage("hr-services")).resolves.toBeUndefined()
    await expect(requirePage("reports:view")).resolves.toBeTruthy()
    await expect(requirePage("settings:manage")).resolves.toBeTruthy()
  })

  it("keeps the permission check ahead of the 404 for pages: a role without access is redirected, not told the module is off", async () => {
    await save({ "business-development": false })
    asRole("employee")
    await expect(requirePage("settings:manage")).rejects.toThrow(/NEXT_REDIRECT/)
  })

  it("checks lead types against their own module", async () => {
    await save({ "hr-services": false })
    await expect(requireLeadTypeModule("hr_service")).rejects.toBeInstanceOf(ModuleDisabledError)
    await expect(requireLeadTypeModule("candidate")).resolves.toBeUndefined()
    await expect(requireLeadTypeModule("employer")).resolves.toBeUndefined()
    await expect(requireLeadTypeModule("unknown")).resolves.toBeUndefined()
    expect(await isModuleEnabledFor(auth.user, "hr-services")).toBe(false)
  })

  it("protects Business Development server functions and API routes", async () => {
    await save({ "business-development": false })
    await expect(createCompany({ name: "Blocked Ltd" })).rejects.toBeInstanceOf(ModuleDisabledError)
    await expect(listCompanies()).rejects.toBeInstanceOf(ModuleDisabledError)
    const post = await createCompanyRoute(
      new Request("http://x/api/business-development/companies", { method: "POST", body: JSON.stringify({ name: "Blocked Ltd" }) }),
    )
    expect(post.status).toBe(403)
    expect(await post.json()).toMatchObject({ error: expect.stringMatching(/turned off/) })
    const pdf = await invoicePdfRoute(new Request("http://x/api/business-development/invoices/x/pdf"), {
      params: Promise.resolve({ id: "00000000-0000-0000-0000-0000000000aa" }),
    })
    expect(pdf.status).toBe(403)
    // On: the same route moves on to its own checks (this invoice does not exist, so it answers with its own client error).
    await save({})
    const again = await invoicePdfRoute(new Request("http://x/api/business-development/invoices/x/pdf"), {
      params: Promise.resolve({ id: "00000000-0000-0000-0000-0000000000aa" }),
    })
    expect(again.status).not.toBe(403)
    expect(again.status).toBeLessThan(500)
  })

  it("protects recruitment server actions by the lead's own module", async () => {
    const [stage] = await db.select().from(s.stageDefinitions).where(eq(s.stageDefinitions.leadType, "hr_service")).limit(1)
    const [cStage] = await db.select().from(s.stageDefinitions).where(eq(s.stageDefinitions.leadType, "candidate")).limit(1)
    const [hr] = await db
      .insert(s.leads)
      .values({ organisationId: TEST_ORG_ID, leadType: "hr_service", name: "HR lead", enquiryDate: "2026-11-03", stageId: stage.id })
      .returning({ id: s.leads.id })
    const [cand] = await db
      .insert(s.leads)
      .values({ organisationId: TEST_ORG_ID, leadType: "candidate", name: "Candidate lead", enquiryDate: "2026-11-03", stageId: cStage.id })
      .returning({ id: s.leads.id })
    expect((await getLeadDetail(hr.id)).ok).toBe(true)
    await save({ "hr-services": false })
    const blocked = await getLeadDetail(hr.id)
    expect(blocked).toMatchObject({ ok: false, error: expect.stringMatching(/HR Services is turned off/) })
    expect((await getLeadDetail(cand.id)).ok).toBe(true)
  })
})

describe("every Business Development action", () => {
  const ID = "00000000-0000-4000-8000-0000000000aa"
  const DAY = "2026-12-20"
  const form = () => {
    const f = new FormData()
    for (const key of ["companyId", "enquiryId", "quotationId", "workOrderId", "invoiceId", "paymentId", "id", "idempotencyKey", "submissionKey"]) f.set(key, ID)
    for (const key of ["actualDate", "enquiryDate", "quoteDate", "invoiceDate", "paymentDate"]) f.set(key, DAY)
    for (const key of ["name", "company", "description", "reason", "note", "notes", "text", "invoiceNumber"]) f.set(key, "Blocked Co")
    for (const [key, v] of Object.entries({ kind: "enquiry", type: "service", status: "Accepted", outcome: "Connected", amount: "100", currency: "INR", method: "Cash", priority: "normal" }))
      f.set(key, v)
    f.append("allocationInvoiceId", ID)
    f.append("allocationAmount", "100")
    return f
  }
  /** Actions that take something else than one form. A new action is called with a form, and fails here until it is refused too. */
  const ARGS: Record<string, () => unknown[]> = {
    markQuotationSentAction: () => [ID],
    quotationStatusAction: () => [ID],
    updateWorkAction: () => {
      const f = form()
      f.set("status", "In Progress")
      return [f]
    },
    archiveStatusAction: () => [{ kind: "enquiry", id: ID }],
    restoreBdAction: () => [{ kind: "enquiry", id: ID }],
    deleteArchivedBdAction: () => [{ kind: "enquiry", id: ID }],
    enquiryDefaultsAction: () => [],
    quotationDefaultsAction: () => [ID],
    invoiceDefaultsAction: () => [ID],
    paymentDefaultsAction: () => [],
    companyChoicesAction: () => ["Co"],
  }
  const actions = Object.entries({ ...bdActions, ...bdFlowActions, completeBdFollowUpAction }) as [string, (...a: unknown[]) => Promise<unknown>][]
  const answers = async () =>
    Object.fromEntries(
      await inTurn(
        ...actions.map(([name, run]) => async () => {
          const r = await run(...(ARGS[name]?.() ?? [form()])).catch((e: Error) => ({ error: e.message }))
          return [name, /Business Development is turned off/.test(JSON.stringify(r) ?? "") ? "refused" : "let through"] as const
        }),
      ),
    )
  const all = (answer: string) => Object.fromEntries(actions.map(([name]) => [name, answer]))

  it("is refused when the company switched the module off", async () => {
    await save({ "business-development": false })
    expect(await answers()).toEqual(all("refused"))
  })

  it("is refused in a recruitment-only company, whatever page it is sent from", async () => {
    vi.stubEnv("MEPTOR_CLIENT_PROFILE", "recruitment")
    try {
      expect(await answers()).toEqual(all("refused"))
      await expect(requirePermission("bd:manage")).rejects.toBeInstanceOf(ModuleDisabledError)
      await expect(requireModule("recruitment")).resolves.toBeUndefined()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it("is let through while the module is on", async () => {
    expect(await answers()).toEqual(all("let through"))
  })
})

describe("data preservation", () => {
  it("disabling and re-enabling a module changes no record", async () => {
    const created = await createCompany({ name: "Preserved Industries Ltd", email: "keep@example.com" })
    const [stage] = await db.select().from(s.stageDefinitions).where(eq(s.stageDefinitions.leadType, "candidate")).limit(1)
    await db
      .insert(s.leads)
      .values({ organisationId: TEST_ORG_ID, leadType: "candidate", name: "Kept candidate", enquiryDate: "2026-11-04", stageId: stage.id })

    const snapshot = async () => ({
      companies: await db.select().from(s.bdCompanies).orderBy(s.bdCompanies.id),
      leads: await db.select().from(s.leads).orderBy(s.leads.id),
      companyCount: (await db.select({ n: count() }).from(s.bdCompanies))[0].n,
      leadCount: (await db.select({ n: count() }).from(s.leads))[0].n,
    })
    const before = await snapshot()
    expect(before.companyCount).toBeGreaterThan(0)

    await save({ "business-development": false, recruitment: false })
    await expect(listCompanies()).rejects.toBeInstanceOf(ModuleDisabledError)
    expect(await snapshot()).toEqual(before) // hidden, not changed

    await save({})
    expect(await snapshot()).toEqual(before)
    const companies = await listCompanies()
    expect(JSON.stringify(companies)).toContain(created.company.id)
  })
})

it("uses the real database handle for the module read (sanity)", () => {
  expect(getDb()).toBe(db)
})
