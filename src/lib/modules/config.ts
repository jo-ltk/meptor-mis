/**
 * Per-organisation module configuration: shape, defaults, normalisation and validation. Pure.
 *
 * Stored as one JSON value under the `modules` key of the per-organisation `settings` table (RLS-isolated, migration 0038),
 * so no new table is needed. An organisation with no stored value gets every module's default, which keeps every existing
 * organisation on the modules it already uses.
 */
import { z } from "zod"
import { MODULE_IDS, MODULES, PART_IDS, PARTS, moduleProblems, type ModuleDefinitions, type ModuleId, type PartId } from "./registry"

export type ModulesConfig = { enabled: Record<ModuleId, boolean>; parts: Record<PartId, boolean> }

const allPartsOn = () => Object.fromEntries(PART_IDS.map((p) => [p, true])) as Record<PartId, boolean>

export function defaultModules(defs: ModuleDefinitions = MODULES): ModulesConfig {
  return {
    enabled: Object.fromEntries(Object.values(defs).map((d) => [d.id, d.defaultEnabled])) as Record<ModuleId, boolean>,
    parts: allPartsOn(),
  }
}

export const DEFAULT_MODULES: ModulesConfig = defaultModules()

/**
 * What the settings form submits. Strict: an unknown module id, an extra field (an organisation id, say) or a non-boolean is
 * rejected rather than ignored. Dependency and "cannot be disabled" rules are checked after the shape.
 */
export function modulesInputSchema(defs: ModuleDefinitions = MODULES) {
  const shape = Object.fromEntries(Object.keys(defs).map((id) => [id, z.boolean()]))
  return z
    .object({
      enabled: z.object(shape).strict(),
      parts: z
        .object(Object.fromEntries(PART_IDS.map((p) => [p, z.boolean()])))
        .strict()
        .default(allPartsOn()),
    })
    .strict()
    .superRefine((v, ctx) => {
      for (const message of moduleProblems(v.enabled as Record<string, boolean>, defs))
        ctx.addIssue({ code: "custom", message, path: ["enabled"] })
    }) as unknown as z.ZodType<ModulesConfig>
}

/**
 * Reads whatever is stored (possibly missing, from an older version, or hand-edited) into a valid config. Unknown ids are
 * dropped, missing or non-boolean values take the module default, and a module that cannot be disabled stays on.
 * Never throws: the app must keep working whatever is in the row.
 */
export function normaliseModules(raw: unknown, defs: ModuleDefinitions = MODULES): ModulesConfig {
  const stored = (raw && typeof raw === "object" ? (raw as { enabled?: unknown }).enabled : undefined) as
    | Record<string, unknown>
    | undefined
  const enabled = {} as Record<ModuleId, boolean>
  for (const d of Object.values(defs)) {
    const v = stored && typeof stored === "object" ? stored[d.id] : undefined
    enabled[d.id as ModuleId] = !d.canDisable ? true : typeof v === "boolean" ? v : d.defaultEnabled
  }
  // A module cannot run without its dependencies: switch dependants off until the combination holds.
  for (let changed = true; changed; ) {
    changed = false
    for (const d of Object.values(defs))
      if (enabled[d.id as ModuleId] && d.dependsOn.some((dep) => enabled[dep] === false)) {
        enabled[d.id as ModuleId] = false
        changed = true
      }
  }
  const storedParts = (raw && typeof raw === "object" ? (raw as { parts?: unknown }).parts : undefined) as
    | Record<string, unknown>
    | undefined
  const parts = {} as Record<PartId, boolean>
  for (const p of PART_IDS)
    parts[p] = storedParts && typeof storedParts === "object" && typeof storedParts[p] === "boolean" ? (storedParts[p] as boolean) : true
  return { enabled, parts }
}

/** Ids that are switched on, in registry order. */
export function enabledModuleIds(config: ModulesConfig): ModuleId[] {
  return MODULE_IDS.filter((id) => config.enabled[id])
}

export function sameModules(a: ModulesConfig, b: ModulesConfig): boolean {
  return MODULE_IDS.every((id) => a.enabled[id] === b.enabled[id]) && PART_IDS.every((p) => a.parts[p] === b.parts[p])
}

/** Parts the organisation has switched off on their own (a part of a module that is off is handled by the module switch). */
export function disabledPartIds(config: ModulesConfig): PartId[] {
  return PART_IDS.filter((p) => !config.parts[p])
}

/** Parts that are on, inside modules that are on. */
export function enabledPartIds(config: ModulesConfig): PartId[] {
  return PART_IDS.filter((p) => config.parts[p] && config.enabled[PARTS[p].module])
}
