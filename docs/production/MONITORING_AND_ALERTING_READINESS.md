# Monitoring & Alerting Readiness

**No production Sentry verified.** `docs/MONITORING_AND_ALERTING`,`docs/INCIDENT_RESPONSE_RUNBOOK`. 

## Sentry sanitisation (`src/lib/sentry-sanitize.ts`, `sentry.server/edge`, P9.1)
`beforeSend`,`sendDefaultPii` default false; scrub passwords/tokens/cookies/Authorization/session/`app.identity_token`/DB URLs/`x-razorpay-signature`/API keys/`BETTER_AUTH_SECRET`/`DATABASE_IDENTITY_HMAC_KEY`/`INTEGRATIONS_ENCRYPTION_KEY`/etc; minimise PII; `sanitizeAuthLog`; `redact`; `SENTRY` DSN public not secret; `NEXT_PUBLIC_SENTRY_DSN`. **tests; no test secrets to live Sentry; production delivery NOT TESTED.** 

## What to monitor + proposed alerts (proposed; NOT approved thresholds)
DB outage (`/api/health/ready` `not_ready`/503; `SELECT 1`); app startup/`auditProductionEnv`; `instrumentation` Sentry; `getWebhookDb` prod throw; `friendlyError` 500; Sentry `captureRequestError`. 
**Auth:** sign-in 401/429; `rate_limit`; `twoFactor.accountLockout`; `MISSING_OR_NULL_ORIGIN`. 
**Webhook:** `app_webhook_mark_event failed`,`billing_webhook_events`,`app_webhook_claim_event`,signature 401,unknown. 
**Billing:** `billing_events`,`app_webhook_apply_payment_*`,`app_platform_set_organisation_status`,`app_platform_*`,`subscription` transitions; **Razorpay deferred.** 
**Rate limit:** 429 `app_rate_limits`; Better-Auth. 
**DB role/RLS** `04-verify`. 
## Proposed SLOs (not approved)
5xx rate, p95 latency, webhook processing failure, restore, etc. 

## Incident
`docs/INCIDENT_RESPONSE_RUNBOOK`. escalation. 

## CI/runbooks
`CI_CD_RELEASE_READINESS`. 
