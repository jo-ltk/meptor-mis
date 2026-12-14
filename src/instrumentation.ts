import * as Sentry from "@sentry/nextjs"

/** Runs once when the Next.js server starts: Sentry init, applies migrations (PGlite) and default configuration. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config")
    const { ensureDatabase } = await import("./db/bootstrap")
    await ensureDatabase()
  }
  if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config")
  }
}

// Captures errors thrown in Server Components, route handlers, server actions and the proxy.
export const onRequestError = Sentry.captureRequestError
