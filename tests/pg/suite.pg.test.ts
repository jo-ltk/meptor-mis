/**
 * Real-PostgreSQL release gate. Run with:  pnpm test:pg
 * Needs TEST_DATABASE_URL (owner role) and TEST_DATABASE_APP_URL (restricted runtime role) for the disposable
 * database meptor_mis_test - see docs/archive/artifacts/release-qa/POSTGRES_TEST_SETUP.md. Without them the run FAILS (BLOCKED),
 * it never silently passes and never falls back to PGlite. The suites run in a fixed order inside this one file.
 */
import { beforeAll, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))
// Server actions outside a Next.js request: redirect() surfaces its target, cache revalidation is a no-op.
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`)
  },
}))
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: () => unknown) => fn }))
vi.mock("@/lib/session", async () => {
  const { can } = await import("@/lib/permissions")
  const { auth } = await import("./auth-state")
  class PermissionError extends Error {}
  class SessionEndedError extends PermissionError {}
  const getCurrentUser = async () => auth.user
  const requirePermission = async (permission: Parameters<typeof can>[1]) => {
    if (!auth.user) throw new SessionEndedError("Your session has ended. Please sign in again.")
    if (!can(auth.user.role, permission)) throw new PermissionError("Forbidden")
    return auth.user
  }
  return {
    PermissionError,
    SessionEndedError,
    getCurrentUser,
    getRequestUser: () => undefined,
    withRequestUser: async (_user: unknown, fn: () => Promise<unknown>) => fn(),
    requirePermission,
    requireLeadTypeModule: async () => {
      if (!auth.user) throw new SessionEndedError("Your session has ended. Please sign in again.")
      return auth.user
    },
  }
})

import { actionsSuite } from "./actions.suite"
import { bdQa50Suite } from "./bd-qa50.suite"
import { archiveSuite } from "./archive.suite"
import { clientMisSuite } from "./client-mis.suite"
import { appUrl, checkTargets, ensureVerified, ownerUrl } from "./env"
import { legacySuite } from "./legacy.suite"
import { migrationSuite } from "./migrations.suite"
import { onboardingSuite } from "./onboarding.suite"
import { recruitmentSuite } from "./recruitment.suite"
import { rehearsalSuite } from "./rehearsal.suite"
import { rlsSuite } from "./rls.suite"

const problems = checkTargets(ownerUrl, appUrl)

describe("target safety guard", () => {
  it("rejects look-alike or unsafe targets (offline check, no connection)", () => {
    expect(checkTargets("postgres://a@localhost/prod", "postgres://b@localhost/prod")).not.toEqual([])
    expect(checkTargets("postgres://a@db.example.com/meptor_mis_test", "postgres://b@db.example.com/meptor_mis_test")).not.toEqual([])
    expect(checkTargets("postgres://a@localhost/meptor_mis_test", "postgres://a@localhost/meptor_mis_test")).not.toEqual([])
    expect(
      checkTargets(
        "postgres://meptor_migrator@localhost/meptor_mis_test",
        "postgres://meptor_app@localhost/meptor_mis_test",
        "postgres://meptor_auth@localhost/production",
      ),
    ).not.toEqual([])
    expect(checkTargets("pglite:memory", "pglite:memory")).not.toEqual([])
    expect(
      checkTargets(
        "postgres://meptor_migrator@localhost/meptor_mis_test",
        "postgres://meptor_app@localhost/meptor_mis_test",
        "postgres://meptor_auth@localhost/meptor_mis_test",
      ),
    ).toEqual([])
    expect(checkTargets("postgres://a@localhost/meptor_mis_test", "postgres://b@localhost/meptor_mis_test")).not.toEqual([])
  })
})

if (problems.length) {
  // BLOCKED: no database client is created at all, so nothing can connect to an unknown server.
  describe("real PostgreSQL validation", () => {
    it(`BLOCKED - ${problems.join(" ")}`, () => {
      throw new Error(`BLOCKED (not run): ${problems.join(" ")} See docs/archive/artifacts/release-qa/POSTGRES_TEST_SETUP.md.`)
    })
  })
} else {
  describe("real PostgreSQL validation", () => {
    beforeAll(async () => {
      await ensureVerified() // connects only to the two verified URLs; throws unless meptor_mis_test + marker + safe roles
    })
    it("target is the verified disposable database", async () => {
      await ensureVerified()
    })
    migrationSuite()
    onboardingSuite()
    rehearsalSuite()
    rlsSuite()
    legacySuite()
    actionsSuite()
    recruitmentSuite()
    clientMisSuite()
    archiveSuite()
    bdQa50Suite()
  })
}
