/**
 * Settings the browser may know. Everything here ends up in the JavaScript every visitor downloads: a NEXT_PUBLIC_ value is not hidden by
 * being in an env file. Secrets and server settings are in ./server.ts, which the browser cannot import.
 *
 * Next.js puts these in at build time and only when the full name is written out, so no `process.env[name]` here.
 */

/** Where errors are reported when NEXT_PUBLIC_SENTRY_DSN is not set. An ingest address, not a secret; an empty value turns reporting off. */
export const DEFAULT_SENTRY_DSN = "https://e35394d73acbf670f1c44e99a85881cd@o4512530603311104.ingest.de.sentry.io/4512530684903504"

export const publicEnv = {
  appUrl: process.env.NEXT_PUBLIC_APP_URL,
  /** Shows "Continue with Google". The server still refuses it while GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are missing. */
  googleSignIn: process.env.NEXT_PUBLIC_GOOGLE_SIGNIN === "true",
  sentryDsn: process.env.NEXT_PUBLIC_SENTRY_DSN ?? DEFAULT_SENTRY_DSN,
}

export const isProduction = () => process.env.NODE_ENV === "production"
export const isDevelopment = () => process.env.NODE_ENV === "development"
