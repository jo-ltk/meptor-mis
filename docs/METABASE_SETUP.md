# Metabase Setup (Planned)

> **Status: not implemented.** This document describes the planned business intelligence architecture for Meptor MIS. No Metabase instance, database connection or embedding exists in Phase 0.

## Purpose

Metabase Open Source Edition will provide management reporting and dashboards across Meptor's service areas: Talent Acquisition, Onboarding, Payroll, Training & Development, Strategic Management, and Compliance & Legal. Metabase handles analytics so the Next.js app does not need custom chart code for every report.

## Architecture

```
┌──────────────────────┐      writes / reads      ┌──────────────────────────┐
│  Next.js application │ ───────────────────────▶ │  Supabase PostgreSQL     │
│  (Vercel)            │   supabase-js (RLS)      │                          │
└──────────────────────┘                          │  ┌────────────────────┐  │
                                                  │  │ reporting schema / │  │
                                                  │  │ views              │  │
                                                  │  └─────────▲──────────┘  │
                                                  └────────────┼─────────────┘
                                                               │ read-only role
                                                               │ (SSL)
                                                  ┌────────────┴─────────────┐
                                                  │  Metabase Open Source    │
                                                  │  (self-hosted, Docker)   │
                                                  │  + its own app database  │
                                                  └──────────────────────────┘
```

Principles:

1. **Separate service.** Metabase runs on its own host or container platform. It is never installed inside the Next.js application or deployed to Vercel.
2. **Read-only access.** Metabase connects to Supabase PostgreSQL with a dedicated role that can only `SELECT` from approved reporting objects. It never uses the `postgres` superuser or the Supabase service-role key.
3. **Curated reporting layer.** Expose reporting data through a dedicated schema (for example `reporting`) of views, not raw operational tables. This keeps personal and payroll data out of BI unless it has been explicitly approved.
4. **Separate application database.** Metabase stores its own metadata (questions, dashboards, users) in a separate PostgreSQL database, not the default embedded H2 file and not the Supabase project.

## Planned setup steps

Do these in a later phase, once the data model is confirmed with the client.

### 1. Create a read-only reporting role in Supabase

Run as a migration, with a strong generated password kept in a secrets manager:

```sql
-- Example only. Do not run during Phase 0.
create role metabase_reader with login password '<generated-secret>';

create schema if not exists reporting;
grant usage on schema reporting to metabase_reader;
grant select on all tables in schema reporting to metabase_reader;
alter default privileges in schema reporting
  grant select on tables to metabase_reader;

-- Defence in depth: make every session read-only and time-limited.
alter role metabase_reader set default_transaction_read_only = on;
alter role metabase_reader set statement_timeout = '60s';
```

Check that the role has no access to `public`, `auth`, `storage` or other schemas beyond what is intended.

> **RLS note:** row level security policies are written for application users. Either grant this role access only to views in the `reporting` schema, or write explicit policies for it. Do not give it `bypassrls`.

### 2. Run Metabase with Docker

Minimal `docker-compose.yml` sketch (hosted separately from this repository):

```yaml
# Example only. Pin a specific Metabase release tag before use.
services:
  metabase:
    image: metabase/metabase:<pinned-version>
    ports:
      - "3000:3000"
    environment:
      MB_DB_TYPE: postgres
      MB_DB_DBNAME: metabase
      MB_DB_PORT: 5432
      MB_DB_USER: metabase_app
      MB_DB_PASS: ${MB_DB_PASS}
      MB_DB_HOST: metabase-db
      MB_SITE_URL: https://bi.example.com
    depends_on:
      - metabase-db

  metabase-db:
    image: postgres:16
    environment:
      POSTGRES_DB: metabase
      POSTGRES_USER: metabase_app
      POSTGRES_PASSWORD: ${MB_DB_PASS}
    volumes:
      - metabase-db-data:/var/lib/postgresql/data

volumes:
  metabase-db-data:
```

Serve Metabase over HTTPS behind a reverse proxy, back up its application database, and keep it on a supported release.

### 3. Connect Metabase to Supabase

In Metabase, go to **Admin → Databases → Add database → PostgreSQL** and enter:

- **Host / port:** from Supabase **Connect** (the session pooler or direct connection, whichever the hosting network supports)
- **Database:** `postgres`
- **Username / password:** `metabase_reader` and its password
- **SSL:** required
- **Schemas:** limit to `reporting`

### 4. Surface reports in the MIS

Choose the approach once requirements are known:

- **Link out:** the Reports page links to Metabase dashboards. Users sign in to Metabase separately. This is the simplest option.
- **Static (signed) embedding:** available in the Open Source edition. Requires a server-side signing secret, which must never reach the browser.

Interactive embedding and the embedding SDK may require a paid Metabase plan. Check the current licensing before planning around them.

## Out of scope for Phase 0

- Installing or running Metabase
- Installing any Metabase embedding SDK
- Creating database roles, schemas or views
- Connecting Metabase to Supabase
- Adding reporting UI to the Next.js app
