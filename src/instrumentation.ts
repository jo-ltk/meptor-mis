import * as Sentry from "@sentry/nextjs"

/** Runs once when the Next.js server starts: Sentry init, applies migrations (PGlite) and default configuration. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config")
    const { startDatabaseBootstrap } = await import("./db/bootstrap")
    // Never let a transient pooler/connection failure poison this instance: startDatabaseBootstrap logs it
    // and retries in the background; it throws only on a verified unsafe DB role / configuration error.
    await startDatabaseBootstrap()
  }
  if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config")
  }
}

// Captures errors thrown in Server Components, route handlers, server actions and the proxy.
export const onRequestError = Sentry.captureRequestError
