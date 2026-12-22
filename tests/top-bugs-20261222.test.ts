/** Regressions for the "Top Bugs" list of 2026-12-22. The browser side of each bug is in e2e/top-bugs.spec.ts. */
import { readFileSync } from "node:fs"
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { eq } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const { user } = vi.hoisted(() => ({ user: { id: "tb-admin", name: "Admin", email: "tb-admin@example.com", role: "admin" } }))
vi.mock("@/lib/session", () => {
  class PermissionError extends Error {}
  class SessionEndedError extends PermissionError {}
  return {
    PermissionError,
    SessionEndedError,
    getCurrentUser: async () => user,
    getRequestUser: () => undefined,
    withRequestUser: async (_u: unknown, fn: () => Promise<unknown>) => fn(),
    requirePermission: async () => user,
  }
})
vi.mock("server-only", () => ({}))

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { companyNameKey, DuplicateCompanyError } from "@/lib/business-development/rules"
import { createCompany, findCompanyDuplicates } from "@/lib/business-development/service"
import { ensureTestUserWithOrg } from "./helpers/tenant-fixture"

const read = (p: string) => readFileSync(p, "utf8")

describe("bug 8: the same company cannot be saved twice unnoticed", () => {
  let client: PGlite
  let db: Db
  const add = (name: string, confirmDuplicate?: boolean, more = {}) => createCompany({ name, confirmDuplicate, ...more })
  const named = (name: string) => db.select().from(s.bdCompanies).where(eq(s.bdCompanies.name, name))

  beforeAll(async () => {
    client = new PGlite()
    db = drizzle(client, { schema: s }) as unknown as Db
    await runMigrations(db)
    await ensureDefaults(db)
    setDbForTests(db)
    await ensureTestUserWithOrg(db, { id: user.id, name: user.name, email: user.email, role: "admin" })
  })
  afterAll(async () => {
    setDbForTests(undefined)
    await client.close()
  })

  it.each([
    ["HARK  TRADERS ", "hark traders"],
    ["Hark Traders Pvt. Ltd.", "hark traders"],
    ["Hark-Traders (Private) Limited", "hark traders"],
    ["Company", "company"],
    ["മെപ്റ്റർ സൊല്യൂഷൻസ്", "മെപ്റ്റർ സൊല്യൂഷൻസ്"],
    [null, ""],
  ])("name key of %j", (name, key) => expect(companyNameKey(name)).toBe(key))

  it("refuses spelling variants, and saves once the user confirms", async () => {
    await add("Hark Traders", false)
    for (const name of ["Hark Traders", "HARK  TRADERS ", "Hark Traders Pvt. Ltd.", "hark-traders"])
      await expect(add(name, false), name).rejects.toBeInstanceOf(DuplicateCompanyError)
    await expect(add("Hark Trading", false)).resolves.toMatchObject({ possibleDuplicate: null })
    const { possibleDuplicate } = await add("Hark Traders Ltd", true)
    expect(possibleDuplicate).toBeTruthy()
  })

  it("the SQL rule finds a stored variant just like the TypeScript rule", async () => {
    for (const [stored, typed] of [
      ["Vela & Sons (Private) Limited", "vela sons"],
      ["O'Neil  Foods, Inc.", "oneil foods"],
      ["മെപ്റ്റർ സൊല്യൂഷൻസ്", "മെപ്റ്റർ സൊല്യൂഷൻസ്"],
    ]) {
      await add(stored, false)
      expect((await findCompanyDuplicates({ name: typed })).map((d) => d.name)).toEqual([stored])
    }
  })

  it("matches phone and email under another name", async () => {
    await add("Phone Co One", false, { phone: "+91 98765 43210", email: "Office@one.example" })
    await expect(add("Another Name", false, { phone: "+919876543210" })).rejects.toBeInstanceOf(DuplicateCompanyError)
    await expect(add("Third Name", false, { email: "office@ONE.example" })).rejects.toBeInstanceOf(DuplicateCompanyError)
  })

  it("two saves at the same moment create one company", async () => {
    const results = await Promise.allSettled([add("Race Co", false), add("Race Co", false)])
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"])
    expect(await named("Race Co")).toHaveLength(1)
  })
})

describe("form fixes stay in place", () => {
  it("bug 2: another invoice or company starts a new payment form with its own key", () => {
    expect(read("src/app/(app)/dashboard/payments/new/page.tsx")).toContain("key={`${companyId}:${preselect}`}")
  })
  it("bug 4: archived matches are never added to the active rows", () => {
    const mod = read("src/app/(app)/dashboard/lead-module.tsx")
    expect(mod).toContain('aria-label="Archived matches"')
    expect(mod).not.toContain("rows.push({")
  })
  it("bug 5: a refused image does not block saving the rest of the branding", () => {
    expect(read("src/app/(app)/dashboard/admin/settings/branding/branding-editor.tsx")).toContain("disabled={!dirty || pending}>")
  })
  it("bug 7: pages that show how fresh the data is also refresh when returned to", () => {
    expect(read("src/components/data-freshness.tsx")).toContain("<RefreshOnReturn />")
  })
})
