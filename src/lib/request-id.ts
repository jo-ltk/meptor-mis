/** Request header the proxy sets on read-only (GET, non-server-action) requests so one render can share lookups. See request-memo.ts. */
export const REQUEST_ID_HEADER = "x-mis-request-id"

/**
 * Request header the proxy sets to the request pathname (a client-supplied value is always
 * removed first). Server components cannot read the pathname directly; the dashboard layout
 * uses this to tell the two-step enrolment page apart from the pages it gates
 * (src/lib/two-factor-enrolment.ts). Only trusted on paths the proxy matcher covers, which
 * includes every /dashboard page.
 */
export const PATHNAME_HEADER = "x-mis-pathname"
