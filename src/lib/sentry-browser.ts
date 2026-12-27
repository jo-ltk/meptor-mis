import { captureException, captureRouterTransitionStart, init } from "@sentry/nextjs"
import { isDevelopment, publicEnv } from "../config/public"
import { cleanTraceHeader, sentryPrivacy } from "./sentry-privacy"

// Browser SDK: errors and tracing. Session replay and user feedback are intentionally not enabled yet.
const client = init({
  dsn: publicEnv.sentryDsn,
  // 100% of traces in development, 10% in production. Adjust to traffic volume.
  tracesSampleRate: isDevelopment() ? 1.0 : 0.1,
  ...sentryPrivacy,
})
cleanTraceHeader(client)

export { captureException, captureRouterTransitionStart }
