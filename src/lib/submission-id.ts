import { createHash } from "node:crypto"

/**
 * The record id for one submission of a create form (src/components/form/submission-key.ts). The same form mount, sent twice (double
 * click, automatic retry, Save pressed again after an error whose save had in fact gone through), always gives the same id, so the
 * primary key itself makes the second save find the first one's record. Null without a key: the database then picks the id.
 */
export function submissionRecordId(orgId: string, userId: string, key: string | null | undefined): string | null {
  const clean = String(key ?? "").trim()
  if (!clean || clean.length > 100) return null
  const h = createHash("sha256")
    .update(JSON.stringify([orgId, userId, clean]))
    .digest("hex")
  // A valid RFC 9562 version 8 (custom) UUID.
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
}
