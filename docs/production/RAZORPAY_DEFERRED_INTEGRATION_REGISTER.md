# Razorpay Deferred-Integration Register

**Intentionally NOT done this phase. No sandbox credentials sought. No fake. No production/live.** 

Current preserved: `getPaymentProviderAdapter` **prod fail-closed** (test/unset→throw, P8.7); `getRazorpayAdapter` requires `RAZORPAY_KEY_ID`+`RAZORPAY_KEY_SECRET`; `RazorpayAdapter`; `RAZORPAY_WEBHOOK_SECRET` HMAC; A-04 `meptor_webhook`+`app_webhook_*`; `proxy` PUBLIC `/api/webhooks/razorpay`. **No `providerPlanId`.** `PAYMENT_PROVIDER=test` not allowed prod. **Missing provider config fails safely.** No `verifyPayment`→success artificial. No removal. 

## Deferred items (each: status, missing, sandbox, test, owner, impact)
| Item | Current | Missing external | Sandbox test | Owner | Impact |
|---|---|---|---|---|---|
| **Provider plan mapping** | `plan_id=plan.id` local UUID; no `providerPlanId` | `providerPlanId`; Razorpay plan created | create/retrieve sandbox plan; map; subscribe; verify interval/amount/currency | billing | **blocked** real subscription |
| **Real subscription creation** | `razorpay.subscriptions.create(plan_id...)`, no `start_at`, no stable op | creds + `providerPlanId` + plan mapping | sandbox create; `providerSubscriptionId`; no duplicate; `pending` | billing | **blocked** |
| **Checkout URL** | `checkoutUrl:""`; `short_url` not used | sandbox | `short_url`; functional; pending until verified | billing | **blocked** UI checkout |
| **Genuine payment verification** | `verifyPayment return success:true` | creds | `payments.fetch`+subscription+customer+amount+currency+paid+ownership; unpaid/unknown/mismatch/timeout fail; retry | billing | **blocked**; webhook layer separately hardened |
| **Trial `start_at`** | `trialDays`→`adapter.createSubscription`, ignored; no `start_at` | sandbox | `start_at=now+trialDays*86400`; `trialEndsAt`; omit none; no premature paid | billing | **blocked** |
| **Immediate cancellation** | `razorpay.subscriptions.cancel(id)` same for both; provider ack? | creds | sandbox cancel immediate; local after ack; provider ownership; no test | billing | **blocked** |
| **Deferred period-end cancellation** | `cancelAtPeriodEnd` same call!; local `gracePeriodEndsAt`; no scheduled | sandbox | provider `cancel_at_cycle_end`/contract; persisted schedule + reconciliation; not just webhook; `0033`/`app_webhook_*` | billing | **blocked** |
| **Provider ownership** | `organisation_subscriptions.provider` + global `getPaymentProviderAdapter`, not stored for cancel | stored provider + creds | cancel via owning provider; no test | billing | **blocked** |
| **Durable provider operation identity** | no stable provider op key; `app_webhook_*` `ON CONFLICT` | op record | retry/idempotency; reconcile uncertain; no duplicate; provider official contract | billing | **blocked** |
| **Webhook tx/retry completion** | `app_webhook_claim_event`+`app_webhook_apply_*`+`app_webhook_mark_event`; `app_webhook_*` atomic; **not single outer tx**; unknown→processed; no last-ts | sandbox + PG | strict zod; single-tx claim→effects→mark or durable op; unknown retryable; last-applied-ts; concurrent; retry-after-fail (real provider) | billing | partial local; **not full provider** |
| **Provider sandbox contract tests** | deterministic `tests/billing`,`webhook-transitions`,`app_webhook_*`,real-PG; **no real Razorpay** | `RAZORPAY_*` test + `PAYMENT_PROVIDER=razorpay`+`RAZORPAY_MODE=test` + `providerPlanId` | full sandbox E2E; no live | billing | **blocked** |

## No fake
No `providerPlanId` invented; no `verifyPayment`→success; no `cancelAtPeriodEnd`→same; no `checkoutUrl:""`→fake; no `subscription.authenticated`→active; no test adapter prod. **A-04 preserved.** 

## Future onboarding (not executed)
human supplies `RAZORPAY_KEY_ID/SECRET/WEBHOOK_SECRET`,`PAYMENT_PROVIDER=razorpay`,`RAZORPAY_MODE=test`, create sandbox plans, set `providerPlanId`, set `WEBHOOK_DATABASE_URL=meptor_webhook`, run sandbox contract; live NOT. 

## Release impact
If Razorpay is essential to launch, **billing launch BLOCKED**. Non-billing SaaS can proceed with this accepted deferral. 
