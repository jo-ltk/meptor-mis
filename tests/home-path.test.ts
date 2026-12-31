import { beforeEach, describe, expect, it, vi } from "vitest"
import { moduleForPermission } from "@/lib/modules/registry"
import { pagesForRole } from "@/lib/nav"
import { can, ROLES, type Permission } from "@/lib/permissions"

const enabled = new Set<string>()
vi.mock("@/lib/modules/access", () => ({
  isModuleEnabledFor: async (_user: unknown, id: string) => enabled.has(id),
  isPartEnabledFor: async () => true,
}))
const { homePathFor } = await import("@/lib/session")

/** What each home page asks for; the page itself calls requirePage with it. */
const NEEDS: Record<string, Permission> = {
  "/dashboard": "reports:view",
}

describe("the page people are sent to when a page is not theirs", () => {
  beforeEach(() => enabled.clear())

  it("is always one they may open, so nobody is sent round in circles", async () => {
    for (const modules of [[], ["recruitment"],["recruitment", "business-development"], ["business-development"]]) {
      enabled.clear()
      for (const m of modules) enabled.add(m)
      for (const role of ROLES) {
        const home = await homePathFor({ id: "u", role } as never)
        if (home === null) continue
        // My day shows the calls of whatever the role may see: it needs one of the two.
        const allowed =
          home === "/dashboard/my-day"
            ? (can(role, "leads:view") && enabled.has("recruitment")) || (can(role, "bd:view") && enabled.has(moduleForPermission("bd:view")!))
            : can(role, NEEDS[home])
        expect(allowed, `${role} in ${modules} is sent to ${home}`).toBe(true)
      }
    }
  })

  it("gives an employee of a recruitment-only company no page, and everyone else a start page of their own", async () => {
    enabled.add("recruitment")
    const home = (role: string) => homePathFor({ id: "u", role } as never)
    expect(await home("employee")).toBeNull()
    expect(await home("recruiter")).toBe("/dashboard/my-day")
    enabled.add("business-development")
    expect(await home("employee")).toBe("/dashboard/my-day")
    expect(await home("manager")).toBe("/dashboard")
  })

  it("offers no My day when Recruitment and Business Development are both off", async () => {
    enabled.add("hr-services")
    for (const role of ROLES) {
      expect(await homePathFor({ id: "u", role } as never), role).not.toBe("/dashboard/my-day")
      const menu = pagesForRole(role, { enabled: ["hr-services"] }).flatMap((g) => g.items.map((i) => i.href))
      expect(menu, role).not.toContain("/dashboard/my-day")
    }
    for (const only of ["recruitment", "business-development"] as const)
      expect(pagesForRole("admin", { enabled: [only] })[0]!.items[0]!.href).toBe("/dashboard/my-day")
  })
})
