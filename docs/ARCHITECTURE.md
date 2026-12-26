# Architecture

## 1. Shape of the system

```
Meptor CRM ──(manual export .xlsx / .csv)──▶  Excel Imports (wizard)
                                                │ signed upload → private storage
                                                ▼
                                   STAGING: import_batches · import_rows · import_row_issues
                                                │ parse → map columns → normalise → validate → classify
                                                ▼
                                   REVIEW (new / update / unchanged / possible duplicate / duplicate / error)
                                                │ user confirms (one database transaction)
                                                ▼
         leads · hr_service_leads · lead_snapshots · lead_stage_events · income_entries · income_payments · targets
                                                │
                                                ▼
              reporting engine (src/lib/reporting) → Dashboard · modules · Weekly / Monthly MIS · exports
```

One Next.js application, one login. Everything renders on the server; charts and tables are client
components fed with plain JSON produced by the same report builders that the exports use.

Business Development is a separate workflow in the same application and environment database:

```text
company → enquiry → follow-up/tasks → quotation → accepted quote → work order → invoice → payment/allocation
```

Its tables use the `bd_` prefix. It does not read or write recruitment CRM records. Drizzle owns all
tables and migrations in the current architecture. The Payload proof of concept was not run because
an isolated temporary PostgreSQL server could not be provisioned in this environment; see
`PAYLOAD_INTEGRATION_REPORT.md`.

## 2. Code map

| Path | Purpose |
|---|---|
| `src/db/schema.ts` | Drizzle schema (all tables) |
| `src/db/index.ts` | DB client: PGlite (`pglite:` URL) or postgres-js (`postgres://`), process-wide singleton, PGlite folder lock |
| `src/db/bootstrap.ts` | Migrations + default configuration (stages, sources, lists, settings) – idempotent |
| `src/lib/config/defaults.ts` | Default stages (from Frappe `pipeline.py`), sources & aliases, lists, settings |
| `src/lib/domain.ts` | Lead types, data types, platforms, statuses (client-safe constants) |
| `src/lib/dates.ts` · `src/lib/period.ts` | ISO-date helpers, weeks / months / FY quarters, presets, spreadsheet date parsing |
| `src/lib/imports/fields.ts` | Import field registry → template, auto-matching, mapping screen, validation |
| `src/lib/imports/parse.ts` | Safe `.xlsx` / `.csv` reading |
| `src/lib/imports/validate.ts` | Row normalisation and validation (pure) |
| `src/lib/imports/service.ts` | Staging, classification, duplicate detection, transactional commit, snapshots & stage events |
| `src/lib/reporting/engine.ts` | **The reporting rules** (pure, unit-tested) |
| `src/lib/reporting/reports.ts` | Dashboard, funnels, Weekly MIS, Monthly MIS, income summaries |
| `src/lib/reporting/exports.ts` · `src/lib/export.ts` | Excel / CSV export (formula-injection safe) |
| `src/lib/reporting/load.ts` | Loads committed data into the engine |
| `src/lib/auth.ts` · `src/lib/session.ts` · `src/lib/permissions.ts` | Better Auth, data-access layer, role → permission matrix |
| `src/lib/storage.ts` | Private storage adapter (local / Supabase), signed URLs |
| `src/app/(app)/…` | Pages (all wrapped in `<Suspense>`; Cache Components is on) |
| `src/app/api/…` | Auth handler, template, exports, rejected-row download, original file, local storage endpoint |
| `src/proxy.ts` | Optimistic redirect to `/login` (convenience only) |
| `scripts/` | migrate, create user, demo seed, env profiles |

## 3. Reporting rules (one implementation: `engine.ts`)

Ported from the Frappe engine and extended for imported data:

| Figure | Rule |
|---|---|
| Enquiries | Counted by **enquiry date**. |
| Stage milestones (Contacted, CV shared, Joining …) | **First-reach**: a lead counts in the period it *first* reached the stage **or any later stage**. Moving back never counts twice. Skipped stages count when a later one is reached. |
| History sources | `confirmed` (date exported by the CRM – e.g. *cv_shared_date*, *stage_date*), `observed` (stage changed between two imports; dated at the later import, interval kept), `baseline` (first time a lead is seen – date unknown). |
| Baseline rule | Stages a lead had already reached in its first import are **never counted as reached in a period**, unless the export gave the exact date of that stage. No dates are invented. |
| New leads | A lead whose enquiry date is after the previous import of its type is “new since last import”: its current stage is an observed event (between the enquiry date and the import date). The very first import is always a baseline. |
| Lost / not converted | Leads that moved into a *lost* stage in the period (dated events only). |
| Open pipeline, follow-ups | Snapshot of the latest imported data. Follow-ups due/overdue include **On Hold** leads (configurable), never won/lost leads (Frappe `is_followable`). |
| Weeks / FY | Week starts Monday, FY starts April, time zone Asia/Kolkata (all configurable). |
| Collected income | Sum of **payments** by **payment date**. Expected / proposed / invoiced amounts are reported separately, never as collected. |
| Outstanding | Invoiced amount − payments up to the date (per invoice, never below zero). |
| Currencies | Always separate. Combined only with a **verified** exchange rate that has a source and is effective on the report date. |
| Targets | Monthly targets for a period whose months fall in the range; quarter / year targets only where no monthly target exists; “all income” targets used for totals if present. |

Every screen shows a **data-basis note** (confirmed / observed / mixed / baseline only) so readers know how
precise the stage figures are, plus a **data freshness** badge with the latest import date.

## 4. Security

- **Authentication**: Better Auth sessions (HTTP-only cookies, 7-day expiry, prefix `mis`). No public
  sign-up (`disableSignUp`). First admin via `/setup` (needs `SETUP_TOKEN`, works only while no user exists) or `pnpm admin:create` (production). Login rate limits are stored in the database (`rate_limit`, auth role only) so they work across serverless instances
  or `pnpm admin:create`.
- **Authorisation**: every page calls `requirePage(permission)`, every server action / API route calls
  `requirePermission(permission)` (`src/lib/session.ts`). The sidebar only hides links for convenience.
  Better Auth's admin endpoints additionally require the `admin` role.
- **Organisation modules** (`src/lib/modules/`): Recruitment, HR Services and Business Development can be switched off per organisation
  at `/dashboard/admin/settings/modules` (needs `settings:manage`). One registry (`registry.ts`) defines ids, routes, permissions and
  lead types; the choice is the `modules` row of the per-organisation `settings` table (no migration; no row = everything on).
  A module is a second check next to the role: `requirePermission`/`requirePage` deny every `bd:*` permission when Business
  Development is off (the BD service wrapper enforces it too), `requireModule`/`requireModulePage` guard the lead pages, actions and
  exports, and `navFor`/`actionsForRole`/`searchTargetsForRole` take the enabled list. Off means hidden and refused (page 404, API/action 403),
  never deleted. Dashboard, MIS, imports, income, ads, reports and administration are shared and always available.
- **Roles**: Administrator (everything), MIS Manager (view, export, import, targets, value/column mappings and BD management/finance),
  Employee (assigned BD enquiries and related records only), Viewer (read-only view/export). Matrix in `src/lib/permissions.ts`, tested in `tests/validate-parse.test.ts` and
  `e2e/mis.spec.ts`.
- **Files**: private storage only; uploads use short-lived signed URLs created after a permission check and
  bound to the uploading user; original files downloadable only by import managers (audit-logged).
- **Spreadsheets**: `.xlsx`/`.csv` only (ZIP signature checked; `.xls`/`.xlsm` refused), size and row limits,
  formulas never evaluated, hidden sheets ignored. Exports neutralise formula injection.
- **Database**: Drizzle parameterised queries; RLS enabled on every table (blocks Supabase Data API access).
- **Errors**: users see plain messages; technical details only in server logs.
- **Audit log**: imports, cancellations, exports, settings, mappings, targets and user changes.
- Security headers: `X-Frame-Options: DENY`, `nosniff`, referrer and permissions policies.

## 5. Next.js 16 notes

`cacheComponents` and `partialPrefetching` are enabled (as in the original project). Consequences:
pages put session/database access inside `<Suspense>`; the sidebar shell renders outside Suspense and only
role-dependent parts stream in (avoids hydration mismatches on mobile); `middleware` is now `proxy.ts`;
`instrumentation.ts` runs migrations/defaults at server start for PGlite.

## 6. Two people changing the same record

| Record | What happens |
| --- | --- |
| Candidate, employer and HR lead, company, enquiry, work order, invoice, income record, vacancy, CV share | The form sends the version it was opened with. When the record has changed since, the save is refused with a clear message and nothing is overwritten. |
| Payments, putting money on an invoice, status steps, archive and restore | The rows are locked and checked again before they are changed. |
| Settings, branding, modules, goals, consultant budgets, ad spend, dashboard layout | The last save wins. |

A form that a page opens in a popup takes its values from that page, so it waits until the page shows the last save (`usePageDrawn` in
`src/lib/page-drawn.ts`). Without that, a quick second edit started from the old values.

## 7. Exports

Files are written while they are being sent (`src/lib/xlsx-stream.ts`): long lists are read in steps, so the size of a list does not decide
how much memory it takes, and other people are not kept waiting. A download link is not a page change: `src/lib/download.ts` shows its
progress and its errors.
