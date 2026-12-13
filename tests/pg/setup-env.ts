/**
 * Vitest setup for the real-PostgreSQL suites: point the application's own database modules at the disposable test
 * database (restricted roles) so tests that call app code (withUserContext, createOrganisationForUser, ...) hit the
 * same PostgreSQL the test's owner client seeds. Without this the app layer silently falls back to embedded PGlite,
 * which is how m25 (FK violations) and platform-admin-security ("Platform administrator identity is required") failed.
 * Only applied when the offline target check passes; never prints connection strings.
 */
import { appUrl, authUrl, checkTargets, webhookUrl } from "./env"
import { PG_BROWSER_IDENTITY_KEY_HEX } from "./identity"

if (checkTargets().length === 0) {
  process.env.DATABASE_URL = appUrl
  process.env.AUTH_DATABASE_URL = authUrl
  if (webhookUrl) process.env.WEBHOOK_DATABASE_URL = webhookUrl
  process.env.DATABASE_IDENTITY_HMAC_KEY ||= PG_BROWSER_IDENTITY_KEY_HEX
  process.env.DATABASE_IDENTITY_KEY_ID ||= "v1"
}
