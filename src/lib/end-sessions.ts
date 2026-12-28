import "server-only"
import { eq, or } from "drizzle-orm"
import { getAuthDb } from "@/db"
import { session } from "@/db/schema"

/** "View as role" sessions this person started. They belong to the preview account, so ending the person's own sessions leaves them open. */
export async function endPreviewsStartedBy(userId: string): Promise<void> {
  await getAuthDb().delete(session).where(eq(session.impersonatedBy, userId))
}

/** Signs a person out everywhere, including the role previews they started. */
export async function endAllSessionsOf(userId: string): Promise<void> {
  await getAuthDb()
    .delete(session)
    .where(or(eq(session.userId, userId), eq(session.impersonatedBy, userId)))
}
