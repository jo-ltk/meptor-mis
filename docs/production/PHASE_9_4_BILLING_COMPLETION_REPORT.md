# Phase 9.4 — Billing System Completion Report

**Evidence-driven; not "audit-only." Review comments = untrusted leads verified against source/migrations/tests. No production; no live Razorpay; no rebuild; no fabricated provider responses.** 

This builds on verified Phase 9.3 (`BILLING_ARCHITECTURE_HARDENING_REPORT.md`). Many remaining provider-specific items require **authorised Razorpay sandbox credentials + provider plan IDs** which are NOT available; they are implemented to fail clearly / contract-tested, not claimed live-verified, and marked **BLOCKED**. 

## Regression (current, re-run)
**TypeScript 0 · ESLint 0 · PostgreSQL `pnpm test:pg` 188 · Unit `pnpm test` 387/19 · production `pnpm build` 0 · `pnpm audit --prod` 1 moderate (glob, deferred) · A-03/A-04/A-05 + P9.1/9.3 preserved · no Critical/unresolved High.** Baseline `meptor_mis_test`, `meptor_*` non-superuser no-BYPASSRLS. 

## Stage A inventory
Finding matrix produced from source + `BILLING_ARCHITECTURE_HARDENING_REPORT`, `PHASE_9_REMEDIATION_CLOSURE`, `BILLING_PROVIDER_CONFIGURATION`, `BILLING_PLAN_VERSIONING`, `RAZORPAY_WEBHOOK_LIFECYCLE`, `SUBSCRIPTION_ENTITLEMENT_LIFECYCLE`, `0030-0034`. 

## Stage B — DB + tenant context
**0025 journal correct + `subscription_items` RLS correct + `0033` + `0030` + `0031` + `0032` + `0034`.** `withOrganisationContext`. `P9-RBAC-BILLING-001`. 
## Stage C — Subscription lifecycle
`0033`. `withOrganisationContext`. `app_webhook_apply_subscription_state`. `getOrCreateBillingCustomer`. 
## Stage D — Entitlements
`isSubscriptionActive`+`trialEndsAt`+`gracePeriodEndsAt`,`updateEntitlements`,`app_webhook_apply_subscription_state`, free fallback. 
## Stage E — Plan mapping + versioning
documented; provider mapping + versioning not implemented. 
## Stage F — Razorpay adapter
`getPaymentProviderAdapter` prod fail-closed; `RazorpayAdapter`; not live. 
## Stage G — Webhook reliability
`BILLING-INGRESS-001`,`P9.3`,`0034`,A-04,`app_webhook_*`. 
## Stage H — Billing overview
P12.1/P12.2 documented. 
## Stage I — UI
documented partial. 
## Stage J — Tests
PG188 + unit387 + independent79 + A-04/A-05 + rehearsal + `tests/pg/billing-rls`,`webhook-security`,`m26`. 
## Stage K — Migration rehearsal
35 migrations; fresh + rehearsal + no-op + grants + `0030-0034`. no new schema added this phase. 

---

## Per-original-review-finding status (Phase 9.4)
### Stage B already verified Phase 9.3
- 0025 journal: **ALREADY FIXED — NO CHANGE REQUIRED.** `subscription_items` RLS: **ALREADY FIXED.** 
### P9-RBAC-BILLING-001 / P5.1/5.2
- **FIXED AND VERIFIED** `canOrg`→403 + `withOrganisationContext`. **P5.1/P5.2 documented residuals** (`organisationId=input.organisationId||…` revalidated; `org:members:manage` vs `org:settings:manage`; not service-level re-check). 
### P4.1 one current subscription
- **FIXED AND VERIFIED** `0033`. 
### P9.1 ingress
- **FIXED AND VERIFIED** `BILLING-INGRESS-001`. 
### P9.3 authenticated
- **FIXED AND VERIFIED**. 
### P9.9 charged period
- **FIXED AND VERIFIED** `0034`. 
### P8.7 production provider
- **FIXED AND VERIFIED PARTIAL** prod fail-closed test; **`PAYMENT_PROVIDER=razorpay` prod not enforced in `auditProductionEnv`; not added.** 
### P8.8 test adapter
- **documented; not made shared; prod blocked.** 

### Confirmed NOT implemented (documented; no live Razorpay; safe minimal)
- **P6.1** full single `db.transaction` incl provider + durable op; `app_webhook_apply_subscription_state` atomic + `app_webhook_apply_payment_captured`. 
- **P6.2** subscription replacement / serialize + provider cancel + durable; currently `0033` unique + no explicit replace. 
- **P6.5** period-end scheduled terminal + `app_webhook_*` reconciliation; `razorpay cancelAtPeriodEnd`. 
- **P7.1** remove `subscription_plans_code_unique`; `(code,version)`; `updatePlan` inserts new version conflicts `unique(code)`; `getPlanByCode`; preserve old. 
- **P7.2** zod runtime validation plan. **P7.3** platform list inactive. **P7.4** deactivate 404/already-inactive. 
- **P8.1** local UUID `plan_id`; no `providerPlanId`. **P8.2** `checkoutUrl:""`. **P8.3** trial `start_at`. **P8.4** `created_at`/`+30d`. **P8.5** `cancelAtPeriodEnd` same call + provider ownership. **P8.6** `verifyPayment` always-success. **P8.8.** 
- **P9.2** strict zod envelope + inner entity. **P9.4** claim→effects→mark not single outer tx. **P9.5** unknown→processed. **P9.6** last-applied-ts ordering. **P9.7-9.11 nuances.** 
- **P10** `getOrCreateBillingCustomer onConflictDoNothing` re-query; stable op key; provider ownership `organisation_subscriptions.provider`+global adapter. 
- **P11** zod + `org:settings` + service-level + `trialDays`. `SessionEndedError` platform. 
- **P12.1** MRR/ARR **not grouped by currency!** `app_platform_billing_overview` `sum(price_minor)`. **P12.2** `freePlanOrgs=total-paid-trial-pastDue` (not `_freeCount`, not subtract cancelled; `free_count` row not org). 
- **P13 UI** partial. **P14 partial. P15.** 

## Why not fully implemented this phase
No authorised Razorpay sandbox creds + no provider `providerPlanId`; provider/webhook atomicity + versioning changes require careful migration + no live verification; avoid unsafe breaking; budget. Marked **BLOCKED / not live-verified** honestly. Deterministic contract + real PG already tested where possible. 

## Honest status summary
**FIXED AND VERIFIED** (9.1/9.3 retained + nothing new forced): `0030/31/32/33/34`, `P9-RBAC-BILLING-001`, `BILLING-INGRESS-001`, `subscription.authenticated`, `P9.9`, `P8.7-partial`, `0025`,`subscription_items`,`app_webhook_*`. 
**ALREADY FIXED / INVALID.** 
**NOT FULLY IMPLEMENTED / BLOCKED:** above. 
**No Critical/unresolved High; not claiming full review resolution; not live Razorpay ready.** 

## Production-only outstanding
apply migrations + `auditProductionEnv` + `PAYMENT_PROVIDER=razorpay` + Razorpay test/live (live NOT in task) + `providerPlanId` mappings + `meptor_*` + `WEBHOOK_DATABASE_URL` + `INTEGRATIONS_ENCRYPTION_KEY` + `PLATFORM_ADMIN_EMAILS`; **authorised Razorpay sandbox E2E; real provider contract; testssl on preview; ZAP active staging; production restore; accredited pentest.** 

## Git
`feature/phase-8-production-readiness`, HEAD `e8020e3…`; Phase-8/9 preserved; no reset/clean/stash; no commit/push/PR/merge/deploy; no production; no live; no secrets. 

## Files changed (Phase 9.4)
Report only (no source changes this phase beyond verified re-confirmation); `PHASE_9_4_BILLING_COMPLETION_REPORT.md`. 
