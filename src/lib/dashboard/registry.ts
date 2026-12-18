/**
 * The one registry of dashboard widgets, and the pure rules that turn saved preferences into what is shown. Client-safe (no server
 * imports) so the dashboard page, the customise dialog and the server action share one definition.
 *
 * Only blocks the dashboard already renders from real data are registered: a widget here is a handle on an existing section, never a
 * new metric. Module availability and permissions are separate checks and BOTH are applied here, on the server, before anything is
 * rendered; hiding in React is never the control.
 */
import { z } from "zod"
import { can, type Permission } from "@/lib/permissions"
import { MODULE_IDS, type ModuleId } from "@/lib/modules/registry"

export type WidgetDefinition = {
  /** Stable identifier stored in saved preferences. Never rename. */
  id: string
  name: string
  description: string
  category: "Overview" | "Financial" | "Analytics" | "Activity"
  /** The module that must be enabled for the widget to exist at all (none: shared across modules). */
  module: ModuleId | null
  /** The permission that must be held in the active organisation. */
  permission: Permission
  defaultVisible: boolean
  /** Only "full" width exists today: each widget is a full-width section, stacked in order. */
  size: "full"
  canHide: boolean
}

export const WIDGETS = [
  {
    id: "glance",
    name: "At a glance",
    description: "Plain-language summary of the period.",
    category: "Overview",
    module: null,
    permission: "reports:view",
    defaultVisible: true,
    size: "full",
    canHide: true,
  },
  {
    id: "enquiries",
    name: "Enquiries and conversion",
    description: "New leads and the overall conversion rate against the previous period.",
    category: "Overview",
    module: null,
    permission: "reports:view",
    defaultVisible: true,
    size: "full",
    canHide: true,
  },
  {
    id: "outcomes",
    name: "Outcomes and income",
    description: "Joins, placements, collected income and target achievement.",
    category: "Financial",
    module: null,
    permission: "reports:view",
    defaultVisible: true,
    size: "full",
    canHide: true,
  },
  {
    id: "analysis",
    name: "Charts and analysis",
    description: "Enquiry trend, source share, stage performance and monthly income.",
    category: "Analytics",
    module: null,
    permission: "reports:view",
    defaultVisible: true,
    size: "full",
    canHide: true,
  },
  {
    id: "latest-imports",
    name: "Latest imports",
    description: "The newest saved file for each data type.",
    category: "Activity",
    module: null,
    permission: "reports:view",
    defaultVisible: true,
    size: "full",
    canHide: true,
  },
] as const satisfies readonly WidgetDefinition[]

export type WidgetId = (typeof WIDGETS)[number]["id"]
export const WIDGET_IDS = WIDGETS.map((w) => w.id) as readonly WidgetId[]

/** Throws on a duplicate id or an unknown module, so a bad registration fails at start-up and in tests, never silently. */
export function validateRegistry(defs: readonly WidgetDefinition[]): void {
  const seen = new Set<string>()
  for (const w of defs) {
    if (!/^[a-z][a-z0-9-]*$/.test(w.id)) throw new Error(`Invalid widget id "${w.id}".`)
    if (seen.has(w.id)) throw new Error(`Duplicate widget id "${w.id}".`)
    seen.add(w.id)
    if (w.module && !(MODULE_IDS as readonly string[]).includes(w.module))
      throw new Error(`Widget "${w.id}" names unknown module "${w.module}".`)
  }
}
validateRegistry(WIDGETS)

const BY_ID = new Map<string, WidgetDefinition>(WIDGETS.map((w) => [w.id, w]))
export const widgetById = (id: string): WidgetDefinition | undefined => BY_ID.get(id)

/** Widgets this role may see in an organisation with these modules on: module AND permission, in registry order. */
export function availableWidgets(
  role: string,
  enabled: readonly ModuleId[],
  defs: readonly WidgetDefinition[] = WIDGETS,
): WidgetDefinition[] {
  return defs.filter((w) => (!w.module || enabled.includes(w.module)) && can(role, w.permission))
}

/* ---------------------------------- layouts ---------------------------------- */

export const LAYOUT_IDS = ["standard", "compact", "analytics", "operations"] as const
export type LayoutId = (typeof LAYOUT_IDS)[number]
export const DENSITIES = ["comfortable", "compact"] as const
export type Density = (typeof DENSITIES)[number]

/** Layouts are arrangements of the same widgets (order, what starts hidden, density), not separate dashboards. */
export const LAYOUTS: Record<
  LayoutId,
  { name: string; description: string; order: readonly WidgetId[]; hidden: readonly WidgetId[]; density: Density | null }
> = {
  standard: {
    name: "Standard",
    description: "Balanced overview with the key metrics first.",
    order: ["glance", "enquiries", "outcomes", "analysis", "latest-imports"],
    hidden: [],
    density: null,
  },
  compact: {
    name: "Compact",
    description: "The same content in less space.",
    order: ["glance", "enquiries", "outcomes", "analysis", "latest-imports"],
    hidden: [],
    density: "compact",
  },
  analytics: {
    name: "Analytics-focused",
    description: "Charts and performance first.",
    order: ["analysis", "outcomes", "enquiries", "glance", "latest-imports"],
    hidden: ["latest-imports"],
    density: null,
  },
  operations: {
    name: "Operations-focused",
    description: "Recent activity and day-to-day numbers first.",
    order: ["latest-imports", "glance", "enquiries", "outcomes", "analysis"],
    hidden: ["analysis"],
    density: null,
  },
}

/* ---------------------------------- saved config ---------------------------------- */

/**
 * What is stored. `order` / `hidden` / `density` are null when the layout's own arrangement applies.
 * No saved row at all means "inherit": a user follows the organisation default, the organisation follows the built-in default.
 */
export type DashboardConfig = { layout: LayoutId; order: WidgetId[] | null; hidden: WidgetId[] | null; density: Density | null }
export const DEFAULT_DASHBOARD: DashboardConfig = { layout: "standard", order: null, hidden: null, density: null }

const widgetId = z.enum(WIDGET_IDS as unknown as [WidgetId, ...WidgetId[]])
const unique = (a: readonly string[] | null) => !a || new Set(a).size === a.length

/** Strict: unknown ids, duplicates and attempts to hide a widget that cannot be hidden are rejected, not ignored. */
export const dashboardConfigSchema = z
  .object({
    layout: z.enum(LAYOUT_IDS),
    order: z.array(widgetId).max(WIDGET_IDS.length).nullable(),
    hidden: z.array(widgetId).max(WIDGET_IDS.length).nullable(),
    density: z.enum(DENSITIES).nullable(),
  })
  .strict()
  .refine((c) => unique(c.order), { message: "A widget appears twice in the order.", path: ["order"] })
  .refine((c) => unique(c.hidden), { message: "A widget is hidden twice.", path: ["hidden"] })
  .refine((c) => (c.hidden ?? []).every((id) => widgetById(id)?.canHide), { message: "That widget cannot be hidden.", path: ["hidden"] })

/** Tolerant read for stored values: anything invalid (older version, hand-edited row) falls back to the default instead of breaking the page. */
export function normaliseDashboard(value: unknown): DashboardConfig {
  const r = dashboardConfigSchema.safeParse(value)
  return r.success ? r.data : DEFAULT_DASHBOARD
}

/** Ids in `config` that this user may not see (module off or no permission): a save naming one is rejected. */
export function inaccessibleWidgets(config: DashboardConfig, role: string, enabled: readonly ModuleId[]): string[] {
  const ok = new Set(availableWidgets(role, enabled).map((w) => w.id))
  return [...(config.order ?? []), ...(config.hidden ?? [])].filter((id) => !ok.has(id))
}

export type ResolvedDashboard = {
  layout: LayoutId
  density: Density | null
  /** Every widget the user may see, in display order, with whether it is currently shown. */
  items: { id: WidgetId; visible: boolean }[]
  /** Convenience: the visible ids in order. */
  visible: WidgetId[]
  source: "user" | "organisation" | "default"
}

/**
 * What to render. The user's saved choice wins over the organisation default, which wins over the built-in layout. Widgets the user
 * may not see are dropped whatever was saved, so a stale preference, a switched-off module or a lost permission can never expose one.
 */
export function resolveDashboard(input: {
  role: string
  enabled: readonly ModuleId[]
  organisation: DashboardConfig | null
  user: DashboardConfig | null
}): ResolvedDashboard {
  const cfg = input.user ?? input.organisation ?? DEFAULT_DASHBOARD
  const preset = LAYOUTS[cfg.layout]
  const allowed = new Set<string>(availableWidgets(input.role, input.enabled).map((w) => w.id))
  const wanted = [...(cfg.order ?? preset.order), ...preset.order, ...WIDGET_IDS]
  const order: WidgetId[] = []
  for (const id of wanted) if (allowed.has(id) && !order.includes(id)) order.push(id)
  const hidden = new Set<string>(cfg.hidden ?? preset.hidden)
  const items = order.map((id) => ({ id, visible: !hidden.has(id) || !widgetById(id)?.canHide }))
  return {
    layout: cfg.layout,
    density: cfg.density ?? preset.density,
    items,
    visible: items.filter((i) => i.visible).map((i) => i.id),
    source: input.user ? "user" : input.organisation ? "organisation" : "default",
  }
}
