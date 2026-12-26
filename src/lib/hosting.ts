/**
 * What depends on the server the app runs on, in one place. Moving to another server: start here and in MOVE.md.
 * Supabase-only code is in lib/storage.ts (files) and db/index.ts (its connection pooler).
 */
type Env = Record<string, string | undefined>

export const onVercel = (env: Env = process.env) => env.VERCEL === "1"

/**
 * The headers that hold a visitor's address, the most trusted first. Vercel overwrites whatever a visitor sends in these.
 * Any other proxy has to set one header itself, and TRUSTED_IP_HEADER names it (x-real-ip for Nginx): only that one is then read.
 * Without it a visitor could send a false address and get around the sign-in limit.
 */
export const visitorIpHeaders = (env: Env = process.env) =>
  env.TRUSTED_IP_HEADER ? [env.TRUSTED_IP_HEADER.trim().toLowerCase()] : ["x-vercel-forwarded-for", "x-forwarded-for", "x-real-ip"]
