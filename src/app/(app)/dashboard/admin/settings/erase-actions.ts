"use server"

import { revalidatePath } from "next/cache"
import { runAction } from "@/lib/api"
import { eraseOrganisationData } from "@/lib/erase-data"
import { requireOrganisationPermission } from "@/lib/organisation-permissions"
import { requirePermission } from "@/lib/session"
import { getStorage, isValidKey } from "@/lib/storage"

export async function eraseAllData() {
  const result = await runAction(async (tx) => {
    const me = await requirePermission("settings:manage")
    const { membership } = await requireOrganisationPermission("org:settings:manage")
    return eraseOrganisationData(tx, membership.organisationId, me.id)
  })
  if (!result.ok) return result
  // After the commit: a file that stays behind is harmless, a record pointing at a deleted file is not.
  await Promise.allSettled(result.data.files.filter(isValidKey).map((key) => getStorage().remove(key)))
  revalidatePath("/dashboard", "layout")
  return { ok: true as const, data: { records: result.data.records, users: result.data.users } }
}
