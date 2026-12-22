/**
 * Phase 6 – licence activation, status control, entitlements, restricted access and platform administration, through the REAL services and
 * server actions on in-memory PGlite. Only the framework edges and the Better Auth session source are replaced.
 */
import { PGlite } from "@electric-sql/pglite"
import { createPublicKey, generateKeyPairSync } from "node:crypto"
import { drizzle } from "drizzle-orm/pglite"
import { eq } from "drizzle-orm"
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
    ensureIdentityKeyProvisioned: async () => true,
    getUserDb: () => db(),
    requireCurrentOrgId: () => who.orgId,
    withUserContext: async (_u: string, a: unknown, b?: unknown) =>
      (typeof a === "function" ? a : (b as (tx: unknown) => Promise<unknown>))(db()),
  }
})

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { activateLicenceAction, deactivateLicenceAction } from "@/app/(app)/dashboard/admin/settings/licence/actions"
import {
  createLicenceAction,
  setLicenceStatusAction,
  updateLicenceTermsAction,
} from "@/app/(app)/dashboard/admin/platform/licences/actions"
import { LicenceError } from "@/lib/errors"
import {
  accessFromRecord,
  assertSeatAvailable,
  countSeats,
  explainAccess,
  hasFeature,
  licensedModules,
  seatUsage,
} from "@/lib/licence/enforcement"
import { signLicenceToken, type TokenPayload } from "@/lib/licence/token"
import {
  activateLicenceToken,
  changeLicenceStatus,
  listPlatformLicences,
  platformCreateLicence,
  platformUpdateTerms,
  readLicence,
  readLicenceEvents,
} from "@/lib/licence/service"
import { isPlatformAdmin, requirePlatformAdmin } from "@/lib/platform-admin"
import { requirePermission } from "@/lib/session"

const ORG_A = "00000000-0000-4000-8000-0000000000a6"
const ORG_B = "00000000-0000-4000-8000-0000000000b6"
const U = { aOwner: "l-a-owner", aMgr: "l-a-mgr", bOwner: "l-b-owner", platform: "l-platform" }
const PLATFORM_EMAIL = `${U.platform}@example.com`

const { publicKey, privateKey } = generateKeyPairSync("ed25519")
const PUB = publicKey.export({ type: "spki", format: "pem" }).toString()
const PRIV = privateKey.export({ type: "pkcs8", format: "pem" }).toString()
const OTHER = generateKeyPairSync("ed25519")
void createPublicKey

let n = 0
const payload = (over: Partial<TokenPayload> = {}): TokenPayload => ({
  v: 1,
  ref: `MEP-TEST-${String(++n).padStart(4, "0")}-ZZZZ`,
  org: ORG_A,
  customer: "Org A Ltd",
  edition: "professional",
  features: null,
  maxUsers: null,
  issuedAt: Math.floor(Date.now() / 1000) - 60,
  expiresAt: null,
  ...over,
})
const token = (over: Partial<TokenPayload> = {}) => signLicenceToken(payload(over), PRIV)
const TERMS = { customerName: "Org A Ltd", edition: "professional" as const, features: null, maxUsers: null, expiresAt: null }

let client: PGlite
let db: Db
const as = (userId: string | null, orgId: string | null = null) => {
  who.userId = userId
  who.orgId = orgId
}
async function seed(userId: string, orgId: string | null, role: string, platformRole = "viewer") {
  await db
    .insert(s.user)
    .values({ id: userId, name: userId, email: `${userId}@example.com`, emailVerified: true, role: platformRole })
    .onConflictDoNothing()
  if (orgId) await db.insert(s.organisationMembers).values({ organisationId: orgId, userId, role, isDefault: true })
}
async function reset() {
  await db.delete(s.licenceEvents)
  await db.delete(s.organisationLicences)
}

beforeAll(async () => {
  process.env.PLATFORM_ADMIN_EMAILS = PLATFORM_EMAIL
  process.env.LICENCE_PUBLIC_KEY = PUB
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await db.insert(s.organisations).values([
    { id: ORG_A, name: "Org A", slug: "org-a6", status: "active" },
    { id: ORG_B, name: "Org B", slug: "org-b6", status: "active" },
  ])
  await seed(U.aOwner, ORG_A, "owner", "admin") // an organisation owner whose platform account role is ALSO admin: still not a platform administrator
  await seed(U.aMgr, ORG_A, "manager")
  await seed(U.bOwner, ORG_B, "owner")
  await seed(U.platform, null, "", "admin")
})
afterAll(async () => {
  setDbForTests(undefined)
  delete process.env.PLATFORM_ADMIN_EMAILS
  delete process.env.LICENCE_PUBLIC_KEY
  await client.close()
})
beforeEach(async () => {
  auditLog.length = 0
  as(null)
  await reset()
})

describe("activating a licence key", () => {
  it("activates a valid key, recording a hash — never the key — and an event", async () => {
    const t = token()
    const r = await activateLicenceToken(db, { organisationId: ORG_A, userId: U.aOwner, token: t, publicKey: PUB })
    expect(r).toMatchObject({ ok: true, licence: { status: "active", edition: "professional", source: "token" } })
    const [row] = await db.select().from(s.organisationLicences)
    expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(row)).not.toContain(t.split(".")[2])
    const ev = await readLicenceEvents(db, ORG_A)
    expect(ev.map((e) => e.action)).toEqual(["activated"])
    expect(JSON.stringify(ev)).not.toContain(t.split(".")[2])
  })

  it("rejects forged, wrong-key, malformed, wrong-organisation, expired and unconfigured keys with generic messages", async () => {
    const act = (tok: string, key: string | null = PUB, org = ORG_A) =>
      activateLicenceToken(db, { organisationId: org, userId: U.aOwner, token: tok, publicKey: key ?? undefined })
    expect(await act(signLicenceToken(payload(), OTHER.privateKey.export({ type: "pkcs8", format: "pem" }).toString()))).toMatchObject({
      ok: false,
      code: "invalid",
    })
    expect(await act("not-a-key")).toMatchObject({ ok: false, code: "invalid" })
    expect(await act(token({ org: ORG_B }))).toMatchObject({ ok: false, code: "wrong_organisation" })
    expect(await act(token({ expiresAt: Math.floor(Date.now() / 1000) - 10 }))).toMatchObject({ ok: false, code: "expired" })
    expect(await act(token(), null)).toMatchObject({ ok: false, code: "no_key" })
    expect(await readLicence(db, ORG_A)).toBeNull()
  })

  it("a key issued for organisation A cannot be activated by organisation B, and does not leak whose it is", async () => {
    const r = await activateLicenceToken(db, { organisationId: ORG_B, userId: U.bOwner, token: token({ org: ORG_A }), publicKey: PUB })
    expect(r).toMatchObject({ ok: false, code: "wrong_organisation" })
    expect(JSON.stringify(r)).not.toContain(ORG_A)
    expect(await readLicence(db, ORG_B)).toBeNull()
  })

  it("is idempotent for the same key, and a key already used by another organisation is refused as replayed", async () => {
    const t = token()
    await activateLicenceToken(db, { organisationId: ORG_A, userId: U.aOwner, token: t, publicKey: PUB })
    expect(await activateLicenceToken(db, { organisationId: ORG_A, userId: U.aOwner, token: t, publicKey: PUB })).toMatchObject({
      ok: true,
    })
    expect((await readLicenceEvents(db, ORG_A)).length).toBe(1)
    // The same hash cannot be stored for a second organisation row.
    await expect(
      db.insert(s.organisationLicences).values({
        organisationId: ORG_B,
        licenceRef: "MEP-DUPL-ICAT-EXXX",
        tokenHash: (await readLicence(db, ORG_A)) ? (await db.select().from(s.organisationLicences))[0].tokenHash : null,
        source: "token",
        customerName: "x",
        edition: "starter",
        status: "active",
      }),
    ).rejects.toBeTruthy()
  })

  it("allows an upgrade with a newer key (history kept) but never lets a key lift a suspension or revocation", async () => {
    await activateLicenceToken(db, { organisationId: ORG_A, userId: U.aOwner, token: token({ edition: "starter" }), publicKey: PUB })
    const up = await activateLicenceToken(db, {
      organisationId: ORG_A,
      userId: U.aOwner,
      token: token({ edition: "enterprise" }),
      publicKey: PUB,
    })
    expect(up).toMatchObject({ ok: true, licence: { edition: "enterprise" } })
    await changeLicenceStatus(db, {
      actor: { kind: "platform", userId: U.platform },
      organisationId: ORG_A,
      to: "suspended",
      reason: "non-payment",
    })
    expect(await activateLicenceToken(db, { organisationId: ORG_A, userId: U.aOwner, token: token(), publicKey: PUB })).toMatchObject({
      ok: false,
      code: "blocked",
    })
    await changeLicenceStatus(db, {
      actor: { kind: "platform", userId: U.platform },
      organisationId: ORG_A,
      to: "revoked",
      reason: "refund",
    })
    expect(await activateLicenceToken(db, { organisationId: ORG_A, userId: U.aOwner, token: token(), publicKey: PUB })).toMatchObject({
      ok: false,
      code: "blocked",
    })
    expect((await readLicenceEvents(db, ORG_A)).map((e) => e.action).sort()).toEqual(["activated", "activated", "revoked", "suspended"])
  })
})

describe("platform licence control", () => {
  const plat = { kind: "platform" as const, userId: U.platform }

  it("creates one pending licence per organisation, edits its terms and reports a conflict on a duplicate", async () => {
    expect(await platformCreateLicence(db, { adminUserId: U.platform, organisationId: ORG_A, terms: TERMS })).toMatchObject({
      ok: true,
      licence: { status: "pending", source: "platform" },
    })
    expect(await platformCreateLicence(db, { adminUserId: U.platform, organisationId: ORG_A, terms: TERMS })).toMatchObject({
      ok: false,
      code: "exists",
    })
    expect(
      await platformUpdateTerms(db, {
        adminUserId: U.platform,
        organisationId: ORG_A,
        terms: { ...TERMS, edition: "enterprise", maxUsers: 40 },
      }),
    ).toMatchObject({ ok: true, licence: { edition: "enterprise", maxUsers: 40, status: "pending" } })
    await expect(
      platformCreateLicence(db, { adminUserId: U.platform, organisationId: ORG_B, terms: { ...TERMS, edition: "gold" } }),
    ).rejects.toBeTruthy()
  })

  it("follows the transition table: activate, suspend, reinstate, deactivate, revoke, reissue — and refuses the rest", async () => {
    await platformCreateLicence(db, { adminUserId: U.platform, organisationId: ORG_A, terms: TERMS })
    const go = (to: Parameters<typeof changeLicenceStatus>[1]["to"], extra = {}) =>
      changeLicenceStatus(db, { actor: plat, organisationId: ORG_A, to, ...extra })
    expect(await go("suspended")).toMatchObject({ ok: false, code: "forbidden" }) // pending → suspended
    expect(await go("active")).toMatchObject({ ok: true, licence: { status: "active" } })
    expect(await go("suspended")).toMatchObject({ ok: true })
    expect(await go("active")).toMatchObject({ ok: true })
    expect(await go("revoked", { reason: "chargeback" })).toMatchObject({
      ok: true,
      licence: { storedStatus: "revoked", revokedReason: "chargeback" },
    })
    expect(await go("active")).toMatchObject({ ok: false, code: "forbidden" })
    expect(await go("pending")).toMatchObject({ ok: true, licence: { status: "pending", revokedReason: null } })
    expect((await readLicenceEvents(db, ORG_A)).map((e) => e.action)).toEqual(
      expect.arrayContaining(["created", "activated", "suspended", "reinstated", "revoked", "reissued"]),
    )
  })

  it("renewing an expired licence needs a future expiry date", async () => {
    await platformCreateLicence(db, {
      adminUserId: U.platform,
      organisationId: ORG_A,
      terms: { ...TERMS, expiresAt: new Date(Date.now() + 3600_000) },
    })
    await changeLicenceStatus(db, { actor: plat, organisationId: ORG_A, to: "active" })
    await db.update(s.organisationLicences).set({ expiresAt: new Date(Date.now() - 1000) })
    expect((await readLicence(db, ORG_A))?.status).toBe("expired")
    expect(await changeLicenceStatus(db, { actor: plat, organisationId: ORG_A, to: "active" })).toMatchObject({
      ok: false,
      code: "expired",
    })
    expect(
      await changeLicenceStatus(db, { actor: plat, organisationId: ORG_A, to: "active", renewUntil: new Date(Date.now() + 86400_000) }),
    ).toMatchObject({ ok: true, licence: { status: "active" } })
  })

  it("an organisation actor cannot suspend or revoke, only deactivate its own active licence", async () => {
    await activateLicenceToken(db, { organisationId: ORG_A, userId: U.aOwner, token: token(), publicKey: PUB })
    const org = { kind: "organisation" as const, userId: U.aOwner }
    expect(await changeLicenceStatus(db, { actor: org, organisationId: ORG_A, to: "suspended" })).toMatchObject({
      ok: false,
      code: "forbidden",
    })
    expect(await changeLicenceStatus(db, { actor: org, organisationId: ORG_A, to: "revoked" })).toMatchObject({
      ok: false,
      code: "forbidden",
    })
    expect(await changeLicenceStatus(db, { actor: org, organisationId: ORG_A, to: "deactivated" })).toMatchObject({ ok: true })
  })

  it("lists every organisation's licence for the platform, but an organisation reads only its own", async () => {
    await platformCreateLicence(db, { adminUserId: U.platform, organisationId: ORG_A, terms: TERMS })
    await platformCreateLicence(db, { adminUserId: U.platform, organisationId: ORG_B, terms: { ...TERMS, customerName: "Org B Ltd" } })
    expect((await listPlatformLicences(db)).map((r) => r.organisationSlug).sort()).toEqual(["org-a6", "org-b6"])
    expect((await readLicence(db, ORG_A))?.customerName).toBe("Org A Ltd")
    expect((await readLicence(db, ORG_B))?.customerName).toBe("Org B Ltd")
    expect((await readLicenceEvents(db, ORG_A)).every((e) => e.detail !== null)).toBe(true)
  })
})

describe("platform administrator is not an organisation administrator (and vice versa)", () => {
  it("only the allow-listed platform account passes; an organisation owner whose account role is admin does not", async () => {
    as(U.platform)
    expect((await requirePlatformAdmin()).id).toBe(U.platform)
    as(U.aOwner, ORG_A)
    await expect(requirePlatformAdmin()).rejects.toThrow(/Platform administrator/)
    as(U.aMgr, ORG_A)
    await expect(requirePlatformAdmin()).rejects.toThrow()
    as(null)
    await expect(requirePlatformAdmin()).rejects.toThrow()
    expect(isPlatformAdmin({ role: "admin", email: "x@example.com", platformRole: "admin" })).toBe(false)
    expect(isPlatformAdmin({ role: "admin", email: PLATFORM_EMAIL, platformRole: "viewer" })).toBe(false)
  })

  it("platform actions refuse an organisation owner and an anonymous caller, and change nothing", async () => {
    for (const who_ of [U.aOwner, U.aMgr, null]) {
      as(who_, who_ ? ORG_A : null)
      expect((await createLicenceAction({ organisationId: ORG_A, terms: TERMS })).ok).toBe(false)
      expect((await updateLicenceTermsAction({ organisationId: ORG_A, terms: TERMS })).ok).toBe(false)
      expect((await setLicenceStatusAction({ organisationId: ORG_A, to: "active" })).ok).toBe(false)
    }
    expect(await readLicence(db, ORG_A)).toBeNull()
  })

  it("the platform administrator can issue and change a licence through the actions; the organisation cannot self-issue", async () => {
    as(U.platform)
    expect(await createLicenceAction({ organisationId: ORG_A, terms: TERMS })).toMatchObject({ ok: true })
    expect(await setLicenceStatusAction({ organisationId: ORG_A, to: "active" })).toMatchObject({ ok: true })
    expect((await readLicence(db, ORG_A))?.status).toBe("active")
    as(U.aOwner, ORG_A)
    expect((await setLicenceStatusAction({ organisationId: ORG_A, to: "suspended" })).ok).toBe(false)
  })
})

describe("organisation licence actions", () => {
  it("an owner activates a key for their own organisation, with an audit entry that has no key in it", async () => {
    as(U.aOwner, ORG_A)
    const t = token()
    expect(await activateLicenceAction({ token: t })).toMatchObject({ ok: true })
    expect((await readLicence(db, ORG_A))?.status).toBe("active")
    expect(auditLog.at(-1)).toMatchObject({ action: "licence.activated", organisationId: ORG_A })
    expect(JSON.stringify(auditLog)).not.toContain(t.split(".")[2])
  })

  it("a manager cannot activate or deactivate; a key for another organisation fails for the owner", async () => {
    as(U.aMgr, ORG_A)
    expect((await activateLicenceAction({ token: token() })).ok).toBe(false)
    as(U.aOwner, ORG_A)
    expect((await activateLicenceAction({ token: token({ org: ORG_B }) })).ok).toBe(false)
    expect(await readLicence(db, ORG_A)).toBeNull()
    await activateLicenceAction({ token: token() })
    as(U.aMgr, ORG_A)
    expect((await deactivateLicenceAction()).ok).toBe(false)
    expect((await readLicence(db, ORG_A))?.status).toBe("active")
  })

  it("is rate limited after repeated attempts", async () => {
    as(U.bOwner, ORG_B)
    const results: boolean[] = []
    for (let i = 0; i < 8; i++) results.push((await activateLicenceAction({ token: token({ org: ORG_A }) })).ok)
    expect(results.every((ok) => !ok)).toBe(true)
    const last = await activateLicenceAction({ token: token({ org: ORG_B }) })
    expect(last.ok).toBe(false) // limit reached: even a valid key is refused until the window passes
  })
})

describe("entitlements and restricted access", () => {
  it("enforcement off changes nothing; on, an active licence grants only its edition's features", async () => {
    const rec = (await activateLicenceToken(db, {
      organisationId: ORG_A,
      userId: U.aOwner,
      token: token({ edition: "starter" }),
      publicKey: PUB,
    })) as { ok: true; licence: NonNullable<Awaited<ReturnType<typeof readLicence>>> }
    const off = accessFromRecord(rec.licence, false)
    expect(licensedModules(off).sort()).toEqual(["business-development", "hr-services", "recruitment"])
    expect(off.writable).toBe(true)
    const on = accessFromRecord(rec.licence, true)
    expect(licensedModules(on).sort()).toEqual(["hr-services", "recruitment"])
    expect(hasFeature(on, "business-development")).toBe(false)
    expect(hasFeature(on, "dashboard-customization")).toBe(false)
    expect(on.maxUsers).toBe(5)
  })

  it("no licence, or any non-active status, is read-only with everything still visible", async () => {
    for (const st of ["none", "pending", "suspended", "expired", "revoked", "deactivated"] as const) {
      const a = accessFromRecord(
        st === "none" ? null : ({ status: st, features: [], maxUsers: 1, edition: "starter", ref: "R" } as never),
        true,
      )
      expect(a.writable, st).toBe(false)
      expect(a.features, st).toBe("all")
    }
  })

  it("licence, module and permission are three separate checks, each able to deny alone", () => {
    expect(explainAccess({ licenceIncludes: false, moduleEnabled: true, permitted: true })).toEqual({ allowed: false, deniedBy: "licence" })
    expect(explainAccess({ licenceIncludes: true, moduleEnabled: false, permitted: true })).toEqual({ allowed: false, deniedBy: "module" })
    expect(explainAccess({ licenceIncludes: true, moduleEnabled: true, permitted: false })).toEqual({
      allowed: false,
      deniedBy: "permission",
    })
    expect(explainAccess({ licenceIncludes: true, moduleEnabled: true, permitted: true })).toEqual({ allowed: true, deniedBy: null })
  })

  it("counts seats from the organisation's own membership only: active + valid pending invitations, per organisation", async () => {
    const extra = ["l-a-banned", "l-a-preview"]
    await seed("l-a-banned", ORG_A, "viewer")
    await db.update(s.user).set({ banned: true }).where(eq(s.user.id, "l-a-banned"))
    await db
      .insert(s.user)
      .values({ id: "l-a-preview", name: "Preview", email: "preview-viewer@example.com", emailVerified: true, role: "viewer" })
    await db.insert(s.organisationMembers).values({ organisationId: ORG_A, userId: "l-a-preview", role: "viewer", isDefault: true })
    const invite = (email: string, over: Partial<typeof s.organisationInvitations.$inferInsert> = {}) => ({
      organisationId: ORG_A,
      email,
      tokenHash: `t-${email}`,
      invitedByUserId: U.aOwner,
      expiresAt: new Date(Date.now() + 86_400_000),
      ...over,
    })
    await db
      .insert(s.organisationInvitations)
      .values([
        invite("seat-pending@example.com"),
        invite("seat-expired@example.com", { expiresAt: new Date(Date.now() - 1000) }),
        invite("seat-accepted@example.com", { status: "accepted" }),
      ])
    try {
      // Org A: owner + manager active, one deactivated (no seat), role preview excluded, one valid pending invitation.
      expect(await countSeats(db, ORG_A)).toEqual({ active: 2, deactivated: 1, invited: 1, used: 3 })
      // Org B is counted on its own: none of Org A's people or invitations leak in.
      expect(await countSeats(db, ORG_B)).toEqual({ active: 1, deactivated: 0, invited: 0, used: 1 })
      // seatUsage (setup Team step) reports the same number; no enforced limit while enforcement is off.
      expect(await seatUsage(db, { id: U.aOwner, activeOrganisationId: ORG_A }, ORG_A)).toEqual({ used: 3, max: null })
    } finally {
      await db.delete(s.organisationInvitations).where(eq(s.organisationInvitations.organisationId, ORG_A))
      for (const id of extra) {
        await db.delete(s.organisationMembers).where(eq(s.organisationMembers.userId, id))
        await db.delete(s.user).where(eq(s.user.id, id))
      }
    }
  })

  describe("with enforcement on", () => {
    beforeAll(() => void (process.env.LICENCE_ENFORCEMENT = "on"))
    afterAll(() => void delete process.env.LICENCE_ENFORCEMENT)

    it("refuses write permissions when there is no active licence but keeps read permissions, and preserves data", async () => {
      await db.insert(s.bdCompanies).values({ organisationId: ORG_A, name: "Keep Me Ltd" })
      as(U.aOwner, ORG_A)
      await expect(requirePermission("bd:manage")).rejects.toBeInstanceOf(LicenceError)
      await expect(requirePermission("settings:manage")).resolves.toBeTruthy() // the licence page itself stays reachable
      await activateLicenceToken(db, { organisationId: ORG_A, userId: U.aOwner, token: token(), publicKey: PUB })
      await expect(requirePermission("bd:manage")).resolves.toBeTruthy()
      for (const to of ["suspended", "active", "deactivated"] as const) {
        await changeLicenceStatus(db, { actor: { kind: "platform", userId: U.platform }, organisationId: ORG_A, to })
        if (to !== "active") await expect(requirePermission("bd:manage")).rejects.toBeInstanceOf(LicenceError)
        await expect(requirePermission("reports:view")).resolves.toBeTruthy()
        expect((await db.select().from(s.bdCompanies).where(eq(s.bdCompanies.organisationId, ORG_A))).map((c) => c.name)).toEqual([
          "Keep Me Ltd",
        ])
      }
    })

    it("enforces the user limit across members and pending invitations, per organisation", async () => {
      await db.insert(s.organisationLicences).values({
        organisationId: ORG_B,
        licenceRef: "MEP-SEAT-TEST-0001",
        source: "platform",
        customerName: "B",
        edition: "starter",
        status: "active",
        maxUsers: 2,
        activatedAt: new Date(),
      })
      await seed("l-b-extra", ORG_B, "viewer")
      as(U.bOwner, ORG_B) // 2 members now
      await expect(assertSeatAvailable(db, { id: U.bOwner, activeOrganisationId: ORG_B }, ORG_B)).rejects.toBeInstanceOf(LicenceError)
      // A deactivated (banned) member cannot sign in and does not hold a seat.
      await db.update(s.user).set({ banned: true }).where(eq(s.user.id, "l-b-extra"))
      await expect(assertSeatAvailable(db, { id: U.bOwner, activeOrganisationId: ORG_B }, ORG_B)).resolves.toBeUndefined()
      await db.update(s.user).set({ banned: false }).where(eq(s.user.id, "l-b-extra"))
      // Organisation A has no licence: not writable, so growth is refused too, but for the licence reason rather than a count.
      as(U.aOwner, ORG_A)
      await expect(assertSeatAvailable(db, { id: U.aOwner, activeOrganisationId: ORG_A }, ORG_A)).rejects.toBeInstanceOf(LicenceError)
    })
  })
})
