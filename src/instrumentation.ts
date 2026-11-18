/** Runs once when the Next.js server starts: applies migrations (PGlite) and default configuration. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { ensureDatabase } = await import("./db/bootstrap")
    await ensureDatabase()
  }
}
