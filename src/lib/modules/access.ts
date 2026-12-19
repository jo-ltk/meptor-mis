/**
 * Which modules the signed-in user's organisation has switched on. Server only.
 *
 * The organisation always comes from the verified request context or the session's validated membership, never from the
 * client. The read is per request (not the 60 s settings cache), because this is what denies access to a switched-off module.
 */
import "server-only"
import { cache } from "react"
import { getCurrentOrgId, withUserContext } from "@/db/rls"
import { licenceAccessFor, licensedModules } from "@/lib/licence/enforcement"
import { resolveActiveOrganisationMemo } from "@/lib/organisation-context"
import { requestMemo } from "@/lib/request-memo"
import { DEFAULT_MODULES, disabledPartIds, enabledModuleIds, type ModulesConfig } from "./config"
import { readModules } from "./service"
import type { ModuleId, PartId } from "./registry"

type UserRef = { id: string; activeOrganisationId?: string | null }

// Memoised per request (React cache) so the sidebar, the navbar and the page share one lookup. Never across requests.
const lookup = cache(async (userId: string, sessionOrganisationId: string, contextOrganisationId: string): Promise<ModulesConfig> => {
  const organisationId =
    contextOrganisationId || (await resolveActiveOrganisationMemo(userId, sessionOrganisationId || null))?.organisationId || null
  if (!organisationId) return DEFAULT_MODULES
  // Shared by the layout (outside a transaction) and the page (inside one) of a read-only request; see request-memo.ts.
  return requestMemo("modules", [userId, organisationId], () =>
    withUserContext(userId, organisationId, (tx) => readModules(tx, organisationId)),
  )
})

/**
 * Enabled modules of the user's active organisation. A user with no organisation has no tenant data to protect (row-level
 * security shows them nothing), so they get the defaults instead of an error.
 */
export async function enabledModulesFor(user: UserRef): Promise<ModuleId[]> {
  // Module switches and the licence are independent lookups: run them together, not back to back.
  const [config, licence] = await Promise.all([
    lookup(user.id, user.activeOrganisationId ?? "", getCurrentOrgId() ?? ""),
    licenceAccessFor(user),
  ])
  const switchedOn = enabledModuleIds(config)
  // Third, separate check: the licence. A module the licence does not include is unavailable even if the organisation switched it on.
  // With enforcement off (the default) every module is licensed, so nothing changes.
  const licensed = new Set(licensedModules(licence))
  return switchedOn.filter((m) => licensed.has(m))
}

/** Parts of the organisation's modules that were switched off on their own. Page, menu and shortcut checks only; see registry.ts. */
export async function disabledPartsFor(user: UserRef): Promise<PartId[]> {
  return disabledPartIds(await lookup(user.id, user.activeOrganisationId ?? "", getCurrentOrgId() ?? ""))
}

export async function isPartEnabledFor(user: UserRef, id: PartId): Promise<boolean> {
  return !(await disabledPartsFor(user)).includes(id)
}

export async function isModuleEnabledFor(user: UserRef, id: ModuleId): Promise<boolean> {
  return (await enabledModulesFor(user)).includes(id)
}
