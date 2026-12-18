import { describe, expect, it } from "vitest"
import {
  availableWidgets,
  dashboardConfigSchema,
  DEFAULT_DASHBOARD,
  inaccessibleWidgets,
  LAYOUTS,
  LAYOUT_IDS,
  normaliseDashboard,
  resolveDashboard,
  validateRegistry,
  WIDGET_IDS,
  WIDGETS,
  type DashboardConfig,
  type WidgetDefinition,
} from "@/lib/dashboard/registry"

const ALL = ["recruitment", "hr-services", "business-development"] as const
const cfg = (over: Partial<DashboardConfig> = {}): DashboardConfig => ({ ...DEFAULT_DASHBOARD, ...over })
const def = (over: Partial<WidgetDefinition>): WidgetDefinition => ({
  id: "x",
  name: "X",
  description: "",
  category: "Overview",
  module: null,
  permission: "reports:view",
  defaultVisible: true,
  size: "full",
  canHide: true,
  ...over,
})

describe("widget registry", () => {
  it("registers every widget once, with valid definitions", () => {
    expect(() => validateRegistry(WIDGETS)).not.toThrow()
    expect(new Set(WIDGET_IDS).size).toBe(WIDGET_IDS.length)
  })

  it("rejects duplicate ids, malformed ids and unknown modules", () => {
    expect(() => validateRegistry([def({ id: "a" }), def({ id: "a" })])).toThrow(/Duplicate/)
    expect(() => validateRegistry([def({ id: "Bad Id" })])).toThrow(/Invalid widget id/)
    expect(() => validateRegistry([def({ id: "m", module: "payroll" as never })])).toThrow(/unknown module/)
  })

  it("requires the module AND the permission", () => {
    const defs = [
      def({ id: "rec", module: "recruitment" }),
      def({ id: "bd", module: "business-development", permission: "bd:view" }),
      def({ id: "shared" }),
      def({ id: "admin-only", permission: "audit:view" }),
    ]
    const ids = (role: string, enabled: readonly (typeof ALL)[number][]) => availableWidgets(role, enabled, defs).map((w) => w.id)
    expect(ids("admin", ALL)).toEqual(["rec", "bd", "shared", "admin-only"])
    expect(ids("admin", ["business-development"])).toEqual(["bd", "shared", "admin-only"]) // recruitment off: its widget disappears for everyone
    expect(ids("admin", [])).toEqual(["shared", "admin-only"])
    expect(ids("manager", ALL)).toEqual(["rec", "bd", "shared"]) // module on, but no audit permission
    expect(ids("employee", ALL)).toEqual(["bd"]) // enabled module does not grant what the role lacks
  })

  it("an employee (no reports:view) sees none of today's dashboard widgets", () => {
    expect(availableWidgets("employee", ALL)).toEqual([])
    expect(availableWidgets("viewer", ALL).map((w) => w.id)).toEqual([...WIDGET_IDS])
  })
})

describe("saved configuration validation", () => {
  it("accepts a valid configuration", () => {
    expect(
      dashboardConfigSchema.safeParse(cfg({ layout: "analytics", order: ["analysis", "glance"], hidden: ["glance"], density: "compact" }))
        .success,
    ).toBe(true)
  })

  it("rejects unknown widgets, layouts and densities, duplicates and extra keys", () => {
    for (const bad of [
      cfg({ order: ["nope" as never] }),
      cfg({ hidden: ["nope" as never] }),
      cfg({ layout: "wild" as never }),
      cfg({ density: "huge" as never }),
      cfg({ order: ["glance", "glance"] }),
      cfg({ hidden: ["analysis", "analysis"] }),
      { ...cfg(), organisationId: "other" },
    ])
      expect(dashboardConfigSchema.safeParse(bad).success).toBe(false)
  })

  it("falls back to the default for a stored value that is invalid", () => {
    expect(normaliseDashboard({ layout: "removed-layout" })).toEqual(DEFAULT_DASHBOARD)
    expect(normaliseDashboard(null)).toEqual(DEFAULT_DASHBOARD)
  })

  it("flags widgets the user cannot access", () => {
    expect(inaccessibleWidgets(cfg({ order: ["glance"] }), "employee", ALL)).toEqual(["glance"])
    expect(inaccessibleWidgets(cfg({ order: ["glance"] }), "viewer", ALL)).toEqual([])
  })
})

describe("resolving what to show", () => {
  const show = (input: Partial<Parameters<typeof resolveDashboard>[0]> = {}) =>
    resolveDashboard({ role: "admin", enabled: ALL, organisation: null, user: null, ...input })

  it("the built-in default shows every widget in the standard order (existing users keep today's dashboard)", () => {
    const r = show()
    expect(r.visible).toEqual(["glance", "enquiries", "outcomes", "analysis", "latest-imports"])
    expect(r.source).toBe("default")
    expect(r.density).toBeNull()
  })

  it("hides, shows and reorders", () => {
    expect(show({ user: cfg({ hidden: ["analysis"] }) }).visible).not.toContain("analysis")
    expect(show({ user: cfg({ hidden: [] }) }).visible).toContain("analysis")
    expect(show({ user: cfg({ order: ["latest-imports", "analysis"] }) }).visible).toEqual([
      "latest-imports",
      "analysis",
      "glance",
      "enquiries",
      "outcomes",
    ])
  })

  it("layouts are arrangements of the same widgets", () => {
    for (const l of LAYOUT_IDS) {
      const r = show({ user: cfg({ layout: l }) })
      expect([...r.items.map((i) => i.id)].sort()).toEqual([...WIDGET_IDS].sort())
      expect(r.visible).toEqual(LAYOUTS[l].order.filter((id) => !LAYOUTS[l].hidden.includes(id)))
    }
    expect(show({ user: cfg({ layout: "compact" }) }).density).toBe("compact")
    expect(show({ user: cfg({ layout: "analytics" }) }).visible[0]).toBe("analysis")
    expect(show({ user: cfg({ layout: "operations" }) }).visible[0]).toBe("latest-imports")
  })

  it("the user's choice wins over the organisation default, which wins over the built-in one; neither overwrites the other", () => {
    const org = cfg({ layout: "analytics" })
    expect(show({ organisation: org }).source).toBe("organisation")
    expect(show({ organisation: org }).visible[0]).toBe("analysis")
    expect(show({ organisation: org, user: cfg({ layout: "operations" }) }).source).toBe("user")
    expect(show({ organisation: org, user: cfg({ layout: "operations" }) }).visible[0]).toBe("latest-imports")
    expect(show({ organisation: org, user: null }).visible[0]).toBe("analysis") // dropping personal prefs returns to the org default
  })

  it("never shows a widget the user may not see, whatever was saved", () => {
    expect(show({ role: "employee", user: cfg({ order: ["glance"], hidden: [] }) }).visible).toEqual([])
    expect(show({ role: "employee", organisation: cfg({ layout: "analytics" }) }).items).toEqual([])
  })
})
