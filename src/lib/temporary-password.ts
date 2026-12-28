import "server-only"
import { and, eq } from "drizzle-orm"
import { getAuthDb } from "@/db"
import { verification } from "@/db/schema"

/**
 * "Somebody else knows this password": written when an administrator adds a person or resets their password, removed when the person sets
 * their own. While it is there the account cannot join another organisation, or that administrator could sign in to it there too.
 * Kept in the verification table, like the marker of a demo account.
 */
const TEN_YEARS_MS = 10 * 365 * 24 * 60 * 60 * 1000
const identifier = (userId: string) => `meptor-temporary-password:${userId}`

export async function markTemporaryPassword(userId: string): Promise<void> {
  await clearTemporaryPassword(userId)
  await getAuthDb()
    .insert(verification)
    .values({ id: crypto.randomUUID(), identifier: identifier(userId), value: "temporary", expiresAt: new Date(Date.now() + TEN_YEARS_MS) })
}

export async function clearTemporaryPassword(userId: string): Promise<void> {
  await getAuthDb().delete(verification).where(eq(verification.identifier, identifier(userId)))
}

export async function hasTemporaryPassword(userId: string): Promise<boolean> {
  const rows = await getAuthDb()
    .select({ id: verification.id })
    .from(verification)
    .where(and(eq(verification.identifier, identifier(userId)), eq(verification.value, "temporary")))
    .limit(1)
  return rows.length > 0
}
