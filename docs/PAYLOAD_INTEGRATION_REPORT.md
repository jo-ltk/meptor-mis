# Payload integration gate report

**Outcome: blocked before the Payload proof of concept.** The implementation continues on the
existing Next.js, Drizzle, PostgreSQL-adapter, and Better Auth architecture.

## Isolation and privacy

- The configured local database URL was PGlite. It was not used as a substitute for the requested
  PostgreSQL migration/authentication test.
- No existing MIS database was copied; no personal or client data was accessed or used.
- No experimental migration was run against development, demo, preview, or production.
- No managed database account credentials or isolated PostgreSQL connection string were configured.
- No Payload package, schema, or migration was added.

## Provisioning blocker

No `psql`, `postgres`, or `docker` executable was available. A user-scope PostgreSQL package lookup
found PostgreSQL 18.7 but installation reported no applicable installer; the vendor installer path
required elevated installation and was stopped. No PostgreSQL server was left running. There is no
available managed-database account credential in this environment. Creating an external managed
instance therefore cannot be completed safely here.

## Required before reconsidering Payload

Provision a disposable managed or local PostgreSQL instance with credentials supplied only through
local environment variables. Seed it from a scrubbed schema/data fixture that retains the existing
Drizzle and Better Auth tables while removing all personal/client data. Verify Payload tables are
isolated from existing MIS tables, then run migration and auth checks against that disposable server.
Drop the instance and remove its local credentials after the test. PGlite is not acceptable for this
gate.

Until then, Drizzle owns all existing and new application tables in one migration stream. The
Business Development tables are prefixed `bd_`; see `DATABASE_SCHEMA.md`.
