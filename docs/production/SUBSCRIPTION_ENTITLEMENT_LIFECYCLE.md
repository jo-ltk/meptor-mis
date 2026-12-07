# Subscription & Entitlement Lifecycle

## States (`organisation_subscriptions.status`)
`trialing | active | past_due | suspended | cancelled | expired`. `app_webhook_apply_subscription_state` allowlist. `mapRazorpayStatus`. 

## One current subscription (P4.1 FIXED `0033`)
`org_subscriptions_org_current_uq` partial unique `WHERE status IN ('trialing','active','past_due')`. No active+trialing/active+past_due/multiple. Terminal `cancelled/expired/suspended` history + frees slot. (Schema `org_subscriptions_org_active_uq`→`org_subscriptions_org_current_uq`.) `getActiveSubscription` `status='active'`. 

## Transitions
`ALLOWED_WEBHOOK_TRANSITIONS` + `TERMINAL(cancelled,expired)`. created/authenticated→trialing (P9.3), activated→active, pending→past_due, halted→suspended, cancelled, completed→expired. `resolveSubscriptionTransition` + stale + provider reconciliation. **P9.3 authenticated not active.** 

## Entitlements (`entitlements.ts`)
`updateEntitlements`,`getOrganisationEntitlements`,`isSubscriptionActive`,`getFeature*`,`checkLimit`,`hasFeature`. 
**isSubscriptionActive**: `trialing`+`trialEndsAt` valid; `active`; `past_due`+`gracePeriodEndsAt` valid; `cancelled/expired`→false; expired `expiresAt`→false. `trialEndsAt`+`gracePeriodEndsAt`. `cancelledAt`. 
**Entitlement application:** grant on active/valid trial/grace; `cancelSubscription` revokes/expire; expired no stale; free fallback. `null` limit not unlimited (checked). **Atomic** local + `app_webhook_apply_subscription_state`. 
**Cancellation scheduling:** `cancelSubscription(cancelAtPeriodEnd)`; `cancelledAt`; `gracePeriodEndsAt=currentPeriodEnd`; `organisation_subscriptions`; **needs reliable scheduled/reconciled terminal transition for period-end + expired; documented, not built**; `app_webhook_*` reconciliation. `expired` terminal frees slot (`0033`). 

## Local DB transaction + provider
`withOrganisationContext`. `app_webhook_apply_subscription_state` atomic `FOR UPDATE`. `createSubscription`... **provider call outside tx + durable idempotency/op recommended; not full outer provider-tx; documented.** 

## See
`BILLING_PROVIDER_CONFIGURATION.md`, `RAZORPAY_WEBHOOK_LIFECYCLE.md`. 
