import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const { auth, ctx } = vi.hoisted(() => ({
  auth: { signedOut: false, user: { id: "brand-admin", name: "Admin", email: "brand-admin@example.com", role: "admin" } },
  ctx: { orgId: "00000000-0000-0000-0000-000000000001", open: 0 },
}))

vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: () => unknown) => fn }))
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }))
vi.mock("@/lib/audit", () => ({ audit: async () => {} }))
vi.mock("@/db/bootstrap", async (orig) => ({ ...(await orig<typeof import("@/db/bootstrap")>()), ensureDatabase: async () => {} }))
vi.mock("@/db/rls", () => ({
  requireCurrentOrgId: () => ctx.orgId,
  getCurrentOrgId: () => ctx.orgId,
  hasVerifiedContext: () => false,
  getUserDb: () => undefined,
}))
vi.mock("@/lib/organisation-context", () => ({
  withActiveOrganisationContext: async (_u: string, _o: unknown, fn: (tx: unknown) => Promise<unknown>) =>
    fn((await import("@/db")).getDb()),
  organisationSteps: async () => ({
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      const { getDb } = await import("@/db")
      ctx.open++
      try {
        return await fn(getDb())
      } finally {
        ctx.open--
      }
    },
  }),
}))
vi.mock("@/lib/session", async () => {
  const { can } = await import("@/lib/permissions")
  class PermissionError extends Error {}
  class SessionEndedError extends PermissionError {}
  return {
    PermissionError,
    SessionEndedError,
    getCurrentUser: async () => (auth.signedOut ? null : auth.user),
    withRequestUser: async (_u: unknown, fn: () => Promise<unknown>) => fn(),
    requirePermission: async (p: Parameters<typeof can>[1]) => {
      if (!can(auth.user.role, p)) throw new PermissionError("You do not have permission to do that.")
      return auth.user
    },
  }
})

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { saveBrandingAction } from "@/app/(app)/dashboard/admin/settings/branding/actions"
import { GET as getAsset } from "@/app/api/branding/asset/route"
import { DEFAULT_BRANDING_INPUT, type BrandingInput } from "@/lib/branding/model"
import { readBranding } from "@/lib/branding/service"
import { getStorage } from "@/lib/storage"
import { ensureTestOrganisation, ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

const OTHER_ORG = "00000000-0000-0000-0000-0000000000b2"
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
const SVG = new TextEncoder().encode("<svg><script>1</script></svg>")

let client: PGlite
let db: Db
let dir: string

const settings = (over: Partial<BrandingInput> = {}): BrandingInput => ({ ...DEFAULT_BRANDING_INPUT, ...over })
function form(input: unknown, files: Record<string, Uint8Array> = {}, flags: Record<string, string> = {}) {
  const f = new FormData()
  f.set("settings", JSON.stringify(input))
  for (const [k, v] of Object.entries(files)) f.set(k, new File([Buffer.from(v)], `${k}.png`, { type: "image/png" }))
  for (const [k, v] of Object.entries(flags)) f.set(k, v)
  return f
}

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "branding-"))
  process.env.STORAGE_LOCAL_DIR = dir
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, auth.user)
  await ensureTestOrganisation(db, [], { id: OTHER_ORG, name: "Other Org", slug: "other-org" })
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
  fs.rmSync(dir, { recursive: true, force: true })
})
beforeEach(() => {
  auth.signedOut = false
  auth.user = { id: "brand-admin", name: "Admin", email: "brand-admin@example.com", role: "admin" }
  ctx.orgId = TEST_ORG_ID
})

describe("branding persistence", () => {
  it("returns defaults before anything is saved", async () => {
    const b = await readBranding(db, TEST_ORG_ID)
    expect(b.colours.primary).toBe("#26565d")
    expect(b.assets.logoKey).toBeNull()
  })

  it("saves, normalises and reloads identity, colours, theme, sidebar and dashboard settings", async () => {
    const r = await saveBrandingAction(
      form(
        settings({
          identity: {
            companyName: "Acme Staffing",
            tagline: "People first",
            contactEmail: "hello@acme.example",
            website: "https://acme.example",
          },
          colours: { ...DEFAULT_BRANDING_INPUT.colours, primary: "7C3AED" },
          theme: { mode: "dark", brandColours: true },
          sidebar: { ...DEFAULT_BRANDING_INPUT.sidebar, density: "compact", showName: false },
          dashboard: { welcomeMessage: "Hello team", density: "compact", cardStyle: "elevated" },
        }),
      ),
    )
    expect(r.ok).toBe(true)
    const b = await readBranding(db, TEST_ORG_ID)
    expect(b.identity.companyName).toBe("Acme Staffing")
    expect(b.colours.primary).toBe("#7c3aed")
    expect(b.theme.mode).toBe("dark")
    expect(b.sidebar).toMatchObject({ density: "compact", showName: false })
    expect(b.dashboard).toMatchObject({ welcomeMessage: "Hello team", cardStyle: "elevated" })
  })

  it("rejects invalid input and leaves the saved settings untouched", async () => {
    const before = await readBranding(db, TEST_ORG_ID)
    const r = await saveBrandingAction(form(settings({ colours: { ...DEFAULT_BRANDING_INPUT.colours, primary: "purple" } })))
    expect(r.ok).toBe(false)
    expect(await readBranding(db, TEST_ORG_ID)).toEqual(before)
  })

  it("stores logos in private storage (key only in the database), replaces and removes them", async () => {
    const r1 = await saveBrandingAction(form(settings(), { logo: PNG }))
    expect(r1.ok).toBe(true)
    const b1 = await readBranding(db, TEST_ORG_ID)
    expect(b1.assets.logoKey).toMatch(new RegExp(`^branding/${TEST_ORG_ID}/[0-9a-f-]{36}\\.png$`))
    expect(b1.assets.version).toBeGreaterThan(0)
    expect(fs.existsSync(path.join(dir, b1.assets.logoKey!))).toBe(true)
    expect(JSON.stringify(await db.select().from(s.settings))).not.toContain("iVBOR") // no image bytes in PostgreSQL

    await saveBrandingAction(form(settings(), { logo: PNG }))
    const b2 = await readBranding(db, TEST_ORG_ID)
    expect(b2.assets.logoKey).not.toBe(b1.assets.logoKey)

    await saveBrandingAction(form(settings(), {}, { removeLogo: "1" }))
    expect((await readBranding(db, TEST_ORG_ID)).assets.logoKey).toBeNull()
  })

  it("uploads a logo while no transaction is open, and keeps the old branding when the upload fails", async () => {
    const before = await readBranding(db, TEST_ORG_ID)
    let open = -1
    const write = vi.spyOn(getStorage(), "write").mockImplementation(async () => {
      open = ctx.open
      throw new Error("storage is down")
    })
    const r = await saveBrandingAction(form(settings(), { logo: PNG }))
    write.mockRestore()
    expect(r.ok).toBe(false)
    expect(open).toBe(0)
    expect(await readBranding(db, TEST_ORG_ID)).toEqual(before)
  })

  it("rejects SVG and oversized logos without changing anything", async () => {
    const before = await readBranding(db, TEST_ORG_ID)
    const svg = await saveBrandingAction(form(settings(), { logo: SVG }))
    expect(svg).toMatchObject({ ok: false, error: expect.stringMatching(/PNG, JPEG or WebP/) })
    const big = new Uint8Array(600 * 1024)
    big.set(PNG)
    expect(await saveBrandingAction(form(settings(), { logo: big }))).toMatchObject({
      ok: false,
      error: expect.stringMatching(/too large/),
    })
    expect(await readBranding(db, TEST_ORG_ID)).toEqual(before)
  })

  it("reset to defaults persists the default look and clears images", async () => {
    await saveBrandingAction(form(settings(), { logo: PNG, favicon: PNG }))
    await saveBrandingAction(form(DEFAULT_BRANDING_INPUT, {}, { removeLogo: "1", removeFavicon: "1" }))
    const b = await readBranding(db, TEST_ORG_ID)
    expect(b.colours).toEqual(DEFAULT_BRANDING_INPUT.colours)
    expect(b.assets.logoKey).toBeNull()
    expect(b.assets.faviconKey).toBeNull()
  })
})

describe("branding permissions", () => {
  it.each(["manager", "employee", "viewer"])("forbids the %s role from saving branding", async (role) => {
    auth.user = { ...auth.user, role }
    const before = await readBranding(db, TEST_ORG_ID)
    const r = await saveBrandingAction(form(settings({ identity: { ...DEFAULT_BRANDING_INPUT.identity, companyName: "Hijacked" } })))
    expect(r.ok).toBe(false)
    expect(await readBranding(db, TEST_ORG_ID)).toEqual(before)
  })
  it("rejects a signed-out request", async () => {
    auth.signedOut = true
    expect((await saveBrandingAction(form(settings()))).ok).toBe(false)
  })
})

describe("organisation isolation", () => {
  it("keeps each organisation's branding separate", async () => {
    await saveBrandingAction(form(settings({ identity: { ...DEFAULT_BRANDING_INPUT.identity, companyName: "Org A Name" } })))
    ctx.orgId = OTHER_ORG
    await saveBrandingAction(form(settings({ identity: { ...DEFAULT_BRANDING_INPUT.identity, companyName: "Org B Name" } }), { logo: PNG }))
    const a = await readBranding(db, TEST_ORG_ID)
    const b = await readBranding(db, OTHER_ORG)
    expect(a.identity.companyName).toBe("Org A Name")
    expect(b.identity.companyName).toBe("Org B Name")
    expect(a.assets.logoKey).toBeNull()
    expect(b.assets.logoKey).toContain(`branding/${OTHER_ORG}/`)
  })

  it("serves an image only from the caller's own organisation folder", async () => {
    ctx.orgId = OTHER_ORG
    const mine = await getAsset(new Request("http://x/api/branding/asset?kind=logo"))
    expect(mine.status).toBe(200)
    expect(mine.headers.get("content-type")).toBe("image/png")
    expect(mine.headers.get("x-content-type-options")).toBe("nosniff")
    expect(new Uint8Array(await mine.arrayBuffer())).toEqual(PNG)

    // Org A has no logo: it must not be handed Org B's.
    ctx.orgId = TEST_ORG_ID
    expect((await getAsset(new Request("http://x/api/branding/asset?kind=logo"))).status).toBe(404)
  })

  it("lets the browser keep an image only for this organisation's current version", async () => {
    ctx.orgId = OTHER_ORG
    const { assets } = await readBranding(db, OTHER_ORG)
    const cache = async (query: string) =>
      (await getAsset(new Request(`http://x/api/branding/asset?kind=logo${query}`))).headers.get("cache-control")
    expect(await cache(`&v=${assets.version}&o=${OTHER_ORG}`)).toBe("private, max-age=31536000, immutable")
    expect(await cache(`&v=${assets.version + 1}&o=${OTHER_ORG}`)).toBe("no-store")
    expect(await cache(`&v=${assets.version}&o=${TEST_ORG_ID}`)).toBe("no-store")
    expect(await cache("")).toBe("no-store")
  })

  it("refuses a stored key that points into another organisation's folder", async () => {
    const [row] = await db.select().from(s.settings)
    expect(row).toBeTruthy()
    const b = await readBranding(db, OTHER_ORG)
    const foreign = { ...b, assets: { ...b.assets } }
    ctx.orgId = TEST_ORG_ID
    await db
      .insert(s.settings)
      .values({ organisationId: TEST_ORG_ID, key: "branding", value: foreign as never })
      .onConflictDoUpdate({ target: [s.settings.organisationId, s.settings.key], set: { value: foreign as never } })
    expect((await getAsset(new Request("http://x/api/branding/asset?kind=logo"))).status).toBe(404)
  })

  it("requires sign-in and a known image kind", async () => {
    auth.signedOut = true
    expect((await getAsset(new Request("http://x/api/branding/asset?kind=logo"))).status).toBe(401)
    auth.signedOut = false
    expect((await getAsset(new Request("http://x/api/branding/asset?kind=../../etc/passwd"))).status).toBe(400)
  })
})
