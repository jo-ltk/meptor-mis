"use server"

import { headers } from "next/headers"
import { revalidatePath } from "next/cache"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { friendlyError, type ActionResult } from "@/lib/api"
import { audit } from "@/lib/audit"
import { LocalBackupError, runLocalBackup, type LocalBackupResult } from "@/lib/backup/local-backup"
import { requirePermission } from "@/lib/session"

/**
 * Runs the local backup. Deliberately NOT wrapped in runAction: that holds a per-user database context for the whole
 * call, and a dump can take minutes (the embedded local database allows one connection). Only the audit row uses it.
 */
export async function runLocalBackupAction(input: { includeStorage: boolean }): Promise<ActionResult<LocalBackupResult>> {
  try {
    const me = await requirePermission("settings:manage")
    const host = (await headers()).get("host")
    try {
      const result = await runLocalBackup({ includeStorage: input.includeStorage === true, host })
      await withActiveOrganisationContext(me.id, me.activeOrganisationId, () =>
        audit({
          userId: me.id,
          userEmail: me.email,
          action: "backup.local_run",
          entity: "backup",
          details: {
            archive: result.database.archive,
            bytes: result.database.bytes,
            tables: result.database.publicTables,
            rows: result.database.rows,
            storageFiles: result.storage?.files ?? null,
          },
        }),
      )
      revalidatePath("/dashboard/admin/backups")
      return { ok: true, data: result }
    } catch (e) {
      const message = e instanceof LocalBackupError ? e.message : "The backup failed."
      await withActiveOrganisationContext(me.id, me.activeOrganisationId, () =>
        audit({ userId: me.id, userEmail: me.email, action: "backup.local_failed", entity: "backup", details: { message } }),
      ).catch(() => {})
      return { ok: false, error: message }
    }
  } catch (e) {
    return { ok: false, error: friendlyError(e) }
  }
}
