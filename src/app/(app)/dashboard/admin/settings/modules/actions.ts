"use server"

import { revalidatePath } from "next/cache"
import { requireCurrentOrgId } from "@/db/rls"
import { runAction } from "@/lib/api"
import { audit } from "@/lib/audit"
import { enabledModuleIds, type ModulesConfig } from "@/lib/modules/config"
import { saveModules } from "@/lib/modules/service"
import { requirePermission } from "@/lib/session"

/**
 * Saves which modules the ACTIVE organisation has switched on. The organisation id is never taken from the request: it comes
 * from the verified session context, the input schema rejects any extra field, and the settings table's RLS policy rejects any
 * other organisation anyway. Only the `modules` settings row changes; no business record is read or written.
 */
export async function saveModulesAction(input: unknown) {
  return runAction(async (tx) => {
    const me = await requirePermission("settings:manage")
    const organisationId = requireCurrentOrgId()
    const { before, after } = await saveModules(tx, { organisationId, userId: me.id, input })
    const was = new Set(enabledModuleIds(before))
    const now = new Set(enabledModuleIds(after))
    await audit(
      {
        userId: me.id,
        userEmail: me.email,
        action: "settings.modules",
        entity: "settings",
        details: { before, after, enabled: [...now].filter((m) => !was.has(m)), disabled: [...was].filter((m) => !now.has(m)) },
      },
      tx,
    )
    revalidatePath("/dashboard", "layout")
    return after satisfies ModulesConfig
  })
}
