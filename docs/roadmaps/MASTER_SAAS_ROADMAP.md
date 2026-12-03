# Meptor MIS — Master SaaS Roadmap

**Status:** Draft for Review  
**Date:** 2026-12-03  
**Target:** Transform Meptor MIS from a single-company Next.js + PostgreSQL application into a multi-tenant, subscription-based SaaS platform.

---

## 1. Overall SaaS Architecture

### Current Baseline (Verified)
- **Framework:** Next.js 16 (App Router, Turbopack, Cache Components), React, TypeScript, `@ui-sdk/react` + Tailwind.
- **Database:** PostgreSQL (Supabase in production/staging; PGlite for local dev/unit tests) with Drizzle ORM (`src/db/schema.ts`, 17 migrations `0000`–`0016`).
- **Authentication:** Better Auth (`src/lib/auth.ts`) with `admin` and `twoFactor` plugins, email/password (public sign-up disabled), PostgreSQL `session` table, and per-request memoised `getCurrentUser()` (`src/lib/session.ts`).
- **Tenant Isolation Foundation:** `withUserContext(userId, fn)` (`src/db/rls.ts`) signs a short-lived HS256 JWT (`app.identity_token`) verified in PostgreSQL (`drizzle/0013_verified_identity_recruitment_rls.sql`), setting transaction-local `statement_timeout` (25s) and `idle_in_transaction_session_timeout` (30s) for transaction-pooler compatibility.
- **Core Modules:** Recruitment (`leads`, `hr_service_leads`, `lead_snapshots`, `lead_stage_events`), Imports (`import_batches`, `import_rows`, `import_row_issues`, `import_mappings`), Income/MIS (`income_entries`, `income_payments`, `targets`, `consultant_budgets`, `exchange_rates`), Business Development (`bd_companies`, `bd_enquiries`, `bd_follow_ups`, `bd_followup_tasks`, `bd_quotations`, `bd_quotation_items`, `bd_work_orders`, `bd_invoices`, `bd_payments`, `bd_payment_allocations`, and `*_history` tables), Exports (`/api/exports/[report]`), AI Assistant (`/api/assistant`), Storage (`/api/storage/local`, `/api/storage/upload`).

### Target Multi-Tenant SaaS Architecture
- **Tenancy Model:** Shared database, shared schema with strict `organisation_id` row-level isolation enforced by PostgreSQL RLS.
- **Identity vs. Membership:** Better Auth `user`, `session`, `account`, `verification`, `two_factor` remain global. Authorisation becomes organisation-scoped via `organisation_members` and an active `organisation_id` bound to the session/request and signed into `app.identity_token`.
- **Cross-Cutting Governance:** Cairn (`cairn-framework/cairn`) used across all phases for architecture memory, module contracts, dependency tracking, and drift detection (never as a substitute for tests or security testing).

---

## 2. Nine-Phase SaaS Roadmap

| Phase | Name | Primary Objective | Key Dependencies |
|---|---|---|---|
| **1** | **Code Quality & Performance** | Stabilise pools, SQL-level BD filtering, export transaction release, k6/E2E gates. | Baseline `main` (PR #3) |
| **2** | **Multi-Tenancy Architecture & Organisation Foundation** | Introduce `organisations`, `organisation_members`, `organisation_settings`; classify all 38+ tables; design `organisation_id` schema & migration strategy. | Phase 1 |
| **3** | **Authentication, Organisation Membership & Roles** | Org-scoped RBAC, multi-org membership, active org resolution, org switcher, invitation/onboarding flows. | Phase 2 |
| **4** | **PostgreSQL RLS, Tenant Isolation & Existing Data Migration** | Extend `withUserContext` + JWT claims with `org_id`; deploy RLS (`SELECT/INSERT/UPDATE/DELETE`) on all tenant tables; backfill Meptor org; enforce `NOT NULL`. | Phase 2, Phase 3 |
| **5** | **Recruitment, HR & Business Development Tenant Integration** | Scope all Recruitment, HR, Imports, Income/MIS, BD, and Reporting queries/caches to active `organisation_id`; replace fixed 200–300 row caps with cursor pagination. | Phase 4 |
| **6** | **Organisation Settings, Files, AI & Third-Party Integrations** | Per-org `settings`, `stage_definitions`, `lead_sources`, `exchange_rates`; org-prefixed storage keys; org-scoped AI Assistant context; per-org ad/email credentials. | Phase 4, Phase 5 |
| **7** | **Subscription Plans, Billing & SaaS Administration** | Separate SaaS billing tables (`plans`, `subscriptions`, `tenant_invoices`), usage metering, Stripe integration, platform super-admin console. | Phase 3, Phase 6 |
| **8** | **Production Infrastructure, Performance, Observability & Deployment** | Multi-tenant connection pooling, Sentry org-tagging, structured audit logs, k6 multi-tenant load tests, zero-downtime migration runbooks. | Phase 5, Phase 6, Phase 7 |
| **9** | **Independent Security Assessment & Authorised Penetration Testing** | Full-scope SAST, DAST, API/BOLA, PostgreSQL RLS isolation, file/export, and AI data-isolation testing in isolated environments. | Phase 8 (or pre-GA) |

> **Dependency Note:** Phases 2–4 form the **Tenant Foundation Core** and must execute sequentially before module-level integration (Phases 5–6) to prevent unisolated multi-tenant code from reaching production.

---

## 3. Main Milestones & Acceptance Criteria

- **M1 (Phase 1 Merge):** PR #3 merged to `main`; 346 unit, 127 pg, 34 E2E, and 162/162 k6 checks green.
- **M2 (Phase 2–4 Core):** `organisations` schema live; `withUserContext(userId, orgId)` verified; 100% of tenant-owned tables have `organisation_id NOT NULL` + RLS; existing Meptor data backfilled with zero data loss; cross-tenant pg integration tests pass.
- **M3 (Phase 5–6 Modules):** All Recruitment, HR, BD, Imports, Exports, Storage, and AI routes enforce active org; cache keys include `organisation_id`.
- **M4 (Phase 7–8 SaaS Ops):** Subscription lifecycle, metering, and observability live; k6 multi-tenant p95 < 5s.
- **M5 (Phase 9 Security Sign-Off):** Zero Critical/High open findings; remediation and retesting documented in `docs/security/PHASE_9_SECURITY_ASSESSMENT_PLAN.md`.

---

## 4. Cairn Architecture Governance (Cross-Cutting)

Cairn (`cairn-framework/cairn`) is an **architecture memory and drift-detection framework** for AI coding agents—not a security or penetration-testing tool.

- **Adoption Plan:**
  - **Bootstrap:** Run `cairn init --from-code` after Phase 1 merge to capture the baseline module graph (`src/db`, `src/lib/auth`, `src/lib/business-development`, `src/lib/reporting`, `src/app/api`).
  - **Contracts & Decisions:** Document module boundaries (e.g., all DB access must go through `withUserContext` / `getUserDb()`, never raw `getDb()` outside auth/bootstrap) and ADRs in Cairn.
  - **Drift Detection:** Run `cairn scan --strict` and `cairn lint` in CI; evaluate `cairn hook all` (structural, interface, tension) for pre-commit/CI gates.
  - **Compatibility & Risks:** Verify Cairn's TypeScript/Next.js App Router parser compatibility on a feature branch before enabling blocking hooks; ensure Cairn never replaces Vitest, `test:pg`, Playwright, or Phase 9 security testing.

---

## 5. Release Strategy & Quality Gates

1. **Branching:** `main` (production), `staging` (pre-release), `feature/phase-N-*` (short-lived feature branches).
2. **Every PR Gate:** `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm test:pg` (disposable DB with restricted roles), `cairn scan --strict` (once adopted).
3. **Pre-Release Gate:** Production-mode `pnpm test:e2e:pg`, `pnpm test:e2e:staging`, k6 load suite.
4. **GA Gate:** Phase 9 independent security assessment sign-off.


## Phase 4 — Organisation Onboarding, Management, Switching & RBAC

Implemented on `feature/phase-4-org-onboarding-access`:

- **Organisation Onboarding**: `/onboarding` and `POST /api/organisations` atomically create the organisation, assign the creator as `owner`, create default `organisation_settings`, and activate the organisation on the session.
- **Organisation Switching**: `OrganisationSwitcher` in the sidebar and `POST /api/organisations/switch` validate active membership and organisation status via `switchActiveOrganisation()`, update `session.activeOrganisationId`, and revalidate layout caches.
- **Organisation-Scoped RBAC**: `src/lib/organisation-permissions.ts` defines `ORG_ROLES` (`owner`, `admin`, `manager`, `employee`, `viewer`), `ORG_PERMISSIONS`, `canOrg()`, `requireOrganisationPermission()`, and `requireOrganisationPage()`.
- **Organisation Management & Invitations**: `/admin/organisation`, `/invitations/accept`, and `/api/organisations/current/*` endpoints support updating organisation details/settings, managing member roles (protecting the last owner), removing members, and creating/revoking/accepting hashed expiring invitations (with Resend email delivery when configured).
- **Database Migration**: `drizzle/0022_organisation_invitations.sql` adds `organisation_invitations` with RLS enabled.


## Phase 6 — SaaS Platform Administration & Tenant-Aware Integrations

Implemented on `feature/phase-6-platform-admin-integrations`:

- **Platform Administration**: `src/lib/platform-admin.ts`, `/admin/platform`, and `/api/platform/organisations/*` provide platform-level organisation listing and activation/suspension, strictly separated from organisation-scoped `owner`/`admin` roles and audited.
- **Tenant-Aware Integrations**: `drizzle/0023_organisation_integrations.sql` (with RLS), `src/lib/integrations.ts` (AES-256-GCM encrypted secrets at rest, masked hints only), `/admin/integrations`, and `/api/organisations/current/integrations/*`.
