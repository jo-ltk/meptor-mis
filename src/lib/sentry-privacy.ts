/**
 * The privacy rules of all three Sentry set-ups (server, edge, browser). Sentry 11 collects request bodies, IP addresses, search text
 * and local variables by default, and sends them with its timing records ("spans"), which beforeSend never sees. So: nothing private is
 * collected in the first place, and whatever still arrives in an event or a span is cleaned before it leaves.
 */
import { redactString, sanitizeSentryEvent } from "./sentry-sanitize"

const DROP = /(^|\.)(query|body|cookies?)(\.|$)|query_string|client\.address|ip_address|\bpeer\.(ip|address)|^user\.(?!id$)|\.header\./i
const NOT_DROPPED = /^db\.query\.(text|summary)$/

type SpanLike = { name: string; attributes: Record<string, unknown> }

export function sanitizeSentrySpan<T extends SpanLike>(span: T): T {
  span.name = redactString(String(span.name ?? ""))
  for (const [key, value] of Object.entries(span.attributes ?? {})) {
    if (DROP.test(key) && !NOT_DROPPED.test(key)) delete span.attributes[key]
    else if (typeof value === "string") span.attributes[key] = redactString(value)
    else if (Array.isArray(value)) span.attributes[key] = value.map((v) => (typeof v === "string" ? redactString(v) : v))
  }
  return span
}

type TraceClient = { on(hook: "createDsc", callback: (dsc: { transaction?: string }) => void): unknown }

/** The request name also travels in a header beside the spans, which beforeSendSpan does not see. */
export function cleanTraceHeader(client: TraceClient | undefined) {
  client?.on("createDsc", (dsc) => {
    if (dsc.transaction) dsc.transaction = redactString(dsc.transaction)
  })
}

export const sentryPrivacy = {
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
    databaseQueryData: false,
    stackFrameVariables: false,
    queues: false,
    graphQL: { document: false, variables: false },
    genAI: { inputs: false, outputs: false },
    mcp: { inputs: false, outputs: false },
  },
  // Passwords, tokens, database addresses, e-mail addresses and query values never reach Sentry.
  beforeSend: <T>(event: T): T => sanitizeSentryEvent(event),
  beforeSendSpan: <T extends SpanLike>(span: T): T => sanitizeSentrySpan(span),
}
