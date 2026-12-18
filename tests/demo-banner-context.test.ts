/**
 * The demo banner reads the organisation's data mode inside the verified user + organisation context. Outside it the
 * settings lookup fell back to the legacy organisation (and, under RLS, saw no rows), so a demo organisation's banner
 * never appeared. Real migrations on in-memory PGlite with the real organisation context.
 */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: () => unknown) => fn }))

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { resolveActiveOrganisationForRender, withActiveOrganisationContextForRender } from "@/lib/organisation-context"
import { getDataMode } from "@/lib/settings"
import { ensureTestOrganisation, ensureTestUserWithOrg } from "./helpers/tenant-fixture"

const DEMO_ORG = "00000000-0000-0000-0000-0000000000d1"
const LIVE_ORG = "00000000-0000-0000-0000-0000000000e1"
let client: PGlite
let db: Db

/** What DemoBanner now does: no membership → no banner; otherwise the data mode read in that organisation's context. */
async function bannerMode(userId: string, sessionOrg: string | null) {
  if (!(await resolveActiveOrganisationForRender(userId, sessionOrg))) return null
  return withActiveOrganisationContextForRender(userId, sessionOrg, (tx) => getDataMode(tx))
}

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await db.insert(s.organisations).values([
    { id: DEMO_ORG, name: "Demo Org", slug: "demo-org", status: "active" },
    { id: LIVE_ORG, name: "Live Org", slug: "live-org", status: "active" },
  ])
  await ensureTestUserWithOrg(db, { id: "demo-user", role: "admin" }, DEMO_ORG)
  await ensureTestUserWithOrg(db, { id: "live-user", role: "admin" }, LIVE_ORG)
  // A person in both organisations, default = live.
  await ensureTestUserWithOrg(db, { id: "both-user", role: "viewer" }, LIVE_ORG)
  await ensureTestOrganisation(db, [{ userId: "both-user", role: "viewer", isDefault: false }], { id: DEMO_ORG })
  await db.insert(s.settings).values({ organisationId: DEMO_ORG, key: "dataMode", value: "demo" }).onConflictDoNothing()
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

describe("demo banner data mode", () => {
  it("shows for a demo organisation and not for a normal one", async () => {
    expect(await bannerMode("demo-user", DEMO_ORG)).toBe("demo")
    expect(await bannerMode("live-user", LIVE_ORG)).toBe("live")
  })

  it("follows the organisation switch for a member of both", async () => {
    expect(await bannerMode("both-user", LIVE_ORG)).toBe("live")
    expect(await bannerMode("both-user", DEMO_ORG)).toBe("demo")
  })

  it("a user who is not a member of the demo organisation never sees its mode", async () => {
    // A stale or forged session organisation falls back to the user's own membership, never the foreign organisation's.
    expect(await bannerMode("live-user", DEMO_ORG)).toBe("live")
    expect(await bannerMode("nobody", DEMO_ORG)).toBeNull()
  })

  it("documents the old bug: outside an organisation context the demo setting is not found", async () => {
    expect(await getDataMode()).toBe("live")
  })
})
