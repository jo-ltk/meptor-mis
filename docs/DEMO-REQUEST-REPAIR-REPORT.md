# Demo request repair report

## Root cause

The earlier implementation depended on `DEMO_REQUEST_WEBHOOK_URL`. That configuration was absent from the local env files and no webhook provider was configured for the form. As a result, the form could not reliably deliver the request and exposed an internal setup message. The prior confirmation styling also did not inherit the Meptor theme correctly.

## Current implementation

- Public form submissions are validated server-side, rate limited, checked against the hidden spam field, and stored in the existing PostgreSQL database.
- The new `demo_requests` table has contact/request fields, lead status, email delivery state, attempt metadata, a unique idempotency key, and lookup indexes. Migration `0046_demo_requests_resend_outbox.sql` adds the table, enables RLS, and grants access only to the server app role.
- Resend notification is attempted after the database transaction commits. Delivery state is persisted; missing configuration leaves the request saved and notification pending; provider rejection marks it failed. Platform administrators can inspect requests and retry a failed/pending email.
- The form reuses the existing Meptor confirmation styles and theme tokens. Confirmation text reports notification only when Resend accepts the message.
- `DEMO_REQUEST_WEBHOOK_URL` is no longer active. See `docs/archive/DEMO-REQUEST-SUPABASE-RESEND-REPORT.md` for configuration and rollout instructions.

## Local setup

Configure `RESEND_API_KEY`, `DEMO_REQUEST_TO_EMAIL`, and `DEMO_REQUEST_FROM_EMAIL` in the local environment (never in browser code). Keep `onboarding@resend.dev` for Resend testing only; production must use a sender on a verified domain. Apply migration 0046 to the intended development database before exercising the form. Do not run migrations against production as part of local setup.
