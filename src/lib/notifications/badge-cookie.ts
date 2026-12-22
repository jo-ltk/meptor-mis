/**
 * The unread number this browser last showed, in a small cookie, so the server can draw the bell with it in the first paint. What is read
 * lives in the browser only; without this every page load painted an empty or pale bell first and the number after it. Holds a number and a
 * short tag of the person and organisation (never the e-mail itself), so another account on the same browser never sees this one's number.
 */
export const BELL_COOKIE = "mis_bell"

function tag(email: string, organisationId: string) {
  let hash = 5381
  for (const c of `${email.toLowerCase()}|${organisationId}`) hash = ((hash * 33) ^ c.charCodeAt(0)) >>> 0
  return hash.toString(36)
}

export const bellCookieValue = (email: string, organisationId: string, unread: number) =>
  `${tag(email, organisationId)}.${Math.min(Math.max(Math.trunc(unread), 0), 99)}`

/** The remembered number, or null when there is none for this person in this organisation. */
export function bellCookieCount(value: string | undefined, email: string, organisationId: string): number | null {
  const m = /^([a-z0-9]+)\.(\d{1,2})$/.exec(value ?? "")
  return m && m[1] === tag(email, organisationId) ? Number(m[2]) : null
}
