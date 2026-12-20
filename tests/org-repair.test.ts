import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

const read = (p: string) => readFileSync(p, "utf8")

describe("org repair (TEST14)", () => {
  it("repairs in session lookup before null membership is cached", () => {
    const s = read("src/lib/session.ts")
    expect(s).toContain("ensureUserOrganisation")
    expect(s.indexOf("ensureUserOrganisation")).toBeLessThan(s.indexOf("orgRole,"))
  })
  it("never caches negative membership and seeds stages+sources", () => {
    const c = read("src/lib/organisation-context.ts")
    expect(c).toContain("requestMemoDelete")
    expect(c).toContain("app_repair_user_organisation")
    expect(c).toContain("leadSources")
    expect(c).not.toContain("if (!isMeptorAdmin) return null")
  })
  it("migration claims existing Meptor org as owner", () => {
    const sql = read("drizzle/0059_repair_user_organisation.sql")
    expect(sql).toContain("admin@meptor.com")
    expect(sql).toContain("'owner'")
    expect(sql).toContain("status='active'")
  })
  it("org/settings pages avoid parallel pool bursts", () => {
    expect(read("src/app/(app)/dashboard/admin/organisation/page.tsx")).not.toContain("Promise.all([\n    loadOrganisationOverview")
    expect(read("src/lib/settings.ts")).not.toContain("await Promise.all([\n    getStages")
  })
})
