# Razorpay Webhook Lifecycle

**A-04 preserved + reviewed.** 

## Ingress (P9.1)
**`/api/webhooks/razorpay` is in `proxy` PUBLIC `/api/...`?** `proxy` PUBLIC=`/login`,`/setup`,`/api/auth`,`/api/storage/local`. **`/api/webhooks/razorpay` NOT in PUBLIC!** `proxy` returns **401** for unauthenticated `/api/*` not in PUBLIC! 

**FIXED `BILLING-INGRESS-001`:** added `/api/webhooks/razorpay` to `proxy` PUBLIC; `PUBLIC.some`. Do NOT publicize other routes. HMAC + `x-razorpay-event-id` + `meptor_webhook` + `app_webhook_*` still enforced. Signature tests accept `[400,401]/[401,500]`. Not verified live Razorpay.

## Webhook processing (`webhook-processor.ts`, A-04, `meptor_webhook`)
- HMAC-SHA256 raw `request.text()` + `x-razorpay-signature` + `x-razorpay-event-id`. 
- `app_webhook_claim_event` durable receipt `ON CONFLICT(provider,provider_event_id) DO NOTHING`,`FOR UPDATE`,`processing/processed/failed`,`claim new|duplicate|retry`, retry-conditional `failed`. 
- `app_webhook_mark_event`. 
- **Transactionality (P9.4):** `app_webhook_claim_event`, then `dispatch`, then `app_webhook_mark_event`, then `mark processed` after dispatch success. `app_webhook_apply_*` individually atomic. BUT claim+effects+mark **not one outer PostgreSQL transaction**; `app_webhook_apply_*` separate commits; `app_webhook_record_billing_event`. `app_webhook_apply_payment_captured` itself atomic incl payment+invoice+events. **Partially-applied-then-failed-then-`failed`+retry** relies on `app_webhook_*` `ON CONFLICT`/`FOR UPDATE`/not-paid-overwrite for exactly-once on retry. **Documented limitation; recommend wrapping claim→effects→mark in single tx or a durable op; not rebuilt.** Receipt not marked processed before success. `failed` retryable. 
- **Event ordering (P9.6):** `resolveSubscriptionTransition` `ALLOWED_WEBHOOK_TRANSITIONS`,`TERMINAL` cancelled/expired no reactivate,`stale_event_period_older_than_current`,`provider_authoritative_state` reconciliation,`FOR UPDATE`. `app_webhook_apply_subscription_state` `FOR UPDATE`. `app_webhook_apply_payment_captured` not reverse; `app_webhook_apply_payment_failed` not overwrite succeeded; not reopen paid. **Last-applied event-timestamp ordering not fully stored; uses `current_period_end` + transition; documented.** 
- **Unknown subscription (P9.5):** `resolveSubscription` null→return (and `app_webhook_apply_subscription_state` `IF NOT FOUND RAISE subscription reference not found`; `app_webhook_apply_payment_*` `IF NOT FOUND RETURN`; `app_webhook_record_billing_event` mismatch raise). Currently `handleSubscriptionStateChange if(!internalSub) return` then receipt marked **processed**! And `app_webhook_apply_payment_*` unknown→return + `app_webhook_mark_event processed`. **P9.5 finding:** unknown subscription event marked processed (not retryable reconciliation/ignored). `app_webhook_record...`... `app_webhook_apply_subscription_state` raises→failed. But `handleSubscriptionStateChange` `if(!internalSub) return`. **Documented; recommend distinct outcome + not mark processed; not rebuilt.** 

## Event types
`subscription.created`→trialing, `subscription.authenticated`→trialing **(P9.3 fixed; not active)**, `subscription.activated`→active, `subscription.charged`, `subscription.pending`→past_due, `subscription.halted`→suspended, `subscription.cancelled`→cancelled, `subscription.completed`→expired, `payment.captured`, `payment.failed`. **Runtime envelope validation partial (`payloadEntity... ??`); not strict zod inner-entity; documented.** 
## `subscription.charged`
`app_webhook_apply_subscription_charged`. **P9.9 fixed `0034`: `UPDATE current_period_start/end`.** paid? `billing_invoices` status... `app_webhook_apply_payment_captured` marks paid for payment.captured; `subscription.charged` invoice `'open'`. `handleSubscriptionCharged` `app_webhook_apply_subscription_charged`. `current_period` `current_start`/`current_end`. **P9.4 `new Date()` fallback documented; recommend `created_at`.** 
## Payment/invoice org matching (P9.8, A-04)
org from trusted `provider_subscription_id`, never caller; `app_webhook_apply_payment_captured` invoice-org match + amount + currency + no invoice-ownership-change + `v_invoice` org check + not-paid-without-verified; `billing_payments.organisation_id NOT NULL` + `invoice_id NOT NULL` + `ON CONFLICT(provider,provider_payment_id)`; **no empty UUID; not placeholder; `app_webhook_apply_payment_failed` not reopen paid + not overwrite succeeded; no org mismatch.** `app_webhook_record_billing_event` `subscription reference mismatch`. 
## Payment reconciliation (P9.10)
already-paid/succeeded not overwritten; failed can't reverse; `ON CONFLICT`; `FOR UPDATE`; **P9-DB-001 billing_events RLS + append-only**. 

## Known findings
**`BILLING-INGRESS-001` proxy** (recommended); **claim→effects→mark not single outer tx** (documented); **unknown-sub marked processed** (documented); **authenticated** fixed; **charged period** fixed; runtime envelope partial. 
