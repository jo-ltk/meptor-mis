# Monitoring and Alerting

## Error Tracking

- **Provider**: Sentry (`@sentry/nextjs` v11.21.0)
- **Configuration**: `src/lib/sentry-dsn.ts` (`NEXT_PUBLIC_SENTRY_DSN` override supported; set to `""` to disable in isolated local/CI profiles).
- **Scrubbing**: Never log passwords, auth tokens, API keys, `DATABASE_URL`, Razorpay secrets, or webhook secrets.

## Health Endpoints

| Endpoint | Purpose | Success | Failure |
| --- | --- | --- | --- |
| `GET /api/health/live` | Process liveness | `200 OK` | `5xx` |
| `GET /api/health/ready` | Database connectivity (`SELECT 1`, 3s timeout) | `200 OK` | `503 Service Unavailable` |
| `GET /api/health` | Alias for readiness probe | `200 OK` | `503 Service Unavailable` |

## Recommended Alerts (Configure in Sentry / Uptime Provider)

1. **Application Unavailable**: `/api/health/ready` returns non-200 for 2 consecutive checks (1-minute interval).
2. **HTTP 5xx Spike**: > 1% 5xx rate over 5 minutes.
3. **Database Connection Exhaustion**: Repeated `connect_timeout` or Supavisor pool exhaustion errors in Sentry.
4. **Billing Webhook Failures**: Any unhandled exception on `/api/webhooks/razorpay`.
5. **Backup Failure**: GitHub Actions `.github/workflows/supabase-backup.yml` failure notification.
