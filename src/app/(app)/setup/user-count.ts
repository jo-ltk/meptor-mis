import { sql } from "drizzle-orm"
import { getAuthDb } from "@/db"
import { ensureDatabase } from "@/db/bootstrap"
import { user } from "@/db/schema"

/** How many accounts there are. Not in actions.ts: whatever that file exports can be called by anyone on the internet. */
export async function userCount() {
  await ensureDatabase()
  // The user table belongs to the auth role: the runtime role has no (signed-out) row access, so counting with it would always
  // return 0 and leave /setup open forever. Use the auth connection (meptor_auth) - the same one Better Auth uses.
  const [{ n }] = await getAuthDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(user)
  return n
}
