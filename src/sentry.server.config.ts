import * as Sentry from "@sentry/nextjs"
import { SENTRY_DSN } from "./lib/sentry-dsn"
import { sanitizeSentryEvent } from "./lib/sentry-sanitize"

// Node.js server SDK: errors and tracing.
Sentry.init({
  dsn: SENTRY_DSN,
  tracesSampleRate: process.env.NODE_ENV === "development" ? 1.0 : 0.1,
  // P9-INFO-SENTRY hardening: strip passwords, auth headers, cookies, tokens, DB URLs, webhook sigs, secrets, keys; minimise PII.
  beforeSend(event) {
    return sanitizeSentryEvent(event)
  },
})
