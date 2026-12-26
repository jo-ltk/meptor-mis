"use server"

import { revalidatePath } from "next/cache"
import { requireCurrentOrgId } from "@/db/rls"
import { runLongAction } from "@/lib/api"
import { audit } from "@/lib/audit"
import { AssetRejectedError } from "@/lib/branding/assets"
import { saveBranding, storeBrandingAssets, type AssetUpload } from "@/lib/branding/service"
import type { Branding } from "@/lib/branding/model"
import { PermissionError, requirePermission } from "@/lib/session"

async function readFile(form: FormData, name: string): Promise<AssetUpload> {
  const f = form.get(name)
  if (!(f instanceof File) || f.size === 0) return null
  return { data: new Uint8Array(await f.arrayBuffer()) }
}

/**
 * Saves the branding of the ACTIVE organisation. The organisation id is never taken from the request: it comes from the
 * verified session context, and the settings table's RLS policy rejects any other organisation anyway.
 */
export async function saveBrandingAction(form: FormData) {
  return runLongAction(async (steps) => {
    const { me, organisationId } = await steps.transaction(async () => ({
      me: await requirePermission("settings:manage"),
      organisationId: requireCurrentOrgId(),
    }))
    let input: unknown
    try {
      input = JSON.parse(String(form.get("settings") ?? ""))
    } catch {
      throw new PermissionError("The branding form could not be read. Reload the page and try again.")
    }
    const [logo, favicon] = [await readFile(form, "logo"), await readFile(form, "favicon")]
    // Between the two transactions: an upload can be slow, and must not keep the database waiting.
    const stored = await storeBrandingAssets({ organisationId, input, logo, favicon }).catch((e: unknown) => {
      throw e instanceof AssetRejectedError ? new PermissionError(e.message) : e
    })
    const saved = await steps.transaction(async (tx) => {
      const { before, after } = await saveBranding(tx, {
        organisationId,
        userId: me.id,
        input,
        logo: { stored: stored.logo, remove: form.get("removeLogo") === "1" },
        favicon: { stored: stored.favicon, remove: form.get("removeFavicon") === "1" },
      })
      await audit({ userId: me.id, userEmail: me.email, action: "settings.branding", entity: "settings", details: { before, after } }, tx)
      return after satisfies Branding
    })
    revalidatePath("/dashboard", "layout")
    return saved
  })
}
