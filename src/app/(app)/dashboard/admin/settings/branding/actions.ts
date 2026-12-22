"use server"

import { revalidatePath } from "next/cache"
import { requireCurrentOrgId } from "@/db/rls"
import { runAction } from "@/lib/api"
import { audit } from "@/lib/audit"
import { AssetRejectedError } from "@/lib/branding/assets"
import { saveBranding, type AssetChange } from "@/lib/branding/service"
import type { Branding } from "@/lib/branding/model"
import { PermissionError, requirePermission } from "@/lib/session"

async function readFile(form: FormData, name: string): Promise<{ data: Uint8Array } | null> {
  const f = form.get(name)
  if (!(f instanceof File) || f.size === 0) return null
  return { data: new Uint8Array(await f.arrayBuffer()) }
}

/**
 * Saves the branding of the ACTIVE organisation. The organisation id is never taken from the request: it comes from the
 * verified session context, and the settings table's RLS policy rejects any other organisation anyway.
 */
export async function saveBrandingAction(form: FormData) {
  return runAction(async (tx) => {
    const me = await requirePermission("settings:manage")
    const organisationId = requireCurrentOrgId()
    let input: unknown
    try {
      input = JSON.parse(String(form.get("settings") ?? ""))
    } catch {
      throw new PermissionError("The branding form could not be read. Reload the page and try again.")
    }
    const logo: AssetChange = { file: await readFile(form, "logo"), remove: form.get("removeLogo") === "1" }
    const favicon: AssetChange = { file: await readFile(form, "favicon"), remove: form.get("removeFavicon") === "1" }
    try {
      const { before, after } = await saveBranding(tx, { organisationId, userId: me.id, input, logo, favicon })
      await audit({ userId: me.id, userEmail: me.email, action: "settings.branding", entity: "settings", details: { before, after } })
      revalidatePath("/dashboard", "layout")
      return after satisfies Branding
    } catch (e) {
      if (e instanceof AssetRejectedError) throw new PermissionError(e.message)
      throw e
    }
  }, { deadlineMs: null })
}
