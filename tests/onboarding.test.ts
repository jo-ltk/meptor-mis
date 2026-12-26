import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { eq } from "drizzle-orm"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const { auth, ctx } = vi.hoisted(() => ({
  auth: {
    signedOut: false,
    user: { id: "ob-admin", name: "Admin", email: "ob-admin@example.com", role: "admin" } as {
      id: string
      name: string
      email: string
      role: string
    },
  },
  ctx: { orgId: "00000000-0000-0000-0000-000000000001" as string | null },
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
    organisationSteps: async () => ({
      transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn((await import("@/db")).getDb()),
    }),
  }
})

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { saveBrandingAction } from "@/app/(app)/dashboard/admin/settings/branding/actions"
import { saveModulesAction } from "@/app/(app)/dashboard/admin/settings/modules/actions"
import { advanceOnboardingAction, completeOnboardingAction, saveCompanyAction } from "@/app/(app)/dashboard/onboarding/actions"
import { DEFAULT_BRANDING_INPUT } from "@/lib/branding/model"
import { readBranding } from "@/lib/branding/service"
import { readModules } from "@/lib/modules/service"
import { onboardingStateFor } from "@/lib/onboarding/access"
import { companyInputSchema, LAST_STEP, normaliseCompany, normaliseOnboarding } from "@/lib/onboarding/model"
import { readCompany, readOnboarding, saveCompanyProfile, startOnboarding } from "@/lib/onboarding/service"
import { getSettings } from "@/lib/settings"
import { ensureTestOrganisation, ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

const ORG_B = "00000000-0000-0000-0000-0000000000b2"
const COMPANY = {
  companyName: "Acme Staffing",
  businessType: "Recruitment agency",
  industry: "Healthcare",
  contactEmail: "hello@acme.example",
  phone: "+91 98470 43210",
  website: "https://acme.example",
  address: "12 MG Road, Pune",
  country: "IN",
  timeZone: "Asia/Kolkata",
}

let client: PGlite
let db: Db
const asOrg = (id: string | null) => void (ctx.orgId = id)
const asRole = (role: string) => void (auth.user = { ...auth.user, role })
const brandingForm = (input: unknown) => {
  const f = new FormData()
  f.set("settings", JSON.stringify(input))
  return f
}
async function reachReview() {
  expect((await saveCompanyAction(COMPANY)).ok).toBe(true)
  for (const n of [3, 4, 5, 6]) expect((await advanceOnboardingAction(n)).ok, `step ${n}`).toBe(true)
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
  auth.user = { id: "ob-admin", name: "Admin", email: "ob-admin@example.com", role: "admin" }
  await db.delete(s.settings)
  asOrg(TEST_ORG_ID)
})

describe("company validation", () => {
  const ok = companyInputSchema.safeParse(COMPANY)
  it("accepts a complete company and trims it", () => {
    expect(ok.success).toBe(true)
    expect(
      companyInputSchema.parse({ ...COMPANY, companyName: "  Acme  ", industry: "", phone: "", website: "", address: "" }),
    ).toMatchObject({ companyName: "Acme", phone: "" })
  })
  it.each([
    ["name", { companyName: "" }, "companyName"],
    ["name too short", { companyName: "A" }, "companyName"],
    ["email missing", { contactEmail: "" }, "contactEmail"],
    ["invalid email", { contactEmail: "not-an-email" }, "contactEmail"],
    ["invalid website", { website: "acme.example" }, "website"],
    ["javascript website", { website: "javascript:alert(1)" }, "website"],
    ["invalid phone", { phone: "call me" }, "phone"],
    ["unknown business type", { businessType: "Pirates" }, "businessType"],
    ["unknown country", { country: "ZZ" }, "country"],
    ["invalid time zone", { timeZone: "Mars/Olympus" }, "timeZone"],
    ["long address", { address: "x".repeat(301) }, "address"],
  ])("rejects %s", (_n, over, field) => {
    const r = companyInputSchema.safeParse({ ...COMPANY, ...over })
    expect(r.success).toBe(false)
    expect(r.error?.issues[0].path[0]).toBe(field)
  })
  it("rejects an organisation id or any extra field", () => {
    expect(companyInputSchema.safeParse({ ...COMPANY, organisationId: ORG_B }).success).toBe(false)
  })
  it("reads progress tolerantly: nothing, junk or a damaged row means completed (legacy), never stuck", () => {
    for (const raw of [undefined, null, "x", 3, {}, { status: "weird" }]) expect(normaliseOnboarding(raw).status).toBe("completed")
    expect(normaliseOnboarding({ status: "in_progress", step: 99, startedAt: "2026-01-01" })).toMatchObject({
      status: "in_progress",
      step: LAST_STEP,
    })
    expect(normaliseOnboarding({ status: "in_progress", step: "x" })).toMatchObject({ step: 0 })
    expect(normaliseCompany({ country: "ZZ", phone: "+1 555 0100 000" })).toMatchObject({ country: "IN", phone: "+1 555 0100 000" })
  })
})

describe("starting, saving, resuming and completing", () => {
  it("a new organisation starts in progress at step 0; starting twice changes nothing", async () => {
    expect(await startOnboarding(db, { organisationId: TEST_ORG_ID, userId: "ob-admin" })).toBe(true)
    expect(await readOnboarding(db, TEST_ORG_ID)).toMatchObject({ status: "in_progress", step: 0 })
    expect(await startOnboarding(db, { organisationId: TEST_ORG_ID, userId: "ob-admin" })).toBe(false)
  })

  it("walks the steps, persists each one and resumes where it was left", async () => {
    await startOnboarding(db, { organisationId: TEST_ORG_ID, userId: "ob-admin" })
    expect((await advanceOnboardingAction(1)).ok).toBe(true)
    expect(await readOnboarding(db, TEST_ORG_ID)).toMatchObject({ step: 1 })

    const company = await saveCompanyAction(COMPANY)
    expect(company.ok).toBe(true)
    expect(await readOnboarding(db, TEST_ORG_ID)).toMatchObject({ step: 2 })

    // Company details are in the existing homes: branding identity, the company row and the time zone setting.
    const b = await readBranding(db, TEST_ORG_ID)
    expect(b.identity).toMatchObject({ companyName: "Acme Staffing", contactEmail: "hello@acme.example", website: "https://acme.example" })
    expect(await readCompany(db, TEST_ORG_ID)).toEqual(COMPANY)
    expect((await getSettings(db)).timeZone).toBe("Asia/Kolkata")

    // Leave and come back: a fresh read gives the same answers.
    expect(await onboardingStateFor(auth.user)).toMatchObject({ status: "in_progress", step: 2 })
    expect(await readCompany(db, TEST_ORG_ID)).toEqual(COMPANY)
    // Going backwards in the UI never lowers the saved furthest step.
    expect((await advanceOnboardingAction(1)).ok).toBe(true)
    expect(await readOnboarding(db, TEST_ORG_ID)).toMatchObject({ step: 2 })
  })

  it("cannot jump ahead of the next step", async () => {
    await startOnboarding(db, { organisationId: TEST_ORG_ID, userId: "ob-admin" })
    expect(await advanceOnboardingAction(4)).toMatchObject({ ok: false, error: expect.stringMatching(/earlier steps/) })
    expect(await advanceOnboardingAction(99)).toMatchObject({ ok: false })
    expect(await advanceOnboardingAction("2")).toMatchObject({ ok: false })
    expect(await readOnboarding(db, TEST_ORG_ID)).toMatchObject({ step: 0 })
  })

  it("keeps the branding and modules saved by the existing actions, and applies them as the real settings", async () => {
    await startOnboarding(db, { organisationId: TEST_ORG_ID, userId: "ob-admin" })
    await saveCompanyAction(COMPANY)
    const before = await readBranding(db, TEST_ORG_ID)
    const r = await saveBrandingAction(
      brandingForm({
        ...DEFAULT_BRANDING_INPUT,
        identity: before.identity,
        colours: { ...DEFAULT_BRANDING_INPUT.colours, primary: "#7c3aed" },
        theme: { mode: "dark", brandColours: true },
        sidebar: { ...DEFAULT_BRANDING_INPUT.sidebar, defaultState: "collapsed" },
        dashboard: { ...DEFAULT_BRANDING_INPUT.dashboard, density: "compact" },
      }),
    )
    expect(r.ok).toBe(true)
    expect((await saveModulesAction({ enabled: { recruitment: true, "hr-services": false, "business-development": true } })).ok).toBe(true)
    const b = await readBranding(db, TEST_ORG_ID)
    expect(b.colours.primary).toBe("#7c3aed")
    expect(b.theme.mode).toBe("dark")
    expect(b.sidebar.defaultState).toBe("collapsed")
    expect(b.dashboard.density).toBe("compact")
    expect(b.identity.companyName).toBe("Acme Staffing") // the company step's identity survives the branding step
    expect((await readModules(db, TEST_ORG_ID)).enabled).toEqual({ recruitment: true, "hr-services": false, "business-development": true })
  })

  it("re-saving the company step keeps colours and tagline chosen elsewhere", async () => {
    await startOnboarding(db, { organisationId: TEST_ORG_ID, userId: "ob-admin" })
    await saveCompanyAction(COMPANY)
    const b = await readBranding(db, TEST_ORG_ID)
    await saveBrandingAction(
      brandingForm({
        ...DEFAULT_BRANDING_INPUT,
        identity: { ...b.identity, tagline: "People first" },
        colours: { ...DEFAULT_BRANDING_INPUT.colours, primary: "#7c3aed" },
      }),
    )
    await saveCompanyAction({ ...COMPANY, companyName: "Acme Staffing Ltd" })
    const after = await readBranding(db, TEST_ORG_ID)
    expect(after.identity).toMatchObject({ companyName: "Acme Staffing Ltd", tagline: "People first" })
    expect(after.colours.primary).toBe("#7c3aed")
  })

  it("invalid input saves nothing and does not advance", async () => {
    await startOnboarding(db, { organisationId: TEST_ORG_ID, userId: "ob-admin" })
    for (const bad of [
      { ...COMPANY, contactEmail: "nope" },
      { ...COMPANY, website: "ftp://x" },
      { ...COMPANY, companyName: "" },
      null,
      "x",
    ])
      expect((await saveCompanyAction(bad)).ok).toBe(false)
    expect(await readOnboarding(db, TEST_ORG_ID)).toMatchObject({ step: 0 })
    expect((await readBranding(db, TEST_ORG_ID)).identity.companyName).toBe("")
  })

  it("will not complete early, and completes exactly once", async () => {
    await startOnboarding(db, { organisationId: TEST_ORG_ID, userId: "ob-admin" })
    expect(await completeOnboardingAction()).toMatchObject({ ok: false, error: expect.stringMatching(/Finish all the steps/) })
    await saveCompanyAction(COMPANY)
    expect((await completeOnboardingAction()).ok).toBe(false)
    expect((await readOnboarding(db, TEST_ORG_ID)).status).toBe("in_progress")

    for (const n of [3, 4, 5, 6]) await advanceOnboardingAction(n)
    const done = await completeOnboardingAction()
    expect(done.ok).toBe(true)
    expect(await readOnboarding(db, TEST_ORG_ID)).toMatchObject({ status: "completed", completedBy: "ob-admin" })
    expect((await onboardingStateFor(auth.user)).status).toBe("completed")

    // A second completion, further steps or edits through the wizard are refused and change nothing.
    const again = await completeOnboardingAction()
    expect(again).toMatchObject({ ok: false, error: expect.stringMatching(/already complete/) })
    expect((await saveCompanyAction({ ...COMPANY, companyName: "Changed" })).ok).toBe(false)
    expect((await advanceOnboardingAction(5)).ok).toBe(false)
    expect((await readBranding(db, TEST_ORG_ID)).identity.companyName).toBe("Acme Staffing")
  })

  it("refuses completion when a required company detail was removed", async () => {
    await startOnboarding(db, { organisationId: TEST_ORG_ID, userId: "ob-admin" })
    await reachReview()
    const b = await readBranding(db, TEST_ORG_ID)
    await saveBrandingAction(brandingForm({ ...DEFAULT_BRANDING_INPUT, identity: { ...b.identity, contactEmail: "" } }))
    expect(await completeOnboardingAction()).toMatchObject({ ok: false, error: expect.stringMatching(/contact email/i) })
    expect((await readOnboarding(db, TEST_ORG_ID)).status).toBe("in_progress")
  })
})

describe("existing organisations", () => {
  it("an organisation with no progress row is complete: it skips onboarding and cannot be started over", async () => {
    expect((await readOnboarding(db, TEST_ORG_ID)).status).toBe("completed")
    expect((await onboardingStateFor(auth.user)).status).toBe("completed")
    expect(await completeOnboardingAction()).toMatchObject({ ok: false, error: expect.stringMatching(/already complete/) })
  })

  it("starting onboarding never resets a completed organisation", async () => {
    await startOnboarding(db, { organisationId: TEST_ORG_ID, userId: "ob-admin" })
    await reachReview()
    await completeOnboardingAction()
    expect(await startOnboarding(db, { organisationId: TEST_ORG_ID, userId: "ob-admin" })).toBe(false)
    expect((await readOnboarding(db, TEST_ORG_ID)).status).toBe("completed")
  })

  it("an incomplete organisation resumes, and its existing branding and modules are untouched until a step saves them", async () => {
    await saveBrandingAction(
      brandingForm({
        ...DEFAULT_BRANDING_INPUT,
        identity: { ...DEFAULT_BRANDING_INPUT.identity, companyName: "Legacy Co" },
        colours: { ...DEFAULT_BRANDING_INPUT.colours, primary: "#aa0000" },
      }),
    )
    await saveModulesAction({ enabled: { recruitment: false, "hr-services": true, "business-development": true } })
    const brandingBefore = await readBranding(db, TEST_ORG_ID)
    const modulesBefore = await readModules(db, TEST_ORG_ID)

    await startOnboarding(db, { organisationId: TEST_ORG_ID, userId: "ob-admin" })
    await advanceOnboardingAction(1)
    expect(await onboardingStateFor(auth.user)).toMatchObject({ status: "in_progress", step: 1 })
    expect(await readBranding(db, TEST_ORG_ID)).toEqual(brandingBefore)
    expect(await readModules(db, TEST_ORG_ID)).toEqual(modulesBefore)
    expect((await readCompany(db, TEST_ORG_ID)).companyName).toBe("Legacy Co") // the wizard is prefilled from what exists
  })
})

describe("who may run onboarding", () => {
  it.each(["manager", "employee", "viewer"])("forbids the %s role from every onboarding action", async (role) => {
    await startOnboarding(db, { organisationId: TEST_ORG_ID, userId: "ob-admin" })
    asRole(role)
    expect((await saveCompanyAction(COMPANY)).ok).toBe(false)
    expect((await advanceOnboardingAction(1)).ok).toBe(false)
    expect((await completeOnboardingAction()).ok).toBe(false)
    expect(await readOnboarding(db, TEST_ORG_ID)).toMatchObject({ status: "in_progress", step: 0 })
    expect((await readBranding(db, TEST_ORG_ID)).identity.companyName).toBe("")
  })

  it("rejects signed-out requests", async () => {
    await startOnboarding(db, { organisationId: TEST_ORG_ID, userId: "ob-admin" })
    auth.signedOut = true
    expect((await saveCompanyAction(COMPANY)).ok).toBe(false)
    expect((await completeOnboardingAction()).ok).toBe(false)
  })

  it("fails safely with no organisation context", async () => {
    asOrg(null)
    expect((await saveCompanyAction(COMPANY)).ok).toBe(false)
    expect((await completeOnboardingAction()).ok).toBe(false)
    expect((await onboardingStateFor({ id: "nobody" })).status).toBe("completed")
  })
})

describe("organisation isolation", () => {
  it("keeps each organisation's progress and company separate", async () => {
    await startOnboarding(db, { organisationId: TEST_ORG_ID, userId: "ob-admin" })
    await startOnboarding(db, { organisationId: ORG_B, userId: "ob-admin" })
    await saveCompanyAction(COMPANY)
    expect(await readOnboarding(db, TEST_ORG_ID)).toMatchObject({ step: 2 })
    expect(await readOnboarding(db, ORG_B)).toMatchObject({ step: 0 })
    expect((await readBranding(db, ORG_B)).identity.companyName).toBe("")

    asOrg(ORG_B)
    await saveCompanyAction({ ...COMPANY, companyName: "Org B Ltd", timeZone: "Europe/London" })
    for (const n of [3, 4, 5, 6]) await advanceOnboardingAction(n)
    await completeOnboardingAction()
    expect((await readOnboarding(db, ORG_B)).status).toBe("completed")
    expect((await readOnboarding(db, TEST_ORG_ID)).status).toBe("in_progress")
    expect((await readBranding(db, TEST_ORG_ID)).identity.companyName).toBe("Acme Staffing")
    expect((await readCompany(db, TEST_ORG_ID)).timeZone).toBe("Asia/Kolkata")
    expect((await readCompany(db, ORG_B)).timeZone).toBe("Europe/London")
  })

  it("ignores an organisation id supplied by the client", async () => {
    await startOnboarding(db, { organisationId: ORG_B, userId: "ob-admin" })
    await startOnboarding(db, { organisationId: TEST_ORG_ID, userId: "ob-admin" })
    expect((await saveCompanyAction({ ...COMPANY, organisationId: ORG_B })).ok).toBe(false)
    expect((await readBranding(db, ORG_B)).identity.companyName).toBe("")
    await saveCompanyAction(COMPANY) // legitimate call writes to the session's organisation only
    expect((await readBranding(db, ORG_B)).identity.companyName).toBe("")
    expect((await readBranding(db, TEST_ORG_ID)).identity.companyName).toBe("Acme Staffing")
    const rows = await db.select().from(s.settings).where(eq(s.settings.key, "onboarding"))
    expect(rows.filter((r) => r.organisationId === ORG_B)).toHaveLength(1)
  })
})

describe("organisation profile (Settings > General)", () => {
  it("edits the company details after setup without touching onboarding progress, and rejects invalid input", async () => {
    expect((await readOnboarding(db, TEST_ORG_ID)).status).toBe("completed")
    const who = { organisationId: TEST_ORG_ID, userId: "ob-admin" }
    await saveCompanyProfile(db, { ...who, input: { ...COMPANY, address: "1 New Street, Kochi", industry: "IT staffing" } })
    expect(await readCompany(db, TEST_ORG_ID)).toEqual({ ...COMPANY, address: "1 New Street, Kochi", industry: "IT staffing" })
    expect(await readOnboarding(db, TEST_ORG_ID)).toEqual(normaliseOnboarding(undefined))
    await expect(saveCompanyProfile(db, { ...who, input: { ...COMPANY, contactEmail: "nope" } })).rejects.toThrow()
    expect((await readCompany(db, TEST_ORG_ID)).address).toBe("1 New Street, Kochi")
  })
})
