/** Organisation module configuration persistence. Server only. Reads/writes the per-organisation `modules` settings row. */
import { and, eq } from "drizzle-orm"
import type { DbOrTx } from "@/db"
import * as s from "@/db/schema"
import { setSetting } from "@/lib/settings"
import { DEFAULT_MODULES, modulesInputSchema, normaliseModules, type ModulesConfig } from "./config"

/** Uncached read for one explicit organisation. Under RLS another organisation's row is simply not visible. */
export async function readModules(db: DbOrTx, organisationId: string): Promise<ModulesConfig> {
  const [row] = await db
    .select({ value: s.settings.value })
    .from(s.settings)
    .where(and(eq(s.settings.organisationId, organisationId), eq(s.settings.key, "modules")))
  return normaliseModules(row?.value)
}

export type SaveModulesParams = { organisationId: string; userId: string | null; input: unknown }

/**
 * Validates the whole submission, then writes the settings row. Only the `modules` row changes: no business record, file or
 * report is read or written, so turning a module off and on again leaves its data exactly as it was.
 */
export async function saveModules(db: DbOrTx, p: SaveModulesParams): Promise<{ before: ModulesConfig; after: ModulesConfig }> {
  const after = modulesInputSchema().parse(p.input)
  const before = await readModules(db, p.organisationId)
  await setSetting("modules", after, p.userId, db, p.organisationId)
  return { before, after }
}

/** Puts every module back to its default (all on). */
export function resetModules(db: DbOrTx, p: { organisationId: string; userId: string | null }) {
  return saveModules(db, { ...p, input: DEFAULT_MODULES })
}
