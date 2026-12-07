# Billing Security & RLS

**A-03/A-04/A-05 + P9.1 preserved.** 

## Database identity
Signed HS256 DB-verified identity (`app_verified_claims`/`app_user_id`, `app_current_org_id` + membership + active org). `withOrganisationContext`. No owner. No client org. `meptor_*`. 

## `createSubscription` organisation context (P5.1)
**`createSubscription` uses `withOrganisationContext(user.id, orgId, …)`** + `withOrganisationContext`→`validateOrganisationMembership`. `organisationId` from server `membership.organisationId`, **not client**. BUT `orgId = input.organisationId || getCurrentOrgId()` + `withOrganisationContext` revalidates membership. Permission added (P5.2). `cancelSubscription` `withOrganisationContext`. `getActiveSubscription` called inside `withOrganisationContext`. (Some `getDb()` in `plans.ts` plan ops `requirePlatformAdmin`.) 

## Subscription permission (P5.2)
`POST /api/organisations/current/billing/subscription` requires `canOrg(membership.role,'org:members:manage')`→403 (P9-RBAC-BILLING-001, Phase9.1). Hmm task suggests `org:settings:manage`; currently `org:members:manage`; both owner+admin only. `organisationId` server. Both creation+cancellation protected. (Not separately re-checked inside `createSubscription`/`cancelSubscription`; route enforces.) 

## RLS — seven billing tables (real PostgreSQL `pnpm test:pg`, `app` role, two orgs)
1. `organisation_subscriptions` `organisation_subscriptions_tenant_isolation FOR ALL TO meptor_app org=app_current_org_id`. 
2. `subscription_items` `subscription_items_tenant_isolation` **correlated EXISTS** `organisation_subscriptions os WHERE os.id=subscription_items.subscription_id AND os.organisation_id=app_current_org_id` USING+WITH CHECK. 
3. `organisation_entitlements` org-scoped. 4. `billing_customers`. 5. `billing_invoices`. 6. `billing_payments`. 7. `billing_events` **`0030` `ENABLE RLS` + `app_select`+`app_insert` org=app_current_org_id; append-only; no UPDATE/DELETE**. 
Plus `billing_webhook_events` revoke (`0030`, not org); `subscription_plans` global (`P9-DB-004`); `app_rate_limits`. 

Cross-tenant SELECT/INSERT/UPDATE/DELETE denied + same-tenant positive; missing/invalid identity fail-closed; `meptor_app` no BYPASSRLS; webhook via `app_webhook_*`; platform via `app_platform_*`. **PG188 + independent79.** `tests/pg/billing-rls`,`m26`,`webhook-security`,`platform-admin-security`,`tests/billing-rls`. 

## Billing authorization
org `canOrg` + `org:settings/members`; platform `requirePlatformAdmin` + `app_platform_*` + `platform_admins`. No client org/admin. 
