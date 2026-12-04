# Phase 8 Infrastructure Report

## Summary

Phase 8 prepares Meptor MIS for production deployment on Vercel (`sin1`) and Supabase PostgreSQL.

## Git Dependency Status

- **Base branch**: `feature/phase-7-subscriptions-billing` (`f8c365d`)
- **Phase 8 branch**: `feature/phase-8-production-readiness`
- **PR #13 status**: Not merged into local `main` (`c81f2ba`). Remote GitHub API access was blocked in this environment by TLS root certificate validation (`SEC_E_UNTRUSTED_ROOT` / `x509: certificate signed by unknown authority`), so PR #13 must be merged before merging Phase 8.

## Implemented in Phase 8

1. **Health Endpoints**
   - `GET /api/health/live`: Liveness probe returning `200 OK` with timestamp.
   - `GET /api/health/ready`: Readiness probe executing `SELECT 1` with a 3-second timeout, returning `200 OK` or `503 Service Unavailable` without leaking credentials or internal SQL errors.
   - `GET /api/health`: Delegates to readiness probe.
   - Covered by `tests/health.test.ts` (4/4 passing).
2. **CI Pipeline**
   - `.github/workflows/ci.yml`: Runs `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm build` on `main` and `feature/**` pushes and PRs to `main`.
3. **Security & Dependency Audit**
   - `pnpm audit --prod`: 0 known vulnerabilities.
   - `next.config.ts` security headers verified (`CSP`, `HSTS`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `COOP`).
4. **Operations Documentation**
   - `docs/PRODUCTION_DEPLOYMENT_RUNBOOK.md`
   - `docs/DATABASE_BACKUP_AND_RECOVERY.md`
   - `docs/MONITORING_AND_ALERTING.md`
   - `docs/PRODUCTION_ENVIRONMENT_VARIABLES.md`
   - `docs/INCIDENT_RESPONSE_RUNBOOK.md`

## Manual Actions Required

1. Merge PR #13 (`feature/phase-7-subscriptions-billing`) into `main`.
2. Resolve Vercel Git author permission issue if still present in Vercel Project Settings.
3. Configure Vercel project-level concurrency/instance limits to stay within Supavisor's `pool_size` (15).
4. Configure Sentry alert rules and uptime monitors against `/api/health/ready`.
5. Run `pnpm env:check` against production environment variables before go-live.
