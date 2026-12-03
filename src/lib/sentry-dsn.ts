/**
 * Public Sentry ingest DSN for the meptor-mis project. A DSN is not a secret (it ends up in the browser bundle);
 * the NEXT_PUBLIC_SENTRY_DSN override exists so another project or a test sink can be used without a code change.
 */
export const DEFAULT_SENTRY_DSN =
  "https://e35394d73acbf670f1c44e99a85881cd@o4512530603311104.ingest.de.sentry.io/4512530684903504"

/** An explicitly empty DSN disables telemetry in isolated local profiles. */
export function sentryDsn(env: Record<string, string | undefined> = process.env) {
  return env.NEXT_PUBLIC_SENTRY_DSN === undefined ? DEFAULT_SENTRY_DSN : env.NEXT_PUBLIC_SENTRY_DSN
}

// Direct process.env.NEXT_PUBLIC_* reference: Next.js only inlines these into the browser bundle.
export const SENTRY_DSN = sentryDsn({ NEXT_PUBLIC_SENTRY_DSN: process.env.NEXT_PUBLIC_SENTRY_DSN })
