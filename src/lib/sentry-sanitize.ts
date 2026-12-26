/**
 * Phase 9.1 (P9-INFO-SENTRY) — deterministic Sentry event scrubbing (beforeSend).
 * Removes passwords, auth headers, cookies, session tokens, DB URLs, webhook signatures, API keys.
 * Pure + testable. Never throws; returns sanitised event.
 */
type AnyObj = Record<string, unknown>

const SENSITIVE_KEY =
  /(password|passwd|secret|token|api[-_]?key|authorization|cookie|set-cookie|session|csrf|x-razorpay-signature|razorpay.*secret|webhook.*secret|database.*url|connection.*string|pgpassword|private.*key|hmac|referer|referrer|bearer|identity.*token|app\.identity_token)/i
const REDACTED = "[redacted]"

// value patterns to redact anywhere in strings
const PATTERNS: Array<[RegExp, string]> = [
  [/[?#][^\s"'=?#]{1,100}=[^\s"']*/g, ""], // "/leads?q=Asha", "https://x/accept?token=1": only the address stays
  [/(invalid input (?:syntax|value) for [^:"]{1,80}: )"[\s\S]*"/gi, `$1${REDACTED}`], // PostgreSQL quotes the value itself
  [/\b(token|q|search|phone|email|name)=[^\s&"']+/gi, `$1=${REDACTED}`],
  [/\[(aria-label|title|alt|name|placeholder|value)="[\s\S]{0,500}?"\]/g, "[$1]"], // a clicked button is described by its label: "Call Asha, 98470…"
  [/(\bparams:)[\s\S]*$/i, `$1 ${REDACTED}`], // "Failed query: … params: <names, phone numbers>"
  [/(\/reset-password\/)[^/?#\s"']+/gi, `$1${REDACTED}`], // the link itself is the key
  [/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, `$1${REDACTED}`],
  [/(authorization\s*[:=]\s*)\S+/gi, `$1${REDACTED}`],
  [/(x-razorpay-signature\s*[:=]\s*)\S+/gi, `$1${REDACTED}`],
  [/\b(app\.identity_token\s*[:=]\s*)\S+/gi, `$1${REDACTED}`],
  [/\b(session_token|session\.token|access_token|refresh_token|id_token)\s*[:=]\s*\S+/gi, `$1${REDACTED}`],
  [/\b(password|passwd|secret|api[-_]?key)\s*[:=]\s*\S+/gi, `$1${REDACTED}`],
  [/postgres(ql)?:\/\/[^\s"'`]+/gi, REDACTED], // DB connection strings
  [/mongodb(\+srv)?:\/\/[^\s"'`]+/gi, REDACTED],
  [/[a-z0-9._%+-]{1,64}@[a-z0-9.-]+\.[a-z]{2,}/gi, "[email]"], // minimise PII (not strictly secret)
  [/\b[A-Fa-f0-9]{32,}\b/g, REDACTED], // long hex keys
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, REDACTED], // JWT
]

/** Longest text that is cleaned and sent; what follows is cut, so a very long address cannot keep the server busy. */
const MAX_TEXT = 4000

export function redactString(s: string): string {
  let out = s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}…` : s
  for (const [re, rep] of PATTERNS) out = out.replace(re, rep)
  return out
}

function scrubValue(key: string, value: unknown, depth: number): unknown {
  if (depth > 8) return REDACTED
  if (SENSITIVE_KEY.test(key)) return REDACTED
  if (value == null) return value
  if (typeof value === "string") return redactString(value)
  if (typeof value === "number" || typeof value === "boolean") return value
  if (Array.isArray(value)) return value.map((v, i) => scrubValue(String(i), v, depth + 1))
  if (typeof value === "object") return scrubObject(value as AnyObj, depth + 1)
  return REDACTED
}

function scrubObject(obj: AnyObj, depth = 0): AnyObj {
  const out: AnyObj = {}
  for (const [k, v] of Object.entries(obj)) out[k] = scrubValue(k, v, depth)
  return out
}

/** Sentry beforeSend. */
export function sanitizeSentryEvent<T>(event: T): T {
  try {
    const e = event as unknown as AnyObj
    const req = e.request as AnyObj | undefined
    if (req && typeof req === "object") {
      // strip sensitive headers + cookies entirely; redact data
      if (req.headers && typeof req.headers === "object") {
        const h = req.headers as AnyObj
        for (const k of Object.keys(h)) if (SENSITIVE_KEY.test(k)) delete h[k]
      }
      delete (req as AnyObj).cookies
      if ("data" in req) req.data = REDACTED
      if ("query_string" in req && typeof req.query_string === "string") req.query_string = redactString(req.query_string as string)
      if ("url" in req && typeof req.url === "string") req.url = redactString((req.url as string).split("?")[0]) + "?[redacted]"
    }
    // user: minimise
    const user = e.user as AnyObj | undefined
    if (user && typeof user === "object") {
      delete user.email
      delete user.ip_address
      delete user.username
    }
    // message / exception strings
    if (typeof e.message === "string") e.message = redactString(e.message)
    if (typeof e.transaction === "string") e.transaction = redactString(e.transaction)
    const ex = e.exception as AnyObj | undefined
    if (ex && Array.isArray((ex as AnyObj).values))
      for (const v of (ex as AnyObj).values as AnyObj[]) {
        if (typeof v.value === "string") v.value = redactString(v.value)
        // An error in the page itself names the page address, with the search text, as its file.
        for (const frame of ((v.stacktrace as { frames?: AnyObj[] } | undefined)?.frames ?? []) as AnyObj[])
          for (const k of ["filename", "abs_path"]) if (typeof frame[k] === "string") frame[k] = redactString(frame[k] as string)
      }
    if (e.extra && typeof e.extra === "object") e.extra = scrubObject(e.extra as AnyObj)
    if (e.contexts && typeof e.contexts === "object") {
      // The trace ids are random and link an error to its request: keep them (they look like a secret key to the patterns).
      const trace = (e.contexts as { trace?: AnyObj }).trace
      const clean: AnyObj = scrubObject(e.contexts as AnyObj)
      if (trace && clean.trace)
        for (const k of ["trace_id", "span_id", "parent_span_id"]) if (trace[k]) (clean.trace as AnyObj)[k] = trace[k]
      e.contexts = clean
    }
    if (e.breadcrumbs && Array.isArray(e.breadcrumbs))
      e.breadcrumbs = (e.breadcrumbs as AnyObj[]).map((b) => scrubValue("breadcrumb", b, 0)) as unknown[]
    // remove sensitive top-level keys
    for (const k of Object.keys(e)) if (SENSITIVE_KEY.test(k)) delete e[k]
    return event
  } catch {
    return event
  }
}
