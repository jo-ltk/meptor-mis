/**
 * Public Sentry ingest DSN for the meptor-mis project. A DSN is not a secret (it ends up in the browser bundle);
 * the NEXT_PUBLIC_SENTRY_DSN override exists so another project or a test sink can be used without a code change.
 */
export const SENTRY_DSN =
  process.env.NEXT_PUBLIC_SENTRY_DSN ||
  "https://e35394d73acbf670f1c44e99a85881cd@o4512530603311104.ingest.de.sentry.io/4512530684903504"

/** Origin the browser and server SDKs post events to. Used by the Content-Security-Policy connect-src. */
export const SENTRY_INGEST_ORIGIN = "https://o4512530603311104.ingest.de.sentry.io"
