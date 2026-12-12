# Demo Request: Supabase/PostgreSQL + Resend

## 1. Previous webhook problem

The request route previously depended on `DEMO_REQUEST_WEBHOOK_URL`, but that setting was not configured in the workspace environment. The visitor-facing form therefore could not reliably deliver the lead and displayed internal configuration detail. The new flow removes the webhook dependency: PostgreSQL is the durable record, and Resend is a notification channel.

## 2. Database schema and migration

Migration `drizzle/0046_demo_requests_resend_outbox.sql` creates `public.demo_requests` in the existing application database. It stores the submitted name, email, phone, company, team size, message, selected modules, request intent, lead status, email status/attempts, provider ID, idempotency key, and timestamps. It adds indexes for creation time, lead status, and delivery status. RLS is enabled and browser roles receive no table privileges; the app role is granted access for server-side operations.

Requests remain stored if email delivery fails. The existing `demo_request_submissions` table reserves the submission idempotency key in the same DB transaction, so repeat submissions do not create a second lead or notification.

## 3. API changes

`POST /api/demo-request` bounds request size, validates every field on the server, rejects the honeypot, applies the existing IP rate limiter, stores the request transactionally, and returns its persisted ID. A database failure returns a safe error and does not show the success page. After commit, the route attempts notification delivery and returns the persisted request's email status without exposing secrets or provider details.

## 4. Resend integration

The server uses the official `resend` Node SDK through `src/lib/email.ts`. The administrator notification includes all submitted details, a submission timestamp, HTML and plain text, and uses the requester's address as `replyTo`. The Resend API key and recipient/sender addresses are only read server-side. Production rejects `@resend.dev` senders; configure a sender address from a domain verified in Resend.

## 5. Idempotency and retry

A unique request idempotency key prevents duplicate records. Email sends use `demo-request/<request-id>` as the Resend idempotency key. The delivery status is claimed atomically to prevent concurrent retry sends; stale `sending` claims can be retried after ten minutes. Platform administrators can review saved requests at **Platform â†’ Demo requests** and retry failed or pending notifications. Resend acceptance is recorded as `sent`; a provider error is recorded as `failed`; missing settings remain `pending`.

## 6. Security measures

- Server-side Zod validation and a 12 KB request body limit.
- Existing IP rate limiting plus a hidden honeypot field.
- Unique idempotency at the database and provider layers.
- RLS enabled, with no `anon` or `authenticated` table grants.
- Stored requests and retry operations are only available through platform-admin server routes/pages.
- Generic logs and responses; no request payload, API key, or raw provider error is logged or returned.
- No external webhook, queue service, or new database was added.

## 7. Required environment variables

Set these on the **server only**:

| Variable | Value |
| --- | --- |
| `RESEND_API_KEY` | A newly generated Resend API key (rotate the one pasted into chat before use). |
| `DEMO_REQUEST_TO_EMAIL` | Business inbox that should receive requests, such as `meptormis@gmail.com`. |
| `DEMO_REQUEST_FROM_EMAIL` | Sender permitted by Resend; `onboarding@resend.dev` is for testing, production needs a verified domain. |

Local values belong in .env.local; production values belong in the hosting provider's server environment settings. .env.example contains blank placeholders. I added the supplied local Resend settings to the git-ignored .env.local; I did not change Vercel or send a real email.

## 8. Exact verification results

- `pnpm exec vitest run tests/demo-request.test.ts` â€” passed: 9 tests (PGlite; mocked mail). Covers insertion, validation, duplicate submission, provider failure/retry and stable idempotency, missing configuration, DB failure, rate limiting, honeypot and unauthorized retry access.
- `pnpm exec vitest run tests/email.test.ts` â€” passed: 3 tests with mocked Resend SDK; no real email was sent.
- `pnpm typecheck` â€” passed.
- Targeted `pnpm exec eslint` on the changed route, email, form, admin UI, tests and browser spec â€” passed.
- `pnpm build` â€” passed after marking the database-backed admin page as blocking/dynamic in keeping with the installed Next.js 16 guidance.
- `pnpm exec playwright test e2e/demo-request.spec.ts` â€” not completed: the isolated E2E launcher collided with an already-running Next dev server on port 3004, then its warmup got `ECONNRESET`. Responsive/light-dark browser assertions remain unverified in this run.

No tests used production or QA Supabase, and no real email was sent. Migrations 0045 and 0046 were applied only to the confirmed development/test Supabase project; production was not changed.
## 9. Manual setup

1. The supplied key is now configured locally. Because it was pasted into chat, rotate it in Resend and replace `RESEND_API_KEY` in `.env.local` before relying on it.
2. Local `.env.local` now contains the three server-only values. `onboarding@resend.dev` is for testing only; production must use a verified sender.
3. Migrations 0045 and 0046 were applied to the user-confirmed development/test Supabase project on 2026-12-12. Read-only verification confirmed both tables exist, RLS is enabled for `demo_requests`, and the app policy exists. The local `DATABASE_URL` project reference matches this Supabase project.
4. The local dev server noticed the `.env.local` update. Submit a test request on port 3010 and check the confirmation message and configured inbox.
5. In the platform admin, open **Platform â†’ Demo requests** to inspect stored requests and retry pending/failed notifications.

## 10. Production deployment checklist

- Apply migration 0046 through the approved production migration process after review; this work did not modify production Supabase or deploy anything.
- Configure the rotated `RESEND_API_KEY`, `DEMO_REQUEST_TO_EMAIL`, and verified-domain `DEMO_REQUEST_FROM_EMAIL` as server-only hosting secrets.
- Verify the sender domain in Resend and send a controlled manual message before enabling requests.
- Deploy the reviewed code through the normal release process; none was performed here.
- Submit one controlled request, confirm the database row, the delivered email, accurate confirmation copy, and platform-admin retry access.
- Confirm there are no active `DEMO_REQUEST_WEBHOOK_URL` references in the deployed app configuration.



