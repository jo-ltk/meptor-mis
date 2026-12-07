# Phase 9.6 — Role-Based Access Control & Authorisation

**Two layers.** Global `user.role` (`admin/manager/employee/viewer`, Better Auth; `isRole`→`viewer` fallback) + **per-organisation `organisation_members.role`** (`owner/admin/manager/employee/viewer`, `canOrg`, `ORG_GRANTS`). **Platform admin separate** (`user.role='admin'`+`PLATFORM_ADMIN_EMAILS`+`platform_admins`, `requirePlatformAdmin`, `app_platform_*`; org owner/admin NOT auto platform-admin). Roles evaluated server-side per-org, never from client. 

## Permission sources
- `src/lib/permissions.ts` `can()`, `PERMISSIONS`, `GRANTS` (global): admin=all; manager=reports/export/imports/targets/mappings/bd*; employee=`bd:view`+`bd:assigned:write`; viewer=`reports:view`+`reports:export`+`bd:view`. 
- `src/lib/organisation-permissions.ts` `canOrg`, `ORG_PERMISSIONS`, `ORG_GRANTS`, `requireOrganisationPermission`, `requireOrganisationPage`. owner=all (incl `org:delete`,`org:members:manage`,`org:invitations:manage`,`org:settings:manage`); admin=all but not `org:delete`; manager/viewer/employee subsets. 
- `requirePermission`,`requirePage`,`SessionEndedError→401`,`PermissionError→403`,`friendlyError`. `withActiveOrganisationContext`/`withOrganisationContext` membership + `app_current_org_id`. 
- **DB RLS** independently enforces org + `app_user_role`. 

## Permission matrix (summary; full app `tests/permissions`,`organisation-access`,`e2e` Viewer test,`pg-auth-roles`)
Legend: A=allowed, D=denied, —=n/a. Unauth=proxy 401 + 401. 
| Capability | Platform admin | Global DB admin (`meptor_migrator`, not app) | Org owner | Org admin | Recruitment (org manager/`manager`) | HR user | Business Development (`employee`/manager) | Finance (org manager+`bd:finance`) | Read-only viewer | Unauthenticated |
|---|---|---|---|---|---|---|---|---|---|---|
| Platform admin pages/API `/api/platform/*` | **A** | D (not platform admin) | D | D | D | D | D | D | D | **D 401** |
| Subscription mgmt `GET` `/api/organisations/current/billing/subscription` | (org member) A | — | A | A | A(member) | A(member) | A(member) | A(member) | A(member) | D 401 |
| **Subscription mgmt `POST` create/cancel** | **org-member currently A — P9-RBAC-BILLING-001; intended owner/admin only** | — | **owner/admin only (403 others)** | **owner/admin only** | D | D | D | D | D | D | D 401 |
| Platform subscription/org status `/api/platform/organisations/[id]/status`,`/api/platform/billing/*` | **A** (`app_platform_*`, active/suspended only, audit) | D | D | D | D | D | D | D | D | D |
| **Organisation status change** | platform-admin **A** (active/suspended) | — | D (not platform) | D | D | D | D | D | D | D |
| **Invoice mgmt (BD `/api/business-development/invoices`, `invoices`,`payments`)** | org member w/ `bd:finance`+ | — | A | A | A(manager) | A(manager) | A(`bd:finance`) | **A** | D | D |
| **Billing invoices (org `billing_invoices`, platform `/api/platform/billing/invoices`)** | org own; platform-admin cross-org read | — | org own A | org own A | org own A | org own A | org own A | org own A | org own read | D |
| **User invitations `/api/organisations/current/invitations*`** | `org:invitations:manage` | — | **A** | **A** | D | D | D | D | D | D |
| **Role assignments (org `organisation_members.role`, `/members`, user `user.role` admin plugin)** | org `org:members:manage` own; platform `role=admin` separate; `app_platform_*` no role-write | D app role (meptor_app can't set role) | **A** own org | **A** own org | D | D | D | D | D | D |
| **Business Development read `/api/business-development/*`, `bd_*`** | `bd:view`+ member | — | A | A | A | A | **A** (`app_is_employee` assigned-only; `app_assigned_*`) | A(`bd:finance`/`bd:view`) | A(`bd:view`) | D |
| **Business Development write `bd:manage`/`bd:assigned:write`/`bd:finance`/`bd:reopen`/`bd:settings`** | ... | — | A | A | A(manager) | A(manager) | assigned-only employee `bd:assigned:write` | `bd:finance` | **D** viewer | D |
| **Financial records (`income_entries`,`bd_payments`,`bd_invoices`,`bd_payment_allocations`,`billing_*`)** | ... | — | A | A | A(manager+`bd:finance`) | A(manager+`bd:finance`) | `bd:finance` | **A** | read (`reports:export`/`bd:view`), no write | D |
| **Recruitment records (`leads`,`hr_service_leads`,`stage_*`,`income`,`targets`)** | `app_reads_all`/`app_is_staff` | — | A | A | **A** | **A** | **D (app_is_employee no recruitment; RLS)** | A(manager) | read | D |
| **Imports `/api/imports*`,`PUT /api/storage/upload`, imports actions** | `imports:manage` member | — | A | A | **A(manager)** | **A(manager)** | D(employee no `imports:manage`) | A(manager) | **D** (viewer no `imports:manage`; e2e) | D |
| **Exports `/api/exports/[report]`, rejected CSV, CV/PDF** | `reports:export` member | — | A | A | A | A | (BD exports `bd`) | A | A(`reports:export`+`bd:view`) | D |
| **Cross-org read/write any object** | only `app_platform_*` reads (platform-admin) + `app_webhook_*` (webhook, trusted refs); no app cross-tenant write | migrator owner outside app; no app role | **D** (RLS) | **D** | **D** | **D** | **D** | **D** | **D** | **D** |

## Special-attention areas
- **Platform administration:** `requirePlatformAdmin`, `app_platform_*`, `platform_admins`, `app_platform_admin_assert`, no PUBLIC, no app self-insert, no org→platform, **A-05 P9-DB-PUBLIC-EXEC remediation for helpers**. `/api/platform/organisations/[id]/status` `active|suspended` + audit; no `org:delete` for platform; **P9-DB-001 billing_events** not platform path. **A-05 residual accepted.** 
- **Subscription management:** org `organisationId` server-set from membership (not caller); `app_webhook_*` trusted refs; **BUT P9-RBAC-BILLING-001 (see below).** Platform billing plans `app_platform_*`. 
- **Invoice management:** org-scoped RLS `organisation_id=app_current_org_id` + `app_assigned_*`; `app_webhook_apply_payment_captured` org-match + amount/currency + no invoice-ownership-change + not paid-without-verified; BD `app_invoice_has_allocations`. 
- **Organisation status changes:** only `app_platform_set_organisation_status` (`active/suspended` + `FOR UPDATE` + audit); `app_current_org_id` inactive→no access. 
- **User invitations:** `org:invitations:manage`, `app_org_accept_invitation`, email-match, role-restricted, expiry/revocation. 
- **Role assignments:** org role from `organisation_members`; `app_user_role` DB; no token role claim; meptor_app can't `update user.role`; `app_platform_admin_ensure_self` `role='admin'`. 
- **Business Development / Financial / Recruitment / Imports & exports:** `canOrg`, RLS, `app_is_employee` assigned, `app_assigned_*`, `app_invoice_has_allocations`, `safeCell`, org-scoped, membership. 

## **Confirmed: P9-RBAC-BILLING-001 — subscription create/cancel not restricted to owner/admin (High)**
**Affected:** `POST /api/organisations/current/billing/subscription` (`src/app/api/organisations/current/billing/subscription/route.ts`), `createSubscription`/`cancelSubscription` (`src/lib/billing/subscriptions.ts`), `organisation_subscriptions` RLS. 
**Category:** OWASP API5:2023 Broken Function-Level Authorization / API1 BOLA (intra-tenant); WSTG-ATHZ-02/03; ASVS V4. 
**Reproduction (real, disposable `meptor_mis_test`, authorised local app, dedicated test user, test-mode):** created org; added caller as **`organisation_members.role='viewer'`**; switched active org; `POST /api/organisations/current/billing/subscription {"action":"cancel","cancelAtPeriodEnd":false}` → **no 403**; reached `cancelSubscription`; result `500 {"error":"No active subscription found"}` only because no active subscription; `POST {planCode,...}` would reach `createSubscription`; `organisationId` in body ignored (server uses `membership.organisationId`). 
**Actual observed result:** org `viewer` (and any member; `manager`/`employee` not blocked by code) can invoke billing mutation. **Expected secure result:** only org `owner`/`admin` (or platform-admin) can create/cancel subscription; others 403. **Not** cross-tenant (membership + `organisationId` server-set + `app_current_org_id` + org-scoped RLS prevent org A touching org B); intra-tenant role escalation. 
**Root cause:** route checks `getCurrentUser`+`resolveActiveOrganisation` but not `canOrg(membership.role, org-owner/admin)`; service validates *membership* not org role; `organisation_subscriptions` policy checks `organisation_id=app_current_org_id()`, not role. Docstring claims owners/admins only. 
**Impact:** a low-privilege member can cancel org subscription (service disruption / billing change) and trigger provider cancellation; create subscription / spend. (Test-mode; no live Razorpay; no real money in this test.) 
**Evidence:** code + live reproduction; `scripts/security/remediation-subscription-role-check.md`. 
**Remediation:** add `canOrg(membership.role, ...owner/admin...)` → 403 in POST; defence-in-depth in `createSubscription`/`cancelSubscription`; restrictive RLS for `organisation_subscriptions` INSERT/UPDATE/DELETE requiring owner/admin org role. Minimal patch applied (Phase-8 edits preserved); `scripts/security/remediation-subscription-role-check.md`; defense-in-depth SQL not auto-applied. 
**Verification status:** Confirmed vulnerability; **FIXED**: `canOrg(membership.role,'org:members:manage')`?403 applied to `route.ts`; retested org-viewer?403 + typecheck0/379/188/build0; defense-in-depth SQL in `scripts/security/remediation-subscription-role-check.md`. 
## Other DB-layer RBAC notes
P9-DB-PUBLIC-EXEC (Low, verified remediation); P9-DB-001/003/004 (billing tables RLS; verified SQL); P9-INFO-SESSION-TOKEN; A-05 accepted. 
## Backend enforcement, not just UI
Hidden button != security; every API/action re-checks; manual constructed requests still rejected. 
