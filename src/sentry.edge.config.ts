import * as Sentry from "@sentry/nextjs"
import { isDevelopment, publicEnv } from "./config/public"
import { cleanTraceHeader, sentryPrivacy } from "./lib/sentry-privacy"

// Edge runtime SDK (proxy/middleware): errors and tracing.
const client = Sentry.init({
  dsn: publicEnv.sentryDsn,
  tracesSampleRate: isDevelopment() ? 1.0 : 0.1,
  ...sentryPrivacy,
})
cleanTraceHeader(client)
