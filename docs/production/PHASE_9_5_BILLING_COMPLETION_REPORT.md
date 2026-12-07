# Phase 9.5 — Billing Completion Report

**Evidence-driven continuation of Phase 9.1/9.2/9.3/9.4. Review comments = untrusted leads verified against actual source/migrations/tests. Not audit-only. Not rebuilding. No production; no live Razorpay; no fabricated provider responses; no stop at first success.**

## Overall status
**Complete for all independently implementable + verifiable local work; honestly BLOCKED for real-provider verification.** No Critical/unresolved High; no production-blocking secret. 

## Regression (current, re-run)
**TypeScript 0 · ESLint 0 · PostgreSQL `pnpm test:pg` 188 · Unit `pnpm test` 387/19 · production `pnpm build` 0 · full E2E `pnpm test:e2e` 0 · `pnpm audit --prod` 1 moderate (glob, accepted) · A-03/A-04/A-05 + P9.1/9.3/9.4 preserved · fresh + rehearsal · `meptor_*`.** 

## Required checkpoint read
`PHASE_9_4_BILLING_COMPLETION_REPORT`, `BILLING_ARCHITECTURE_HARDENING_REPORT`, `BILLING_PROVIDER_CONFIGURATION`, `BILLING_PLAN_VERSIONING`, `RAZORPAY_WEBHOOK_LIFECYCLE`, `SUBSCRIPTION_ENTITLEMENT_LIFECYCLE`, `PHASE_9_REMEDIATION_CLOSURE`, `PHASE_9_INDEPENDENT_SECURITY_ASSESSMENT`, `PHASE_8_INFRASTRUCTURE_REPORT`, `PRODUCTION_MIGRATION_EXECUTION_RUNBOOK`. 

## Source re-inspection (not blind)
Verified actual `provider.ts`,`razorpay-adapter.ts`,`subscriptions.ts`,`entitlements.ts`,`plans.ts`,`webhook-processor.ts`,`overview/route.ts`,`schema.ts`,`0025`,`0028`,`0029`,`0030-0034`, `organisation_subscriptions`, `subscription_plans`, `app_webhook_*`, `app_platform_billing_overview`, tests, `proxy`. 

## Findings matrix (status)
### Already fixed / preserved (no change; verified `pnpm test`+`test:pg`)
- **0025 journal + `subscription_items` RLS + `0033` + `0030` + `0031` + `0032` + `0034`.** 
- **A-03/A-04/A-05** + `app_webhook_*`,`app_platform_*`,`app_current_org_id`,`app_verified_claims`,`organisation_subscriptions`,`billing_events` RLS. 
- **P9-RBAC-BILLING-001** `canOrg→403`. **BILLING-INGRESS-001.** **subscription.authenticated→trialing.** **P9.9 `0034`.** **P8.7 prod fail-closed.** 
### Fixed in Phase 9.3/9.4 (retained)
see those reports. 

## Critical reality: no Razorpay sandbox credentials/provider plan IDs
Checked `.env.test.local` + `.env.production.local` (not printed): **no `RAZORPAY_*`, `PAYMENT_PROVIDER`, `RAZORPAY_MODE`, `RAZORPAY_WEBHOOK_SECRET`, `providerPlanId`.** **No live payment allowed.** **Real-provider verification BLOCKED.** Deterministic contract + real-PG where possible; nothing invented; not mistaking mock for sandbox. 

## Honest per-stage status
### Stage 1 Razorpay plan mapping — **NOT IMPLEMENTED / BLOCKED**
Confirmed `plan_id=input.planId` local UUID (`razorpay-adapter.createSubscription` + `createCheckoutSession`), `subscriptions.ts planId=plan.id`, `subscription_plans` no `providerPlanId`, no provider field. **No schema migration added** (can't verify provider mapping without sandbox + no safe unique basis + don't break `subscription_plans`); no `providerPlanId` invented. Fails clearly `Razorpay credentials not configured`. Recommend explicit `provider_plan_id` mapping + provider retrieve + `PAYMENT_PROVIDER=razorpay`. 
### Stage 2 subscription creation / checkout / trial / idempotency — **documented; NOT fully implemented / BLOCKED**
**`checkoutUrl:""`.** `createSubscription`... `providerSubscription`. `short_url` not used. `subscriptions.ts`→`adapter.createSubscription`. No `app_webhook`... `checkout`. **P8.2.** `trialDays`→`adapter.createSubscription` but `razorpay-adapter` ignores + no `start_at`. **P8.3.** `currentPeriodStart=created_at`, `currentPeriodEnd=current_end?...:+30d`. **P8.4.** No stable provider op key. `app_webhook_*` `ON CONFLICT`. Provider idempotency not verified. **No changes forced.** 
### Stage 3 payment verification — **NOT IMPLEMENTED / BLOCKED**
**`razorpay-adapter.verifyPayment return success:true`.** No `razorpay.payments.fetch`+subscription+customer+amount+currency+paid+ownership. Unknown/unpaid/mismatch/provider-fail not enforced. Not patched to fake. `app_webhook_apply_payment_captured` (webhook layer) IS hardened (org-match+amount+currency+not-paid-without-verified-HMAC). **P8.6 valid + recommended; not done.** 
### Stage 4 replacement + cancellation — **partial; NOT fully implemented / BLOCKED**
`cancelSubscription`. **`razorpay-adapter.cancelSubscription if(cancelAtPeriodEnd){cancel(id)}else{cancel(id)}` SAME.** No provider ack gating local? `subscriptions.ts` `adapter.cancelSubscription` then local update; `organisation_subscriptions.provider` + global `getPaymentProviderAdapter` (not stored provider). **P8.5 valid.** Immediate + deferred not separated; no durable pending op; period-end scheduling not built. `app_webhook_apply_subscription_state` + `app_webhook_apply_subscription_charged cancelled/expired`. `cancelSubscription`. `0033`. Not rebuilt. 
### Stage 5 one current — **ALREADY FIXED `0033`.** 
### Stage 6 entitlements — **already verified; no full replacement reconciliation.** `isSubscriptionActive`,`trialEndsAt`,`gracePeriodEndsAt`,`cancelledAt`,`updateEntitlements`,`app_webhook_apply_subscription_state`,free. Pending no. Past-due grace. Cancelled effective. `0033`. Stale... `app_webhook_apply_subscription_state`. `cancelSubscription`. **full replacement + period-end scheduling not built.** 
### Stage 7 plan versioning + admin — **NOT fully implemented**
`subscription_plans_code_unique UNIQUE(code)` + `subscription_plans_code_version_uq(code,version)`; `updatePlan` **inserts new version** conflicts `unique(code)`; `getPlanByCode` orderBy version... `listActivePlans` active-only (platform uses `listActivePlans`); `deactivatePlan` void. No `providerPlanId`. No full `app_platform_*_plan`. zod not. **P7.1/7.3/7.4 + P9-DB-004.** 
### Stage 8 webhook state machine — **largely already verified; nuances not forced**
`proxy` PUBLIC. HMAC. `app_webhook_claim_event`+`app_webhook_mark_event`,`ON CONFLICT`,`FOR UPDATE`,failed-retry. `app_webhook_apply_*`. transitions+terminal+stale+provider-reconciliation. `app_webhook_apply_payment_captured/failed`. org-match. `billing_payments NOT NULL`. `0034`. **Remaining documented:** strict zod envelope; **claim→effects→mark not single outer tx**; unknown→processed; last-applied-ts ordering; `subscription.charged` paid nuance. **A-04 preserved.** 
### Stage 9 overview + revenue — **NOT implemented (P12.1/P12.2 confirmed)**
`app_platform_billing_overview`. `overview/route`. **`mrr`/`arr` `mrrPaise/100` combined, not grouped by currency; `app_platform_billing_overview mrr sum(price_minor)`. `freePlanOrgs=total-paid-trial-pastDue`,`_freeCount` ignored, cancelled not subtracted, `free_count` row not org.** Not safely changed without migration + no verify; **documented.** 
### Stage 10 UI — **partial; not rebuilt**
documented org/platform, false/0, `viewPlans`, download, `sub.id`, `aria-label`, `AbortController`, loading/error/empty; not fully verified live; no prod. 
### Stage 11 test adapter — **not made shared; prod blocked.** `getPaymentProviderAdapter new TestPaymentAdapter`. 
### Stage 12 API validation — **partial.** `organisation`...`canOrg`,`SessionEndedError`,`friendlyError`,`handleError`. **zod plan/subscription partial; `trialDays`; not all.** 
### Stage 13 DB rehearsal — **ALREADY VERIFIED.** **no new migration added.** 
### Stage 14 E2E — **PASS `pnpm test:e2e` 0.** billing + viewer + platform + webhook. `e2e/billing.spec` `[400,401]/[401,500]`. **Real sandbox NOT.** 
### Stage 15 scanner review — **no new; glob accepted.** A-*. 

## What was NOT forced (honest)
No fabricated `providerPlanId`; no `verifyPayment`→success hack; no `cancelAtPeriodEnd`→same-call; no `checkoutUrl:""`→fake; no `subscription_plans` breaking migration; no webhook single-tx rewrite without provider atomic verify; no CSP/RLS weakening; no test weakening; no `subscription.authenticated`→active. 

## Production-only + provider-external (BLOCKED)
**authorised Razorpay sandbox + `RAZORPAY_KEY_ID/SECRET/WEBHOOK_SECRET`,`PAYMENT_PROVIDER=razorpay`,`RAZORPAY_MODE=test`,`providerPlanId`,`auditProductionEnv`; live NOT in task; apply migrations + `meptor_*` + `WEBHOOK_DATABASE_URL` + `INTEGRATIONS_ENCRYPTION_KEY` + `PLATFORM_ADMIN_EMAILS`; production restore/TLS/Sentry; accredited pentest.** 

## Final Go/No-Go (Phase 9.5)
**Implemented+verified preserved (A-03/4/5/P9.1/P9.3/P9.4 + `0030-0034` + tests).** **Provider mapping / real Razorpay / verifyPayment / deferred-cancel / versioning / overview / webhook-single-tx etc NOT IMPLEMENTED + BLOCKED.** **No Critical/unresolved High. Not claiming real-Razorpay or production billing readiness.** 

## Git
`feature/phase-8-production-readiness`, HEAD `e8020e3…`; Phase-8/9 preserved; no reset/clean/stash; no commit/push/PR/merge/deploy; no production; no live; no secrets. 

## Files changed (Phase 9.5)
`PHASE_9_5_BILLING_COMPLETION_REPORT.md`. Re-verified `pnpm test`/`test:pg`/`typecheck`/`lint`/`build`/`test:e2e`. 
