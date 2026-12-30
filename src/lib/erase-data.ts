import "server-only"
import { sql } from "drizzle-orm"
import type { Tx } from "@/db"
import { rowsOf } from "@/db/rows"
import { BusinessRuleError } from "@/lib/business-development/rules"

export type Erased = { records: number; users: number; files: string[] }

/** Runs drizzle/0069: the database decides who may do this and deletes in one transaction. */
export async function eraseOrganisationData(tx: Tx, organisationId: string, actorId: string): Promise<Erased> {
  const found = rowsOf<{ ready: boolean }>(
    await tx.execute(sql`SELECT to_regprocedure('public.app_erase_organisation_data(uuid,text)') IS NOT NULL AS ready`),
  )
  if (!found[0]?.ready) throw new BusinessRuleError("This button needs database update 0069, which has not been run yet. Nothing was deleted.")
  const rows = rowsOf<{ erased: Erased }>(
    await tx.execute(sql`SELECT public.app_erase_organisation_data(${organisationId}::uuid, ${actorId}) AS erased`),
  )
  return rows[0].erased
}
