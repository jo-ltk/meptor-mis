import { describe, expect, it } from "vitest"
import {
  DEFAULT_MODULES,
  defaultModules,
  disabledPartIds,
  enabledPartIds,
  enabledModuleIds,
  modulesInputSchema,
  normaliseModules,
  sameModules,
} from "@/lib/modules/config"
import {
  PART_IDS,
  PARTS,
  partForHref,
  partForLeadType,
  partForPath,
  partsOfModule,
  dependentsOf,
  moduleForLeadType,
  moduleForPath,
  moduleForPermission,
  moduleProblems,
  MODULE_IDS,
  MODULES,
  type ModuleDefinition,
  type ModuleDefinitions,
} from "@/lib/modules/registry"
import {
  actionsForRole,
  moduleAvailable,
  navFor,
  NAV,
  NAV_ACTIONS,
  navTitlesForModule,
  SEARCH_TARGETS,
  searchTargetsForRole,
} from "@/lib/nav"
import { PERMISSIONS, ROLES, can } from "@/lib/permissions"

const ALL = [...MODULE_IDS]
const without = (...off: string[]) => ALL.filter((m) => !off.includes(m))

describe("module registry", () => {
  it("defines the three initial modules with stable ids, defaults on and no invented dependencies", () => {
    expect([...MODULE_IDS]).toEqual(["recruitment", "hr-services", "business-development"])
    for (const id of MODULE_IDS) {
      const d = MODULES[id]
      expect(d.id).toBe(id)
      expect(d.name.length).toBeGreaterThan(0)
      expect(d.description.length).toBeGreaterThan(0)
      expect(d.defaultEnabled).toBe(true)
      expect(d.canDisable).toBe(true)
      expect(d.dependsOn).toEqual([])
    }
  })

  it("owns no path, permission or lead type twice", () => {
    const routes = MODULE_IDS.flatMap((id) => MODULES[id].routes)
    expect(new Set(routes).size).toBe(routes.length)
    const perms = MODULE_IDS.flatMap((id) => MODULES[id].permissions)
    expect(new Set(perms).size).toBe(perms.length)
    const types = MODULE_IDS.flatMap((id) => MODULES[id].leadTypes)
    expect(new Set(types).size).toBe(types.length)
    for (const p of perms) expect(PERMISSIONS).toContain(p)
  })

  it("maps paths (ignoring query and hash and matching whole segments only), permissions and lead types to their module", () => {
    expect(moduleForPath("/dashboard/candidates")).toBe("recruitment")
    expect(moduleForPath("/dashboard/leads/new?type=employer")).toBeNull()
    expect(moduleForPath("/dashboard/candidates/new")).toBe("recruitment")
    expect(moduleForPath("/dashboard/hr-services")).toBe("hr-services")
    expect(moduleForPath("/dashboard/companies#add-company")).toBe("business-development")
    expect(moduleForPath("/dashboard/invoices/abc?x=1")).toBe("business-development")
    expect(moduleForPath("/api/business-development/companies")).toBe("business-development")
    expect(moduleForPath("/dashboard/candidatesx")).toBeNull()
    for (const shared of [
      "/dashboard",
      "/dashboard/weekly",
      "/dashboard/monthly",
      "/dashboard/imports",
      "/dashboard/income",
      "/dashboard/meta-ads",
      "/dashboard/reports",
      "/dashboard/admin/settings/modules",
    ])
      expect(moduleForPath(shared), shared).toBeNull()
    expect(moduleForPermission("bd:view")).toBe("business-development")
    expect(moduleForPermission("bd:finance")).toBe("business-development")
    expect(moduleForPermission("reports:view")).toBeNull()
    expect(moduleForPermission("imports:manage")).toBeNull()
    expect(moduleForLeadType("candidate")).toBe("recruitment")
    expect(moduleForLeadType("employer")).toBe("recruitment")
    expect(moduleForLeadType("hr_service")).toBe("hr-services")
    expect(moduleForLeadType("other")).toBeNull()
  })

  it("covers every Business Development permission", () => {
    for (const p of PERMISSIONS.filter((x) => x.startsWith("bd:"))) expect(moduleForPermission(p), p).toBe("business-development")
  })
})

describe("module configuration", () => {
  it("defaults every module on, so an organisation with nothing stored keeps what it had", () => {
    expect(DEFAULT_MODULES.enabled).toEqual({ recruitment: true, "hr-services": true, "business-development": true })
    expect(normaliseModules(undefined)).toEqual(DEFAULT_MODULES)
    expect(normaliseModules(null)).toEqual(DEFAULT_MODULES)
    expect(normaliseModules("garbage")).toEqual(DEFAULT_MODULES)
    expect(enabledModuleIds(DEFAULT_MODULES)).toEqual(ALL)
  })

  it("reads a stored value tolerantly: unknown ids dropped, bad values default, new modules default on", () => {
    const n = normaliseModules({ enabled: { "business-development": false, recruitment: "no", legacy: true } })
    expect(n.enabled).toEqual({ recruitment: true, "hr-services": true, "business-development": false })
    expect(n.enabled).not.toHaveProperty("legacy")
  })

  it("validates a submission strictly", () => {
    const schema = modulesInputSchema()
    const ok = { enabled: { recruitment: true, "hr-services": false, "business-development": true } }
    expect(schema.parse(ok)).toEqual({ ...ok, parts: defaultModules().parts })
    expect(schema.safeParse({ enabled: { recruitment: true, "hr-services": true } }).success).toBe(false)
    expect(schema.safeParse({ enabled: { ...ok.enabled, payroll: true } }).success).toBe(false)
    expect(schema.safeParse({ enabled: { ...ok.enabled, recruitment: "yes" } }).success).toBe(false)
    expect(schema.safeParse({ ...ok, organisationId: "00000000-0000-0000-0000-000000000002" }).success).toBe(false)
    expect(schema.safeParse(null).success).toBe(false)
    expect(sameModules({ ...ok, parts: DEFAULT_MODULES.parts }, DEFAULT_MODULES)).toBe(false)
    expect(sameModules(DEFAULT_MODULES, defaultModules())).toBe(true)
  })

  describe("dependencies and always-on modules (synthetic registry)", () => {
    const base = (over: Partial<ModuleDefinition> & Pick<ModuleDefinition, "id">): ModuleDefinition =>
      ({
        name: over.id.toUpperCase(),
        description: "d",
        provides: [],
        staysAvailable: "",
        icon: "users",
        routes: [],
        permissions: [],
        leadTypes: [],
        dependsOn: [],
        defaultEnabled: true,
        canDisable: true,
        ...over,
      }) as ModuleDefinition
    const defs = {
      core: base({ id: "core" as never, canDisable: false }),
      base: base({ id: "base" as never }),
      addon: base({ id: "addon" as never, dependsOn: ["base" as never] }),
    } satisfies ModuleDefinitions

    it("reports a dependant left on without its dependency, and an always-on module switched off", () => {
      expect(moduleProblems({ core: true, base: false, addon: true }, defs)).toEqual([expect.stringMatching(/ADDON needs BASE/)])
      expect(moduleProblems({ core: true, base: false, addon: false }, defs)).toEqual([])
      expect(moduleProblems({ core: false, base: true, addon: true }, defs)).toEqual([expect.stringMatching(/CORE is always on/)])
      expect(dependentsOf("base", defs).map((d) => d.id)).toEqual(["addon"])
    })

    it("rejects such submissions and repairs stored ones", () => {
      const schema = modulesInputSchema(defs)
      expect(schema.safeParse({ enabled: { core: true, base: false, addon: true } }).success).toBe(false)
      expect(schema.safeParse({ enabled: { core: false, base: true, addon: true } }).success).toBe(false)
      expect(schema.safeParse({ enabled: { core: true, base: false, addon: false } }).success).toBe(true)
      expect(normaliseModules({ enabled: { core: false, base: false, addon: true } }, defs).enabled).toEqual({
        core: true,
        base: false,
        addon: false,
      })
    })
  })
})

describe("navigation follows module availability, and permissions stay separate", () => {
  const hrefs = (groups: ReturnType<typeof navFor>) => groups.flatMap((g) => g.items.map((i) => i.href))

  it("is unchanged when no organisation filter is given", () => {
    expect(navFor("full")).toBe(NAV)
    expect(moduleAvailable("/dashboard/invoices", undefined)).toBe(true)
  })

  it("shows every module's entries when all are enabled", () => {
    const all = hrefs(navFor("full", ALL))
    expect(all).toEqual(hrefs(NAV))
  })

  it("removes a disabled module's entries, and empties its group", () => {
    const off = navFor("full", without("business-development"))
    for (const h of hrefs(off)) expect(moduleForPath(h), h).not.toBe("business-development")
    expect(off.some((g) => g.label === "Business Development")).toBe(false)
    expect(hrefs(off)).toContain("/dashboard/candidates")

    const noHr = hrefs(navFor("full", without("hr-services")))
    expect(noHr).not.toContain("/dashboard/hr-services")
    expect(noHr).toContain("/dashboard/employers")

    const noRec = hrefs(navFor("full", without("recruitment")))
    expect(noRec).not.toContain("/dashboard/candidates")
    expect(noRec).not.toContain("/dashboard/employers")
    expect(noRec).toContain("/dashboard/hr-services")
  })

  it("keeps shared and administration entries whatever is disabled, and the order of what remains", () => {
    const none = hrefs(navFor("full", []))
    for (const h of [
      "/dashboard",
      "/dashboard/weekly",
      "/dashboard/monthly",
      "/dashboard/income",
      "/dashboard/imports",
      "/dashboard/reports",
      "/dashboard/meta-ads",
      "/dashboard/admin/settings",
      "/dashboard/admin/settings/modules",
    ])
      expect(none, h).toContain(h)
    const order = hrefs(NAV).filter((h) => none.includes(h))
    expect(none).toEqual(order)
  })

  it("filters the recruitment-client profile the same way", () => {
    expect(hrefs(navFor("recruitment", without("hr-services")))).not.toContain("/dashboard/hr-services")
    expect(hrefs(navFor("recruitment", ALL))).toContain("/dashboard/hr-services")
  })

  it("filters '+ New' shortcuts and search targets by module, and each shortcut by role as before", () => {
    for (const a of actionsForRole("admin", "full", without("business-development"))) expect(a.module).not.toBe("business-development")
    expect(actionsForRole("admin", "full", without("hr-services")).some((a) => a.title === "HR service enquiry")).toBe(false)
    expect(actionsForRole("admin", "full", ALL)).toHaveLength(NAV_ACTIONS.length)
    // Income belongs to every company, whatever is switched on.
    expect(actionsForRole("admin", "full", []).map((a) => a.title)).toEqual(["Income record"])
    expect(searchTargetsForRole("admin", "full", without("recruitment")).map((t) => t.id)).toEqual([
      "hr-services",
      "companies",
      "enquiries",
    ])
    expect(searchTargetsForRole("admin", "full", ALL)).toHaveLength(SEARCH_TARGETS.length)
  })

  it("never offers a role more than it may use: enabling a module grants nothing", () => {
    for (const role of ROLES) {
      for (const a of actionsForRole(role, "full", ALL)) expect(can(role, a.permission), `${role} ${a.href}`).toBe(true)
      for (const t of searchTargetsForRole(role, "full", ALL)) expect(can(role, t.permission), `${role} ${t.path}`).toBe(true)
    }
    expect(actionsForRole("viewer", "full", ALL)).toEqual([])
    expect(actionsForRole("employee", "full", ALL)).toEqual([])
  })

  it("lists the menu entries of each module for the settings page", () => {
    expect(navTitlesForModule("recruitment")).toEqual(["Candidates", "Employers", "Vacancies"])
    expect(navTitlesForModule("hr-services")).toEqual(["Other HR services"])
    // Follow-ups is not here: it stays for the calls to candidates and employers when Business Development is off.
    expect(navTitlesForModule("business-development")).toEqual([
      "BD dashboard",
      "Companies",
      "Enquiries",
      "Quotations",
      "Work orders",
      "Invoices",
      "Payments",
    ])
  })
})

describe("parts (sub-options inside a module)", () => {
  it("every part belongs to a real module, owns unique routes, and every route sits under its module's pages or API", () => {
    const seen = new Set<string>()
    for (const id of PART_IDS) {
      const p = PARTS[id]
      expect(Object.keys(MODULES)).toContain(p.module)
      for (const r of p.routes) {
        expect(seen.has(r)).toBe(false)
        seen.add(r)
        // a part never changes who owns the page: the module still owns it, so licence and module switches are unchanged.
        // Follow-ups is shared: it lists the calls of Recruitment too, so no module owns it.
        expect(moduleForPath(r)).toBe(id === "bd-follow-ups" ? null : p.module)
      }
    }
    expect(partsOfModule("hr-services")).toEqual([])
    expect(partsOfModule("recruitment").map((p) => p.id)).toEqual(["candidates", "employers"])
  })

  it("finds the part behind a page, a lead type and a menu link", () => {
    expect(partForPath("/dashboard/companies/12?tab=x")).toBe("bd-companies")
    expect(partForPath("/dashboard/payments/new")).toBe("bd-invoices")
    expect(partForPath("/dashboard/companiesx")).toBeNull()
    expect(partForPath("/dashboard/weekly")).toBeNull()
    expect(partForLeadType("candidate")).toBe("candidates")
    expect(partForLeadType("hr_service")).toBeNull()
    expect(partForHref("/dashboard/leads/new?type=employer")).toBe("employers")
    expect(partForHref("/dashboard/leads/new?type=hr_service")).toBeNull()
  })

  it("defaults to every part on and keeps older stored settings working", () => {
    expect(disabledPartIds(DEFAULT_MODULES)).toEqual([])
    const old = normaliseModules({ enabled: { recruitment: true } })
    expect(Object.values(old.parts).every(Boolean)).toBe(true)
    const some = normaliseModules({ parts: { employers: false, candidates: "no", unknown: false } })
    expect(some.parts.employers).toBe(false)
    expect(some.parts.candidates).toBe(true)
    expect(some.parts).not.toHaveProperty("unknown")
    expect(disabledPartIds(some)).toEqual(["employers"])
  })

  it("a part of a switched-off module is not offered", () => {
    const c = normaliseModules({ enabled: { "business-development": false } })
    expect(enabledPartIds(c)).toEqual(["candidates", "employers"])
  })

  it("rejects an unknown part or a non-boolean in a submission", () => {
    const schema = modulesInputSchema()
    const base = defaultModules()
    expect(schema.safeParse({ enabled: base.enabled, parts: { ...base.parts, payroll: true } }).success).toBe(false)
    expect(schema.safeParse({ enabled: base.enabled, parts: { ...base.parts, employers: "no" } }).success).toBe(false)
    expect(schema.parse({ enabled: base.enabled }).parts).toEqual(base.parts)
  })

  it("hides only the switched-off part from the menu, shortcuts and search", () => {
    const enabled = enabledModuleIds(DEFAULT_MODULES)
    const titles = (off: string[]) => navFor("full", enabled, off as never).flatMap((g) => g.items.map((i) => i.href))
    const all = titles([])
    const noEmployers = titles(["employers"])
    expect(all).toContain("/dashboard/employers")
    expect(noEmployers).not.toContain("/dashboard/employers")
    expect(noEmployers).toContain("/dashboard/candidates")
    expect(moduleAvailable("/dashboard/companies", enabled, ["bd-companies"])).toBe(false)
    expect(moduleAvailable("/dashboard/enquiries", enabled, ["bd-companies"])).toBe(true)
    const actionHrefs = (off: string[]) => actionsForRole("admin", "full", enabled, off as never).map((a) => a.href)
    expect(actionHrefs([])).toContain("/dashboard/leads/new?type=employer")
    expect(actionHrefs(["employers"])).not.toContain("/dashboard/leads/new?type=employer")
    expect(actionHrefs(["employers"])).toContain("/dashboard/candidates/new")
    // Started from another list: gone when either that list or the page of the new record is switched off.
    const quotation = "/dashboard/enquiries?intent=quotation"
    const invoice = "/dashboard/work?intent=invoice"
    expect(actionHrefs([])).toEqual(expect.arrayContaining([quotation, invoice]))
    for (const off of ["bd-enquiries", "bd-quotations"]) expect(actionHrefs([off])).not.toContain(quotation)
    for (const off of ["bd-work-orders", "bd-invoices"]) expect(actionHrefs([off])).not.toContain(invoice)
    expect(searchTargetsForRole("admin", "full", enabled, ["bd-companies"] as never).map((t) => t.id)).not.toContain("companies")
  })
})
