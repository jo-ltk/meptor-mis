import * as Sentry from "@sentry/nextjs"
import { SENTRY_DSN } from "./lib/sentry-dsn"
import { sentryPrivacy } from "./lib/sentry-privacy"

// Edge runtime SDK (proxy/middleware): errors and tracing.
Sentry.init({
  dsn: SENTRY_DSN,
  tracesSampleRate: process.env.NODE_ENV === "development" ? 1.0 : 0.1,
  ...sentryPrivacy,
})
