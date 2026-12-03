# Phase 2 — Multi-Tenancy Foundation Plan

**Status:** Draft for Review  
**Date:** 2026-12-03  
**Target Branch:** `feature/phase-2-multitenancy-foundation` (from updated `origin/main`)  
**Scope:** Planning & design only. No application code, migrations, or production changes are authorised until this plan is approved.

---

## 1. Existing Architecture Assessment (Verified)

- **Database & ORM:** PostgreSQL + Drizzle ORM (`src/db/schema.ts`, migrations `0000_init.sql` through `0016_client_mis.sql`).
- **Auth & Session:** Better Auth (`src/lib/auth.ts`) with `admin` and `twoFactor` plugins; `getCurrentUser()` (`src/lib/session.ts`) memoises per-request via `x-vercel-id` + cookie.
- **Database Context & RLS:** `withUserContext(userId, fn)` (`src/db/rls.ts`) signs an HS256 JWT (`app.identity_token`) verified by PostgreSQL (`drizzle/0013_verified_identity_recruitment_rls.sql`). Outside `withUserContext()`, `getUserDb()` throws and RLS fails closed.
- **Known Gaps:**
  - Recruitment-module RLS/context migration is partially pending compared to BD (`docs/audits/PHASE_1_CODE_QUALITY_REPORT.md`).
  - `settings` / `stage_definitions` / `lead_sources` / `exchange_rates` are currently global single-tenant tables.
  - List endpoints in `src/lib/business-development/service.ts` use fixed `LIMIT 200–300` caps without cursor pagination.

---

## 2. Full Database Table Inventory & Tenant Classification

| Classification | Tables (`src/db/schema.ts`) | `organisation_id` Required? | Notes |
|---|---|---|---|
| **Platform-Global (Auth)** | `user`, `session`, `account`, `verification`, `two_factor`, `rate_limit` | No (except `session` may store `active_organisation_id` nullable) | Better Auth manages global user identity. |
| **New Tenant Core** | `organisations`, `organisation_members`, `organisation_settings` | N/A (root tenant tables) | Defines tenants, memberships, and per-org config. |
| **Tenant-Owned: Recruitment & HR** | `leads`, `hr_service_leads`, `lead_snapshots`, `lead_stage_events`, `lead_sources`, `source_aliases` | **Yes (`NOT NULL`)** | Core candidate/employer/HR pipelines. |
| **Tenant-Owned: Imports** | `import_batches`, `import_rows`, `import_row_issues`, `import_mappings` | **Yes (`NOT NULL`)** | Uploaded spreadsheets and row-level errors. |
| **Tenant-Owned: Income & MIS** | `income_entries`, `income_payments`, `targets`, `consultant_budgets`, `exchange_rates`, `lookup_values`, `stage_definitions`, `stage_aliases` | **Yes (`NOT NULL`)** | Financial recognition, targets, and org-customisable stages/rates. |
| **Tenant-Owned: Business Development** | `bd_companies`, `bd_enquiries`, `bd_follow_ups`, `bd_followup_tasks`, `bd_quotations`, `bd_quotation_items`, `bd_work_orders`, `bd_invoices`, `bd_payments`, `bd_payment_allocations`, `bd_service_types`, `bd_lead_sources` | **Yes (`NOT NULL`)** | Full BD CRM, quoting, invoicing, and payment allocation. |
| **Tenant-Owned: BD History** | `bd_company_history`, `bd_enquiry_history`, `bd_quotation_history`, `bd_work_history` | **Yes (`NOT NULL`)** | Audit history for BD entities. |
| **Audit / Operational** | `audit_logs` | **Yes (nullable for platform events)** | Records `organisation_id` for all tenant actions. |
| **Config (Split)** | `settings` | **Split** | Global platform settings stay global; tenant settings move to `organisation_settings`. |

---

## 3. Proposed Organisation Schema

1. **`organisations`**:
   - `id` (uuid/text PK), `name` (text, not null), `slug` (text, unique, not null), `status` (`active` | `suspended` | `archived`), `plan` (text), `region` (text), `created_at`, `updated_at`.
2. **`organisation_members`**:
   - `id` (uuid/text PK), `organisation_id` (FK -> `organisations.id`, onDelete cascade), `user_id` (FK -> `user.id`, onDelete cascade), `role` (`admin` | `manager` | `employee` | `viewer`), `is_default` (boolean), `created_at`.
   - Unique index on `(organisation_id, user_id)`.
3. **`organisation_settings`**:
   - `id` (uuid/text PK), `organisation_id` (FK -> `organisations.id`, unique), `currency`, `fiscal_year_start`, `data_mode`, `ai_enabled`, `updated_at`.

---

## 4. Authentication, Membership & Active Organisation Resolution

- **Global Identity:** Users sign in once via Better Auth (`user` table).
- **Membership & Roles:** `organisation_members` maps `user_id` <-> `organisation_id` with an org-specific `role`. A user may belong to multiple organisations with different roles in each.
- **Active Organisation Resolution (Never Trust Client Input):**
  - The active `organisation_id` is stored on the server-side `session` (or resolved from `organisation_members` where `is_default = true`).
  - Switching organisations calls a validated server action/API that checks `organisation_members` before updating `session.active_organisation_id`.
  - Browser-supplied `organisation_id` headers/params are **never** trusted without membership verification.

---

## 5. PostgreSQL RLS Architecture

- **Token Extension:** Extend `createIdentityToken(userId, orgId)` in `src/db/rls.ts` to include `org_id` in the HS256 JWT claims.
- **PostgreSQL Verification:** Update `app_verified_claims()` to extract `org_id` alongside `sub` (`user_id`), and verify active membership in `organisation_members`.
- **Policy Coverage:** Every tenant-owned table must have `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY` with policies for:
  - `SELECT`: `organisation_id = app_current_org_id()`
  - `INSERT`: `WITH CHECK (organisation_id = app_current_org_id())`
  - `UPDATE`: `USING (organisation_id = app_current_org_id()) WITH CHECK (organisation_id = app_current_org_id())`
  - `DELETE`: `USING (organisation_id = app_current_org_id())`
- **Connection Pooling & Jobs:** Transaction-local `set_config('app.identity_token', ..., true)` remains compatible with Supabase transaction pooling. Background jobs/cron must explicitly resolve and pass `(systemUserId, orgId)` per tenant iteration.

---

## 6. Existing Data Migration Strategy (Meptor Original Org)

1. **Additive Migration:** Create `organisations`, `organisation_members`, `organisation_settings`; add nullable `organisation_id` columns to all tenant-owned tables.
2. **Backfill:** Insert the original Meptor organisation (`slug: 'meptor'`), link all existing `user` rows into `organisation_members` preserving their current roles, and `UPDATE` all existing tenant rows to set `organisation_id = <meptor_org_id>`.
3. **Constraints & Indexes:** Add `NOT NULL` constraints, foreign keys to `organisations(id)`, and composite indexes `(organisation_id, ...)` on all tenant-owned tables.
4. **Enable RLS:** Apply `SELECT/INSERT/UPDATE/DELETE` RLS policies and `FORCE ROW LEVEL SECURITY`.
5. **Validation & Rollback:** Run row-count parity checks (`COUNT(*) WHERE organisation_id IS NULL = 0`). Keep a pre-migration `pg_dump` snapshot; rollback drops new RLS policies/columns if needed before `NOT NULL` cutover.

---

## 7. Affected Modules & Files

- **DB & RLS:** `src/db/schema.ts`, `src/db/rls.ts`, `src/db/index.ts`, `drizzle/0017_*.sql+`.
- **Auth & Session:** `src/lib/auth.ts`, `src/lib/session.ts`, `src/lib/permissions.ts`.
- **Services & APIs:** `src/lib/business-development/service.ts`, `src/lib/reporting/load.ts`, `src/lib/settings.ts`, `src/app/api/exports/[report]/route.ts`, `src/app/api/assistant/route.ts`, `src/app/api/storage/**`, `src/app/api/imports/**`.

---

## 8. Implementation Milestones & Test Plan

- **M2.1:** Schema & additive migrations (`organisations`, `organisation_members`, `organisation_settings`, nullable `organisation_id`).
- **M2.2:** `withUserContext(userId, orgId)` + JWT `org_id` claim + `session.active_organisation_id` resolution.
- **M2.3:** Meptor data backfill script + `NOT NULL` / FK / index enforcement.
- **M2.4:** RLS policies (`SELECT/INSERT/UPDATE/DELETE`) + cross-tenant isolation test suite.
- **Test Cases Required:**
  - **Unit:** `withUserContext` rejects missing/conflicting `orgId`; cache keys include `orgId`.
  - **PostgreSQL (`test:pg`):** Org A user cannot `SELECT`, `INSERT`, `UPDATE`, or `DELETE` Org B rows on any tenant table; missing `org_id` claim fails closed.
  - **E2E (`test:e2e:pg`):** Multi-org user switches orgs and sees isolated data.

---

## 9. Unresolved Questions & Risks

1. **Subdomain vs. Path/Session Org Routing:** Decide whether SaaS uses session-based org switching only or `<slug>.meptor.com` subdomains.
2. **Recruitment RLS Parity:** Recruitment tables must be brought to full RLS parity with BD during Phase 4.
3. **Cache Isolation:** `unstable_cache` / `src/lib/settings.ts` keys must include `organisation_id` to prevent cross-tenant cache poisoning.

---

## 10. M2.1 Implementation Record

- **Branch:** `feature/phase-2a-organisation-schema` (from `main` @ `ae15cb8`)
- **Migration:** `drizzle/0017_organisation_foundation.sql`
- **New Tables:**
  - `organisations` (`id` uuid PK, `name`, `slug` unique, `status` default `'active'`, `plan` default `'free'`, `region`, `created_at`, `updated_at`; indexes `organisations_slug_unique`, `organisations_status_idx`)
  - `organisation_members` (`id` uuid PK, `organisation_id` FK -> `organisations.id` cascade, `user_id` FK -> `user.id` cascade, `role` default `'viewer'`, `is_default` default `false`, `created_at`, `updated_at`; indexes `organisation_members_org_user_unique`, `organisation_members_user_idx`)
  - `organisation_settings` (`id` uuid PK, `organisation_id` FK -> `organisations.id` cascade, `currency` default `'INR'`, `fiscal_year_start` default `4`, `data_mode` default `'live'`, `ai_enabled` default `true`, `updated_at`; index `organisation_settings_org_unique`)
- **Affected Tenant-Owned Tables (35):** `stage_definitions`, `stage_aliases`, `lead_sources`, `source_aliases`, `lookup_values`, `exchange_rates`, `import_mappings`, `import_batches`, `import_rows`, `import_row_issues`, `leads`, `hr_service_leads`, `lead_snapshots`, `lead_stage_events`, `income_entries`, `income_payments`, `targets`, `consultant_budgets`, `audit_logs`, `bd_companies`, `bd_service_types`, `bd_lead_sources`, `bd_enquiries`, `bd_follow_ups`, `bd_followup_tasks`, `bd_quotations`, `bd_quotation_items`, `bd_company_history`, `bd_enquiry_history`, `bd_quotation_history`, `bd_work_orders`, `bd_work_history`, `bd_invoices`, `bd_payments`, `bd_payment_allocations` — each with nullable `organisation_id` (`uuid` FK -> `organisations.id`, `ON DELETE CASCADE` or `ON DELETE SET NULL` for `audit_logs`) and `<table>_org_idx` btree index.
- **Global Tables Unchanged:** `user`, `session`, `account`, `verification`, `two_factor`, `rate_limit`, `settings`.
- **Verification:** `pnpm typecheck`, `pnpm lint`, `pnpm test` (346/346), `pnpm test:pg` (133/133 including 6 new M2.1 PostgreSQL tests).
- **Known Limitations & Remaining Work:** `organisation_id` is nullable and RLS is not yet enabled on the new organisation tables; M2.2 (`withUserContext` + `org_id` JWT claim), M2.3 (Meptor backfill + `NOT NULL`), and M2.4 (RLS policies) remain.

---

## 11. M2.2 Implementation Record

- **Status:** Implemented (PR pending review)
- **Branch:** `feature/phase-2b-organisation-context` (from `main` @ `4d811d3`)
- **Migration:** `drizzle/0018_session_active_org.sql` (adds nullable `session.active_organisation_id` FK -> `organisations.id` `ON DELETE SET NULL` + `session_active_org_idx`)
- **Session & Membership Validation:**
  - `src/lib/organisation-context.ts`: `validateOrganisationMembership`, `resolveActiveOrganisation`, `switchActiveOrganisation` (server-side membership validation against `organisation_members` + `organisations.status = 'active'`; never trusts client-supplied `organisation_id`), and `withOrganisationContext`.
  - `src/lib/session.ts`: `CurrentUser` includes `activeOrganisationId` resolved from `session.session`.
- **JWT & Transaction Context:**
  - `src/db/rls.ts`: `withUserContext` overloaded to accept `(userId, orgId, fn)`, signing `org_id` into `app.identity_token` (HS256) and setting it transaction-locally (`set_config(..., true)`). `getCurrentOrgId()` exposes the active org in `AsyncLocalStorage`.
- **Cache Isolation:**
  - `src/lib/settings.ts`: `getCachedSettings` and `getCachedDataMode` include `getCurrentOrgId() ?? "global"` in `unstable_cache` keys and tags.
- **Verification:** `pnpm typecheck`, `pnpm lint`, `pnpm test` (346/346), `pnpm test:pg` (137/137 including 4 new M2.2 PostgreSQL security tests), `pnpm build` (51/51 static pages).
- **Remaining Risks:** PostgreSQL RLS policies (`M2.4`) and existing data backfill (`M2.3`) are not yet applied; full multi-tenant isolation is not complete until M2.3 and M2.4 land.

---

## 12. M2.3 Implementation Record

- **Status:** Implemented & verified
- **Branch:** `feature/phase-2c-organisation-backfill` (from `main` @ `f350d45`)
- **Migration:** `drizzle/0019_organisation_backfill.sql` (107 statements)
- **Original Organisation:** Deterministic ID `00000000-0000-4000-8000-000000000001` (`slug: 'meptor'`, `name: 'Meptor'`, `status: 'active'`, `plan: 'enterprise'`), with `organisation_settings` provisioned and all existing `user` rows linked in `organisation_members` (`is_default: true`, preserving `user.role`).
- **Backfill & Constraints:**
  - All 35 tenant-owned tables backfilled (`UPDATE ... WHERE organisation_id IS NULL`).
  - All 34 business tenant-owned tables enforce `organisation_id NOT NULL` (with phased `DEFAULT '00000000-0000-4000-8000-000000000001'` until Phase 5 explicit org-scoped writes). `audit_logs.organisation_id` remains nullable for platform-level events.
- **Verification:** `pnpm typecheck` passed; `pnpm test:pg` **140/140 passed** (including 3 new tests in `tests/pg/m23-organisation-backfill.pg.test.ts`).

---

## 13. M2.4 Implementation Record

- **Status:** Implemented & verified (PR pending review)
- **Branch:** `feature/phase-2d-tenant-rls` (from `main` @ `f7c89e3`)
- **Migration:** `drizzle/0020_tenant_rls_isolation.sql` (78 statements)
- **PostgreSQL Verification Function:** `public.app_current_org_id()` (`SECURITY DEFINER`, `STABLE`, `SET search_path = public`) extracts `org_id` from `app_verified_claims()`, verifies active membership in `organisation_members` + `organisations.status = 'active'`, and has `REVOKE ALL ... FROM PUBLIC` + `GRANT EXECUTE ... TO meptor_app`. Phased fallback to original Meptor org `00000000-0000-4000-8000-000000000001` remains when `org_id` is omitted by legacy 2-arg `withUserContext(userId, fn)` callers (~30 call sites across `src/app/` and `src/lib/`).
- **RLS Coverage:** `ENABLE ROW LEVEL SECURITY` + `AS RESTRICTIVE` `<table>_tenant_isolation` policy (`FOR ALL USING / WITH CHECK (organisation_id = public.app_current_org_id())`) applied to all **35 tenant-owned tables**, plus `ENABLE ROW LEVEL SECURITY` and member-scoped `SELECT` policies on `organisations`, `organisation_members`, and `organisation_settings`. (`FORCE ROW LEVEL SECURITY` is intentionally omitted so `meptor_migrator` owner-level migrations/seeds/rehearsal continue to operate without `app.identity_token`, while `meptor_app` has no `BYPASSRLS`.)
- **Verification:**
  - `pnpm typecheck`: passed.
  - `pnpm lint`: passed.
  - `pnpm test`: **346/346 passed**.
  - `pnpm test:pg`: **144/144 passed** (including 4 cross-tenant RLS tests in `tests/pg/m24-tenant-rls.pg.test.ts` under restricted `meptor_app` role).
  - `pnpm build`: passed (51/51 static pages).
- **Remaining Risks:** Phased `DEFAULT '00000000-0000-4000-8000-000000000001'` (including `audit_logs`) and `app_current_org_id()` fallback remain until Phase 5 module-level integration passes explicit `organisationId` on all writes and `withUserContext(userId, orgId, fn)` on all requests.

---

## 14. Phase 3 + Phase 5 Tenant Module Integration Record

- **Branch:** `feature/phase-3-tenant-module-integration` (from `main` @ `613cbb2`)
- **Migration:** `drizzle/0021_remove_org_fallback_and_defaults.sql` (39 statements)
  - Removed the temporary `'00000000-0000-4000-8000-000000000001'` fallback from `public.app_current_org_id()` (now fails closed with `NULL` when `org_id` is missing/invalid).
  - Dropped temporary hardcoded `organisation_id` `DEFAULT`s on all 35 tenant-owned tables.
  - Added `public.app_resolve_user_org(p_user_id text, p_org_id uuid DEFAULT NULL)` (`SECURITY DEFINER`, `STABLE`, `REVOKE ALL FROM PUBLIC`, `GRANT EXECUTE TO meptor_app`) for pre-token membership resolution.
- **Call-Site Migration:** Migrated all 28 `src/lib/` and `src/app/` `withUserContext(userId, fn)` call sites to `withActiveOrganisationContext(userId, activeOrganisationId, fn)` (zero legacy 2-argument call sites remain in `src/`).
- **Explicit `organisationId` Writes:** Updated `src/db/bootstrap.ts`, `src/lib/audit.ts`, `src/lib/business-development/service.ts`, `src/app/(app)/candidate-actions.ts`, `src/app/(app)/leads-actions.ts`, and `src/app/(app)/income/actions.ts` to pass `getCurrentOrgId()!` explicitly.
- **Verification:** `pnpm typecheck` passed; `pnpm lint` passed; `pnpm build` passed (51/51 static pages). Legacy test fixtures in `tests/` and `tests/pg/` that insert raw SQL without `organisation_id` or `organisation_members` are being updated incrementally.


## Phase 4 Update — Onboarding, Switching, RBAC & Invitations

- Added `src/lib/organisation-permissions.ts` with `requireOrganisationPermission()` and `requireOrganisationPage()` scoped to `organisation_members.role`.
- Added `listUserOrganisations()` and `createOrganisationForUser()` in `src/lib/organisation-context.ts`.
- Added `organisation_invitations` table (`drizzle/0022_organisation_invitations.sql`) with SHA-256 token hashing, 7-day expiry, email-match enforcement, and RLS.
- Added `/onboarding`, `/admin/organisation`, `/invitations/accept`, and `OrganisationSwitcher` in `src/app/(app)/layout.tsx`.


## Phase 6 Update — Platform Admin & Integrations

- Added `organisation_integrations` table (`drizzle/0023_organisation_integrations.sql`) with PostgreSQL RLS (`public.app_current_org_id()`).
- Added `requirePlatformAdmin()` in `src/lib/platform-admin.ts` and AES-256-GCM secret encryption in `src/lib/integrations.ts`.
