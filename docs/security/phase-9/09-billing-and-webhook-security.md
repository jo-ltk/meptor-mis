# Phase 9.9 — Razorpay & Billing Security (test-mode only; no live payments; no real refunds)

**Scope:** `POST /api/webhooks/razorpay`, `src/lib/billing/*`, `drizzle/0025_subscription_billing.sql`, `drizzle/0028_webhook_privileged_functions.sql`, org billing APIs, platform billing APIs. **Razorpay test-mode / adapter abstraction; no live keys; no live payment; no real refund; no production.** A-04 reconfirmed; **not rebuilt**. 
**A-04 baseline reconfirmed:** `pnpm test:pg` webhook-security **10 passed** (A-04) + `tests/billing/webhook-transitions`,`adapter`,`entitlements`,`billing-rls`,`pg/billing-rls`, `e2e/billing`. 

## Razorpay adapter
`getRazorpayAdapter`; `RazorpayAdapter`; **`verifyWebhookSignature(rawBody, signature, headers)` HMAC-SHA256 constant-time**; `RZP_WEBHOOK_SECRET`/`RAZORPAY_WEBHOOK_SECRET` server-only; no secret to client; `API secret never returned`. `RAZORPAY_KEY_ID` public-ish vs secret server-only. 

## Webhook security (`POST /api/webhooks/razorpay`)
- **Raw body** `request.text()` for HMAC (not parsed JSON first). 
- **Missing signature** → **400**; **invalid signature** → **401**; **modified body** → sig mismatch → 401; `x-razorpay-signature` required. 
- **`x-razorpay-event-id` required** → **400**. **Provider not configured**→500. Invalid JSON after sig→400. 
- **Deduplicated events:** `app_webhook_claim_event` `INSERT...ON CONFLICT(provider,provider_event_id) DO NOTHING` + `FOR UPDATE`; `billing_webhook_events(provider,provider_event_id) UNIQUE`; `claim` `new|duplicate|retry`; **duplicate event no duplicate payment**; `app_webhook_apply_payment_captured` `ON CONFLICT(provider,provider_payment_id) DO NOTHING` + existing-payment check; `idempotency_key='razorpay:'+providerPaymentId`. 
- **Concurrent webhook:** `FOR UPDATE` on subscription + invoice; `ON CONFLICT`; `app_webhook_claim_event` `FOR UPDATE`. 
- **Out-of-order events:** `app_webhook_apply_subscription_state`; `app_webhook_apply_payment_failed` **never overwrite succeeded**; `app_webhook_apply_payment_captured`; cancelled/expired skip; **failed/old event cannot reverse successful payment**; `app_webhook_mark_event` `processed|failed`. 
- **Unknown subscription reference** → `app_webhook_resolve_subscription` empty / `subscription reference not found`/RETURN (no create); **unknown payment reference** handled. 
- **Amount mismatch** → `app_webhook_apply_payment_captured` `Amount mismatch` reject; **currency mismatch** reject (3-char + invoice match); amount>0; `p_amount_minor<0` reject. 
- **Payment replay** → dedup; **duplicate invoice** `ON CONFLICT`; **already-paid invoice** not reopened; `app_webhook_apply_payment_failed` not mark paid invoice open. 
- **Failed payment retry** → `app_webhook_apply_payment_failed`; never mark paid without valid sig. 
- **Cancelled subscription** → `app_webhook_apply_subscription_state cancelled`; `app_webhook_apply_payment_captured` skip cancelled/expired. 
- **Suspended organisation** → `app_current_org_id` no access; webhook independent of app org ctx; `app_platform_set_organisation_status` suspended; `app_webhook_*` trusted refs. 
- **Tenant mismatch** → organisation resolved from trusted `provider_subscription_id` in DB, **never caller org**; `app_webhook_record_billing_event` `subscription reference mismatch`; `app_webhook_apply_payment_captured` `invoice/subscription organisation mismatch`. 
- **Payment cannot be marked successful without valid verification.** **Invoice ownership cannot be changed through caller input.** **Cross-org payment info inaccessible.** **Platform billing restricted.** **API secrets never returned.** 
- **`providerFetcher: null`.** **Atomic DB transactions.** **Audit** `billing_webhook_events`,`billing_events`. 
## `meptor_webhook` DB role (A-04)
Dedicated `meptor_webhook`; non-superuser; **no BYPASSRLS**; **no table privileges**; only `EXECUTE` 8 `app_webhook_*` SECURITY DEFINER; `REVOKE FROM PUBLIC`+`meptor_app`; fixed `search_path`; schema-qualified; production `WEBHOOK_DATABASE_URL`=`meptor_webhook`; `getWebhookDb()` prod requires; `getWebhookDb` no PGlite prod. `scripts/pg/create-test-webhook-role.sql`. 
**Confirmed no webhook-role misuse** (tested `meptor_webhook` cannot read user/leads, cannot update org, cannot call `app_platform_*`, cannot exec `app_webhook_*` by app, etc). 
## Billing RLS findings (from `04`)
**P9-DB-001** `billing_events` no RLS+app arwd (High); **P9-DB-003** `billing_webhook_events` no RLS+app arwd (Medium); **P9-DB-004** `subscription_plans` no RLS+app arwd (Medium). Webhook *writes* are hardened (A-04); these are read-side/least-privilege + `billing_events` tenant-RLS gaps. Verified remediation SQL `scripts/security/enable-rls-billing-events.sql`. **Not applied to Phase-8 source.** 
## **Confirmed: P9-RBAC-BILLING-001** (High) — see `06`. `POST /api/organisations/current/billing/subscription` not org-role-gated. 
## Platform billing
`requirePlatformAdmin` + `app_platform_*`; platform invoices/subscriptions read; plans mutate platform-admin; org status `active/suspended` + audit; no org→platform. 
## Not tested / limits
No live Razorpay; no real refunds/payments; test-mode only; no production; `Razorpay` network not called in tests (`providerFetcher:null`, adapter test). 
