# Incident Response Runbook

## Standard Response Sequence

1. **Detection**: Alert from uptime monitor (`/api/health/ready`), Sentry, or user report.
2. **Immediate Containment**: Prevent further impact (pause deployments, disable affected feature/webhook if needed).
3. **Investigation**: Check Vercel logs, Sentry events, and Supabase database metrics.
4. **Recovery**: Execute targeted fix, rollback, or restore procedure.
5. **Verification**: Confirm `/api/health/ready` returns `200 OK` and core flows succeed.
6. **Post-Incident Review**: Document root cause, timeline, and preventive actions.

## Playbooks

### 1. Application Unavailable
- Check Vercel deployment status and recent releases.
- Roll back to the previous known-good Vercel deployment if a recent release caused the outage.

### 2. Database Unavailable / Connection Exhaustion
- Check Supabase project health and Supavisor pooler saturation.
- Verify `DATABASE_POOL_MAX` and `AUTH_DATABASE_POOL_MAX` are `1` on Vercel and instance concurrency is bounded.
- Restart/redeploy Vercel functions only after confirming pooler capacity.

### 3. Bad Migration
- Do **not** run ad-hoc destructive SQL on production.
- Assess whether a forward-fix migration is safer than rollback.
- If data corruption occurred, follow `docs/DATABASE_BACKUP_AND_RECOVERY.md` in an isolated environment first.

### 4. Billing / Webhook Failure
- Inspect `/api/webhooks/razorpay` errors in Sentry.
- Verify `RAZORPAY_WEBHOOK_SECRET` matches the Razorpay dashboard.
- Razorpay retries failed webhooks; idempotency keys prevent duplicate processing.

### 5. Suspected Security Compromise / Accidental Data Exposure
- Rotate affected secrets (`BETTER_AUTH_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, `RAZORPAY_KEY_SECRET`, `DATABASE_IDENTITY_HMAC_KEY`) immediately.
- Review `audit_logs` and Supabase access logs.
- Notify affected organisation administrators if tenant data was exposed.
