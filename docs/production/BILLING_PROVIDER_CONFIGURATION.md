# Billing Provider Configuration

**Razorpay; test-mode in tasks; no live.** 

## Selected provider + production fail-closed (P8.7 PARTIAL FIX)
`getPaymentProviderAdapter`. `PAYMENT_PROVIDER` `test|razorpay|stripe`. **Added:** production `NODE_ENV==='production'` + `provider==='test'`/unset → **throw**; test adapter not allowed prod; `razorpay`→`getRazorpayAdapter` (requires `RAZORPAY_KEY_ID`+`RAZORPAY_KEY_SECRET` else null→throw); `stripe`→not implemented. `getRazorpayAdapter`. `RazorpayAdapter`. **`auditProductionEnv` does NOT yet require `PAYMENT_PROVIDER=razorpay` in prod; recommend.** 

## Required provider secrets (not printed)
`RAZORPAY_KEY_ID`,`RAZORPAY_KEY_SECRET`,`RAZORPAY_WEBHOOK_SECRET`,`RAZORPAY_MODE` (test/live! **not live in tasks**),`PAYMENT_PROVIDER`. `PAYMENT_PROVIDER=test` local. **`RAZORPAY_MODE`**... `RazorpayAdapter` `RAZORPAY_MODE||test`. 

## P8.1 Provider plan mapping — **FINDING (not fully implemented)**
**`razorpay-adapter.createSubscription plan_id=input.planId`, `subscriptions.ts planId=plan.id` LOCAL UUID. No explicit Razorpay-plan mapping!** No `providerPlanId`. `subscription_plans` no `provider_plan_id`. **No local UUID should be sent to Razorpay; implement provider-specific `providerPlanId` mapping + fail clearly when missing + interval/amount/currency/version match. NOT implemented (no live Razorpay to verify).** `createCheckoutSession plan_id=input.planId` too. 
## P8.2 `checkoutUrl`
**`RazorpayAdapter.createCheckoutSession checkoutUrl:""`.** `createSubscription`→`providerSubscription`, not `short_url`. `subscriptions.ts`. **P8.2 recommend persist `short_url` as checkoutUrl + local pending until verified activation; not done.** 
## P8.3 Trial `start_at`
**`subscriptions.ts trialDays`→`adapter.createSubscription trialDays`, but `razorpay-adapter.createSubscription` ignores `trialDays`, no `start_at`; `trialEndsAt` local.** **P8.3 recommend `start_at=now+trialDays*86400`, validate, align `trialEndsAt`, omit if none; not done.** 
## P8.4 current period
**`createSubscription currentPeriodStart=new Date(subscription.created_at*1000)`, `currentPeriodEnd=current_end?...:new Date(Date.now()+30d)`.** **P8.4 recommend `subscription.current_start`, `created_at` only fallback before billing period; no invented `+30d`; not done.** `app_webhook_apply_subscription_charged` `0034` `COALESCE(p_period_start,...)`. `handleSubscriptionStateChange` uses `current_start`. 
## P8.5 cancellation
**`razorpay-adapter.cancelSubscription if(cancelAtPeriodEnd){cancel(id)}else{cancel(id)}` SAME! `cancelAtPeriodEnd` ignored!** **P8.5 valid; recommend immediate vs `cancel_at_cycle_end=true`, provider ack, no local-before-ack, original provider; not done.** `subscriptions.ts cancelSubscription` local `gracePeriodEndsAt`... 

## P8.6 verifyPayment
**`razorpay-adapter.verifyPayment return success:true...`. No provider check!** **P8.6 valid; recommend `razorpay.payments.fetch`+subscription match+org+paid; unpaid/unknown/provider-fail→fail; not done.** `provider` interface notes. `P8.6 not production-claimed.` 
## P8.8 Test adapter state
**`getPaymentProviderAdapter new TestPaymentAdapter()` each call; in-memory Maps not shared. `test.verifyWebhookSignature true`.** P8.8; isolated unit; prod blocked (P8.7). 
## Stable idempotency + provider ownership
`subscriptions.ts`... no stable provider op key; `app_webhook_*` `ON CONFLICT` + `FOR UPDATE` + `idempotency_key`. `cancelSubscription` uses `organisation_subscriptions.provider_subscription_id`, not `provider` column (`organisation_subscriptions.provider` exists! `subscriptions.ts cancelSubscription adapter=getPaymentProviderAdapter global, not stored provider`). **P8.5 provider ownership recommend; not done.** 
## Not live / no prod
No Razorpay keys; no live; no real charges/refunds. 
