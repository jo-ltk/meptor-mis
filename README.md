# Meptor MIS

Management information system for **Meptor HR Solutions**. Meptor keeps working in its own CRM, exports
records to **Excel / CSV**, and uploads them here. The MIS checks every row, stores the data safely and
produces dashboards, the **Weekly MIS**, the **Monthly MIS** and management reports.

The MIS includes two separate workflows: the existing import/report recruitment CRM and an independent
Business Development enquiry-to-payment module. Business Development does not reuse recruitment records.

|              |                                                                                                                                                                                                                    |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Framework    | Next.js 16 (App Router, Cache Components) · React 19 · TypeScript                                                                                                                                                  |
| UI           | Official shadcn/ui (Base UI, `base-nova` style), shadcn Charts (Recharts), Data Table (TanStack Table v8), Lucide                                                                                                  |
| Data         | PostgreSQL via Drizzle ORM – Supabase in production, embedded PGlite for local development                                                                                                                         |
| Auth         | Better Auth (email + password; Better Auth public sign-up endpoint disabled; self-serve 14-day demo sign-up (own isolated org per sign-up) is on by default for testing — set `DEMO_SIGNUP=off` and redeploy to close it; roles: Administrator / MIS Manager / Employee / Viewer) |
| Files        | Private storage – Supabase Storage (signed URLs) or a private local folder                                                                                                                                         |
| Spreadsheets | ExcelJS (read/write `.xlsx`, formulas never evaluated) · PapaParse (CSV)                                                                                                                                           |
| Forms        | React Hook Form + Zod                                                                                                                                                                                              |
| Tests        | Vitest (unit + PostgreSQL integration) · Playwright (browser, uses installed Edge)                                                                                                                                 |

## Quick start (local, no Docker, no cloud account)

```bash
pnpm install
pnpm env:init                 # creates .env.local with random secrets (never committed)
pnpm db:migrate               # creates the local database in .data/pglite
pnpm admin:create --email you@example.com --name "Your Name"   # prints a temporary password
pnpm dev                      # http://localhost:3000
```

Or create the first administrator in the browser at `/setup` using the `SETUP_TOKEN` from `.env.local` (local development; remove the token afterwards).

**Going to production?** Follow `docs/PRODUCTION_CHECKLIST.md` (simple steps), `docs/DEPLOYMENT.md` (full runbook) and `docs/BACKUP_RESTORE.md`. Helpers: `pnpm env:check <file>` (audit production variables), `pnpm storage:check` (private bucket check), `pnpm storage:backup <folder>` (file backup).

### Demo environment (separate database, synthetic data)

```bash
pnpm demo:reset               # builds .data/pglite-demo from 10 synthetic weekly CRM exports
pnpm dev:demo                 # http://localhost:3001 – shows a "DEMO DATA" badge everywhere
```

The seed prints the demo sign-ins (`demo-admin@`, `demo-manager@`, `demo-viewer@example.com`).
Demo data never goes into the development or production database.

## Commands

| Command                                | What it does                                                                                |
| -------------------------------------- | ------------------------------------------------------------------------------------------- |
| `pnpm dev` / `pnpm dev:demo`           | Development server (live-dev DB on :3000 / demo DB on :3001)                                |
| `pnpm build` / `pnpm start`            | Production build / server                                                                   |
| `pnpm typecheck` · `pnpm lint`         | TypeScript and ESLint                                                                       |
| `pnpm test`                            | Unit + integration tests (in-memory PostgreSQL)                                             |
| `pnpm test:coverage`                   | Same tests with coverage report and thresholds (what CI runs)                               |
| `pnpm test:e2e`                        | Browser tests on an isolated server (:3004 by default, `E2E_PORT` to change, throw-away DB) |
| `pnpm db:generate` · `pnpm db:migrate` | Create / apply SQL migrations                                                               |
| `pnpm admin:create`                    | Create a user from the command line                                                         |
| `pnpm demo:seed` · `pnpm demo:reset`   | Fill / rebuild the demo database                                                            |

## Documentation

- [docs/USER-MANUAL.md](docs/USER-MANUAL.md) – beginner-friendly guide to every user-facing area
- [docs/samples/Meptor-MIS-simple-candidates.xlsx](docs/samples/Meptor-MIS-simple-candidates.xlsx) – a tiny three-row practice import
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) – how the pieces fit, reporting rules, security
- [docs/DATABASE.md](docs/DATABASE.md) – tables, history model, migrations
- [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md) – Business Development tables and migration ownership
- [docs/DEMO_WALKTHROUGH.md](docs/DEMO_WALKTHROUGH.md) – synthetic enquiry-to-payment walkthrough
- [docs/PAYLOAD_INTEGRATION_REPORT.md](docs/PAYLOAD_INTEGRATION_REPORT.md) – isolated PostgreSQL gate and outcome
- [docs/EXCEL-IMPORT.md](docs/EXCEL-IMPORT.md) – the import workflow, template, validation, duplicates
- [docs/LOCAL-DEVELOPMENT.md](docs/LOCAL-DEVELOPMENT.md) – setup, demo/e2e environments, troubleshooting
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) – Vercel + Supabase
- [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md) – assumptions, open questions for Meptor, and how to change stages, mappings, sources, lists and settings

The business rules were ported from the Frappe prototype in `D:\works\IT\meptor\frappe-hr`
(`apps/meptor_mis/meptor_mis/pipeline.py`, `mis/engine.py`, `mis/periods.py`), which is kept
unchanged as a reference.
