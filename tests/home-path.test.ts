import { beforeEach, describe, expect, it, vi } from "vitest"
import { moduleForPermission } from "@/lib/modules/registry"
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
  "/dashboard/business-development": "bd:view",
  "/dashboard/candidates": "leads:view",
}

describe("the page people are sent to when a page is not theirs", () => {
  beforeEach(() => enabled.clear())

  it("is always one they may open, so nobody is sent round in circles", async () => {
    for (const modules of [["recruitment"], ["recruitment", "business-development"], ["business-development"]]) {
      enabled.clear()
      for (const m of modules) enabled.add(m)
      for (const role of ROLES) {
        const home = await homePathFor({ id: "u", role } as never)
        if (home === null) continue
        expect(can(role, NEEDS[home]), `${role} in ${modules} is sent to ${home}`).toBe(true)
        if (home === "/dashboard/business-development") expect(enabled.has(moduleForPermission("bd:view")!)).toBe(true)
      }
    }
  })

  it("never sends an employee of a recruitment-only company to Business Development", async () => {
    enabled.add("recruitment")
    expect(await homePathFor({ id: "u", role: "employee" } as never)).not.toBe("/dashboard/business-development")
  })
})
