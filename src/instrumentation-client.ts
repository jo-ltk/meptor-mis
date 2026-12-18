import * as Sentry from "@sentry/nextjs"
import { SENTRY_DSN } from "./lib/sentry-dsn"
import { sanitizeSentryEvent } from "./lib/sentry-sanitize"

// Browser SDK: errors and tracing. Session replay and user feedback are intentionally not enabled yet.
Sentry.init({
  dsn: SENTRY_DSN,
  // 100% of traces in development, 10% in production. Adjust to traffic volume.
  tracesSampleRate: process.env.NODE_ENV === "development" ? 1.0 : 0.1,
  // Strip query strings/breadcrumbs so invitation tokens never reach Sentry.
  beforeSend: (event) => sanitizeSentryEvent(event),
})

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart
