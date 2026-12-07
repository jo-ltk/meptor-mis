# Billing Architecture

**Meptor MIS, multi-tenant. Reviewed + minimal hardening; not rebuilt.** 

## Components
- `src/lib/billing/{subscriptions,entitlements,plans,provider,razorpay-adapter,webhook-processor,index}`. `subscriptions.ts` `createSubscription`/`cancelSubscription`/`getActiveSubscription`. `entitlements.ts`. `plans.ts`. `provider.ts`. `RazorpayAdapter`. `webhook-processor`. 
- `src/app/api/organisations/current/billing/*`. `src/app/api/platform/billing/*`. `POST /api/webhooks/razorpay`. 
- Tables `subscription_plans`,`organisation_subscriptions`,`subscription_items`,`organisation_entitlements`,`billing_customers`,`billing_invoices`,`billing_payments`,`billing_events`,`billing_webhook_events`,`usage_records`. 

## Migrations
`0025` + `0026/27/28/29/30/31/32/33/34`. See `BILLING_SECURITY_AND_RLS`. 
## See
`BILLING_SECURITY_AND_RLS.md`,`RAZORPAY_WEBHOOK_LIFECYCLE.md`,`SUBSCRIPTION_ENTITLEMENT_LIFECYCLE.md`,`BILLING_PROVIDER_CONFIGURATION.md`,`BILLING_PLAN_VERSIONING.md`,`BILLING_ARCHITECTURE_HARDENING_REPORT.md`. 
