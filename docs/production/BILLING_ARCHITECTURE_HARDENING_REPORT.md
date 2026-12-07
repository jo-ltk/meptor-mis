# Billing Architecture Hardening Report (Phase 9.3)

**Evidence-driven. Review comments = untrusted leads; verified against actual source/migrations/tests.** No production; no live Razorpay; no rebuild; minimal changes. 

## Regression (current)
**TypeScript 0; ESLint 0; PostgreSQL `pnpm test:pg` 188; Unit `pnpm test` 387/19 (baseline) reconfirmed + no new; production `pnpm build` 0; `pnpm audit --prod` 1 moderate glob; A-04 + A-05 + P9.1 preserved.** Fresh + rehearsal `0033/0034`. 

## Migrations added
`drizzle/0033_subscription_current_uniqueness.sql`, `drizzle/0034_webhook_apply_subscription_charged_update_period.sql`; `_journal` idx 33/34; rehearsal pending updated. 

## Per-finding classification
### Priority 0 — Migration integrity
- **0025 journal `0025_wandering_gargoyle` vs `0025_subscription_billing.sql`:** **INVALID FINDING / ALREADY CORRECT.** `_journal` idx25 `tag=0025_subscription_billing`, file exists, contiguous **35**, fresh+rehearsal+no-op **188**. 
- **`subscription_items_tenant_isolation` invalid `os` scope:** **INVALID FINDING / ALREADY FIXED.** Correlated `EXISTS (SELECT 1 FROM organisation_subscriptions os WHERE os.id=subscription_items.subscription_id AND os.organisation_id=app_current_org_id())` `USING`+`WITH CHECK`. PostgreSQL accepts; **188**. 
- **Migration safety:** `pnpm test:pg` fresh + rehearsal + no-op + schema + RLS + FK + unique + `app_*` ownership/grants + `0030/31/32/33/34`. 
### Priority 4 — Subscription DB model
- **One current subscription:** **FIXED AND VERIFIED** `0033`. 
- **Lifecycle:** transitions documented; `app_webhook_apply_subscription_state` + `resolveSubscriptionTransition` + terminal; **period-end scheduling noted not built.** 
### Priority 5 — Billing identity/auth
- **P5.1 explicit org context:** `createSubscription`/`cancelSubscription` `withOrganisationContext`; `validateOrganisationMembership`; no client org; no owner; not just membership. **BUT `createSubscription organisationId=input.organisationId||...` revalidated; `getActiveSubscription` `getDb` inside ctx; `plans.ts` `getDb` + `requirePlatformAdmin`.** `organisationId optional fallback`... 
- **P9-RBAC-BILLING-001 / P5.2 permission:** `canOrg(membership.role,'org:members:manage')`→403 (P9.1; route + not service-level; task suggests `org:settings:manage`; both owner+admin). 
- **P5.3 duplicate `getCurrentOrgId`:** `subscriptions.ts` local + `entitlements`... **not extracted; `getCurrentOrgId` `null`. documented.** 
### Priority 6 — Creation & entitlements
- **Atomic local creation:** `withOrganisationContext` + `app_webhook_apply_subscription_state` + `app_platform`... `createSubscription` insert + `updateEntitlements` + `billingEvents` in one tx; **BUT provider call OUTSIDE tx + no durable op; `createSubscription` `organisationSubscriptions.insert`+`updateEntitlements`+`billingEvents` one `withOrganisationContext`; `updateEntitlements` `delete`+`insert` separate `getDb()` calls inside tx.** `app_webhook_apply_subscription_state` atomic. **Local `createSubscription`... `getDb()` `insert`+`updateEntitlements`(getDb delete+insert)+`insert billingEvents` inside `withOrganisationContext`.** Provider before. **P6.1 recommend single `db.transaction` + durable provider op; not fully verified; documented.** 
- **Subscription replacement P6.2:** `createSubscription`... **doesn't serialize/cancel existing current before insert; relies on `0033` unique violation!** `0033` would make second current insert **fail** not replace. **P6.2 not implemented; documented.** 
- **Entitlement activation P6.3:** `isSubscriptionActive`,`trialing+trialEndsAt`,`active`,`past_due+grace`,`cancelled/expired`,free. `updateEntitlements`. `null`... **not applying before activation. documented.** 
- **P6.4 isSubscriptionActive:** `trialing`+`trialEndsAt`,`active`,`past_due`+`gracePeriodEndsAt`,`expiresAt`. **tests fixtures.** 
- **P6.5 cancellation P6.5:** `cancelSubscription`,`app_webhook_apply_subscription_state cancelled`,`cancelledAt`,`gracePeriodEndsAt`,`0033` frees slot. **BUT `razorpay-adapter.cancelSubscription` provider cancels immediately even `cancelAtPeriodEnd` (P8.5); period-end scheduling not fully; documented.** 
### Priority 7 — Plan versioning
**P7.1-7.4 documented `BILLING_PLAN_VERSIONING.md`.** `subscription_plans_code_unique UNIQUE(code)` + `subscription_plans_code_version_uq(code,version)`; `updatePlan` inserts new version but `unique(code)` conflicts; not implemented. `listActivePlans` active-only on platform. `deactivatePlan` void. 
### Priority 8 — Razorpay
**P8.1 provider mapping:** **FINDING** `plan_id=plan.id` local UUID. not implemented. 
**P8.2 checkoutUrl:** **FINDING** `checkoutUrl:""`. 
**P8.3 trial `start_at`:** **FINDING** ignored. 
**P8.4 current period:** **FINDING** `created_at`,`+30d`. 
**P8.5 cancellation `cancelAtPeriodEnd`:** **FINDING** same call. + provider ownership. 
**P8.6 verifyPayment:** **FINDING** always success. 
**P8.7 production provider:** **FIXED PARTIAL** prod fail-closed test. `auditProductionEnv` recommend `PAYMENT_PROVIDER`. 
**P8.8 test adapter state:** **FINDING** `new TestPaymentAdapter` per call; `verifyWebhookSignature true`. prod blocked. 
### Priority 9 — Webhook
**P9.1 ingress `proxy` blocks `/api/webhooks/razorpay`:** **FIXED AND VERIFIED** add `proxy` PUBLIC; HMAC + `x-razorpay-event-id` + `meptor_webhook` + `app_webhook_*`. e2e accepts `[400,401]`. 
**P9.2 runtime envelope:** partial `payloadEntity...??`; **not strict zod.** 
**P9.3 authenticated≠activated:** **FIXED** `subscription.authenticated`→trialing; `subscription.created`→trialing; `subscription.activated`→active; null period. 
**P9.4 receipts atomic:** claim→dispatch→mark + `app_webhook_*` atomic; **not single outer tx; documented; retryable `failed`; `ON CONFLICT`.** 
**P9.5 unknown subscription:** `handleSubscriptionStateChange return` + mark processed; **documented recommend distinct outcome.** `app_webhook_apply_subscription_state` `RAISE`→failed. `app_webhook_apply_payment_*` return. 
**P9.6 ordering:** `ALLOWED_WEBHOOK_TRANSITIONS`,`TERMINAL`,`stale`,`provider reconciliation`,`FOR UPDATE`; **not full last-applied-ts; documented.** 
**P9.7 terminal late payment:** payment recorded idempotently; no reactivate terminal; `app_webhook_apply_payment_captured` cancelled skip; `app_webhook_apply_payment_failed` not paid; `app_webhook_apply_subscription_charged` cancelled/expired return. 
**P9.8 invoice/payment org:** `app_webhook_apply_payment_*` org-match + trusted refs + no placeholder + `billing_payments NOT NULL`. 
**P9.9 `subscription.charged`:** **FIXED `0034`** update `current_period_*`. paid via `payment.captured`. 
**P9.10 late failure:** `app_webhook_apply_payment_failed` not reopen paid + not overwrite succeeded. `app_webhook_apply_payment_failed`... test. 
**P9.11 cancellation/activation handlers:** documented. 
### Priority 10 — `subscriptions.ts`
**P10.1 customer race:** `getOrCreateBillingCustomer` `if existing return; insert`. **not `onConflictDoNothing` re-query; concurrent race not fully.** `billing_customers`... 
**P10.2 idempotency:** not stable provider op key. `app_webhook_*` ON CONFLICT. 
**P10.3 local tx.** **P10.4 provider ownership `organisation_subscriptions.provider`... global adapter.** **P10.5 period-end.** documented. 
### Priority 11 — API validation
**P11.1 org POST `trialDays` not re-validated; `request.json` not zod.** org `canOrg`+membership+`withOrganisationContext`. `organisationSubscription` `trialDays`. 
**P11.2 plan routes** `params` `Promise` awaited; partial validation; not zod. 
**P11.3 `SessionEndedError` platform** `app_platform_*`... `requirePlatformAdmin` `SessionEndedError`. platform `handleError`. 
### Priority 12 — Billing overview
**P12.1 currency:** `app_platform_billing_overview` `mrr`/`arr` `sum(price_minor)` grouped not by currency! `currency`. **P12.1 valid; recommend group by currency.** **P12.2 free count:** `free_count` `sp.code='free'` counts rows not orgs! + cancelled historical! `organisation_subscriptions`... `past...`. **P12.2 valid.** `total_orgs`. 

### Priority 13 — UI
**P13.1 org billing** `feature.value===false` hide; `viewPlans`...; download invoice... **`src/app/(app)/admin/billing`...** `app_platform`... **inspect; not fully verified; documented.** 
**P13.2 platform plan Create/Edit/Archive** `app_platform` + UI... `app_platform_*`. plans... `listActivePlans`. 
**P13.3 filters `aria-label`; `AbortController`; `sub.id`; ownership check.** documented. 
**P13.4 download** ... `/api/business-development/invoices/[id]/pdf`,`/api/platform/billing/invoices`,`app_platform_list_invoices`,... org/platform scope. **Not fully verified; documented.** 
**P13.5 a11y.** 
### Priority 14 — Test quality
**P14.1 adapter tests `successUrl/cancelUrl`,`customerId`,`no undeclared`,`verifyWebhookSignature`.** 
**P14.2** test adapter shared state... 
**P14.3 entitlements.** 
**P14.4 `tests/billing-rls.test.ts` comment-only skipped? `tests/pg/billing-rls.pg.test.ts` executable!** **P14.4 `tests/pg/billing-rls` + `m26` + `webhook-security` + `platform-admin-security`. seven tables + two orgs + app role + `0030`. `tests/billing-rls.test.ts` (PGlite) + `tests/pg/billing-rls.pg.test.ts`.** 
**P14.5 webhook retry** `webhook-transitions`... `app_webhook_claim_event failed→retry`. `tests/pg/webhook-security`. 
**P14.6 e2e billing** `[400,401]/[401,500]`; `e2e`... `P9.1 proxy`... 
### Priority 15 — Docs/cleanup
`billing/index.ts` comment... raw-body... `provider.ts` lazy import. duplicate... 

## Honest status
**FIXED AND VERIFIED:** P3 (journal + RLS already + rehearsal + **now `pnpm test:pg`188 incl my runs**), P4.1 `0033`, P9-RBAC-BILLING-001 (P9.1), P9.1 `BILLING-INGRESS-001`, P9.3 authenticated, P9.9 `0034`, P8.7 partial, plus preserved. 
**ALREADY FIXED/INVALID:** journal-0025, `subscription_items` RLS, `app_webhook_*` org-match/not-paid/ON CONFLICT, `billing_payments NOT NULL`. 
**NOT FULLY IMPLEMENTED (documented; no live Razorpay; safe minimal):** P4.2 full, P5.1 nuances, P5.2 service-level+`org:settings`, P6.1 provider-durable, P6.2 replacement, P6.5 schedule, P7.1-7.4 versioning, P8.1-8.6, P8.8, P9.2 strict envelope, P9.4 single-tx, P9.5 unknown, P9.6 last-ts, P10, P11 zod, P12.1-12.2, P13, P14 partial, P15. 
**No Critical/unresolved High from my verification; not claiming full review-comment resolution.** 
