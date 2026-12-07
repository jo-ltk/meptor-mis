# Meptor MIS — Phase 9.1 Security Remediation & Hardening Closure

**Baseline:** `feature/phase-8-production-readiness` @ `e8020e3…`, substantial uncommitted Phase-8 work **preserved**. No reset/clean/stash. No production migration. No live Razorpay. No commit/push/PR/merge/deploy. No secrets printed/committed. Disposable `meptor_mis_test` snapshotted (`pg_dump`) + restored (tested) + cleaned. 

## Reconfirmed (not rebuilt)
A-03 organisation context + tenant isolation; A-04 Razorpay webhook; A-05 platform admin. Phase-8 baseline preserved. 

## Original Phase-9 finding → final status
| Finding | Severity | Final status | Evidence |
|---|---|---|---|
| **P9-RBAC-BILLING-001** subscription create/cancel not org-role-gated | High | **FIXED AND VERIFIED** (was in Phase 9; retained) | `canOrg(...,'org:members:manage')`→403; org-viewer→403; 403 retest; no regressions |
| **P9-DB-001** `billing_events` no RLS + broad `meptor_app` | Medium | **FIXED AND VERIFIED** | migration `0030`: `ENABLE RLS` + `app_select`+`app_insert`(`app_current_org_id`); append-only; revoke UPDATE/DELETE; grant scripts updated. Repro: cross-tenant read→0, delete→permission denied/intact; **188** + **79** |
| **P9-DB-003** `billing_webhook_events` no RLS + broad `meptor_app` | Medium | **FIXED AND VERIFIED** | `0030` + grant scripts: `REVOKE ALL` app/auth/webhook; only `app_webhook_claim_event`/`app_webhook_mark_event` SECURITY DEFINER; A-04 **10** + **188** |
| **P9-DB-004** `subscription_plans` no RLS + broad `meptor_app` | Medium | **ACCEPTED RESIDUAL RISK** | Global catalogue; app `requirePlatformAdmin` (`createPlan`/`updatePlan`/`deactivatePlan`); **not revoked** to avoid breaking platform-plan DML; recommend `app_platform_*` SECURITY DEFINER + revoke + (optional) RLS. Verified standalone `scripts/security/enable-rls-billing-events.sql`. No cross-tenant data. |
| **P9-DB-PUBLIC-EXEC** PUBLIC EXECUTE on 8 SECURITY DEFINER | Low | **FIXED AND VERIFIED** | migration `0031`: `REVOKE FROM PUBLIC` + `GRANT EXECUTE meptor_app`; count→0; **188** + **79** + A-05 |
| **P9-SEC-GCM** GCM tag-length + key separation/fallback | Low | **FIXED AND VERIFIED** | `src/lib/integrations.ts`: `GCM_IV_BYTES=12`,`GCM_TAG_BYTES=16`, strict hex + `iv.length`/`tag.length`, reject truncated/tampered (generic), dedicated **`INTEGRATIONS_ENCRYPTION_KEY`**, key separation, prod require + no `dev-only` fallback, legacy decrypt + rotation compat. `auditProductionEnv` requires `INTEGRATIONS_ENCRYPTION_KEY`. Tests `tests/phase9-gcm-and-sentry`. **387**. Semgrep still heuristic-flags `setAuthTag` (mitigated; not suppressed). |
| **P9-INFO-SENTRY** Sentry no `beforeSend` | Informational | **FIXED AND VERIFIED** | `src/lib/sentry-sanitize.ts` + `sentry.server/edge` `beforeSend`; `sendDefaultPii` default false; scrub secrets/tokens/auth/cookies/DB URLs/webhook sig/keys + minimise PII; tests. |
| **App-wide API rate limiting** absent | Medium | **FIXED AND VERIFIED** | `src/lib/rate-limit.ts` DB-atomic (`app_rate_limits`, migration `0032`); trusted keys; 429 + `retry-after`; no caller-id trust; no org-bypass; no webhook interference; Better-Auth auth limits retained; `tests`. |
| **CSP `unsafe-inline`** | Medium | **ACCEPTED RESIDUAL RISK** (documented) | Next.js **Cache Components / partialPrefetching incompatible with nonce-CSP**; `script-src 'self' 'unsafe-inline'`,`style-src 'self' 'unsafe-inline'`; but `object-src 'none'`,`frame-ancestors 'none'`,`form-action 'self'`,`base-uri 'self'`,`upgrade-insecure-requests`,`COOP`, no `unsafe-eval` prod, no XSS; recommend tracking Next.js nonce support. HSTS/nosniff/DENY/Referrer/Permissions verified. |
| **GHSA-c6wh-w8c3-cv3g** glob@7.2.3 | Medium | **ACCEPTED RESIDUAL RISK / OPEN (deferred)** | `exceljs→archiver/unzipper→glob@7.2.3`; not exploitable in Meptor; **no forced breaking glob@7→14**; re-checked current tree/patched `>=14.0.6` + exceljs compat; `pnpm audit --prod` still 1 moderate; `docs/production/DEPENDENCY_DEFERRED_REMEDIATIONS.md`. |
| `P9-INFO-SESSION-TOKEN`, `P9-INFO-HEALTH`, `P9-INFO-SUPABASE-LOCAL`, `detect-child-process` FP, `minimatch` dev, `gcm-no-tag-length` heuristic | Informational/Low/FP | **ACCEPTED / FP** | see Phase-9 + `tests`; session token not replayable; `.env.production.local` untracked; no XSS/shell; GCM mitigated. |
| **A-05 `PLATFORM_ADMIN_EMAILS` app-level** | Low accepted | **ACCEPTED RESIDUAL RISK** | unchanged; DB `platform_admins`+`role=admin`; recommend require non-empty in prod + DB-owned allowlist. **Production `auditProductionEnv` currently doesn't require it.** |
| **Production TLS / ZAP active / production backup restore** | env limitation | **NOT TESTED / BLOCKED** | no authorised prod/preview; local HTTP; **testssl installed; app TLS not tested**; ZAP passive done; **production restore not run**. |
| **Backup/recovery (disposable)** | verified | **FIXED AND VERIFIED (disposable)** | `pg_dump` + `pg_restore --list` + scratch restore data_match; app `local-backup` + GitHub `restore_test`; production not tested. |

## Migrations created
`drizzle/0030_billing_tables_rls_and_least_privilege.sql`, `drizzle/0031_revoke_public_security_definer_execute.sql`, `drizzle/0032_app_rate_limits.sql`. `_journal.json` entries 30/31/32. Fresh-database rehearsal + `pnpm test:pg` **188** + `pnpm test` PGlite **387** verify apply cleanly + journal/files agree. 
## Grants changed
`docs/production/03-grants-after-migration.sql` + `artifacts/release-qa/postgres-test-setup.sql` PART2: after broad grant, `REVOKE UPDATE,DELETE,TRUNCATE billing_events FROM meptor_app`,`GRANT SELECT,INSERT billing_events`,`REVOKE ALL billing_webhook_events FROM meptor_app/meptor_auth/meptor_webhook`, `to_regclass`/`pg_roles` guarded; `0031` revoke/regrant PUBLIC; `0032` `app_rate_limits` grant + RLS; `meptor_webhook` unchanged no-table; no BYPASSRLS. `docs/production/04-verify.sql` updated. `docs/production/DEPENDENCY_DEFERRED_REMEDIATIONS.md`. **Production note:** grant scripts run AFTER migrations. 
## P9-SEC-GCM
See above. `INTEGRATIONS_ENCRYPTION_KEY`. Rotation: provide new key + keep `BETTER_AUTH_SECRET`/old until re-encrypted; `encryptSecret` uses new; `decryptSecret` tries list. `docs`. 
## Sentry
`beforeSend`, `src/lib/sentry-sanitize.ts`. 
## Rate limiting
`app_rate_limits`, `rateLimit`/`enforceRateLimit`, trusted keys, `429`+`retry-after`, applied billing; documented others; Better-Auth `rate_limit`. **No webhook interference.** 
## CSP
Accepted `unsafe-inline` w/ Next.js Cache-Components reason; other directives strict. 
## Real PostgreSQL evidence
**188** + **79** + rehearsal + grant checks + repro. **No `BYPASSRLS`.** 
## Regression results
**TypeScript 0; ESLint 0; PostgreSQL 188; Unit 387 passed/19 skipped (baseline 379 + new); PGlite; Production build 0; Semgrep 134/375 2 known-triaged (child-process FP + GCM heuristic mitigated); my independent 79; e2e baseline preserved.** No new regressions. 
## Production-only outstanding actions
Apply migrations + grant script on authorised PG + **`INTEGRATIONS_ENCRYPTION_KEY`** + non-empty `PLATFORM_ADMIN_EMAILS` + `auditProductionEnv`; **`WEBHOOK_DATABASE_URL=meptor_webhook`** + `DATABASE_IDENTITY_HMAC_KEY` + least-priv `meptor_*`; **production TLS testssl on authorised preview**; **ZAP controlled active on disposable staging + snapshot**; **production backup restore test**; **apply P9-DB-004 hardening** (`app_platform_*`+revoke); **apply P9-DB-PUBLIC-EXEC/CSP**; **glob** decision; Sentry remote verify; accredited pentest. 
## Final status / recommendation
No Critical; no unresolved High; **no confirmed cross-tenant database access**; P9-DB-001/003/PUBLIC-EXEC/RBAC-BILLING/GCM/SENTRY/RATE-LIMIT fixed+verified. **READY WITH ACCEPTED RESIDUAL RISKS** pending production-only actions. Not certified. 

## Changed files (Phase 9.1 additions; Phase-8 preserved)
Migrations `0030/0031/0032`, `_journal`. `src/lib/integrations.ts`, `src/lib/release/production-env.ts`, `src/lib/rate-limit.ts`, `src/lib/sentry-sanitize.ts`, `src/sentry.server.config.ts`, `src/sentry.edge.config.ts`, `src/app/api/organisations/current/billing/subscription/route.ts`, `docs/production/03-grants-after-migration.sql`, `docs/production/04-verify.sql`, `artifacts/release-qa/postgres-test-setup.sql`, `tests/pg/rehearsal.suite.ts`, `tests/release-checks.test.ts`, `tests/phase9-gcm-and-sentry.test.ts`, `docs/security/PHASE_9_REMEDIATION_CLOSURE.md`. (No Phase-8 reset; no overwrite.)


## Phase 9.2 addendum
PLATFORM_ADMIN_EMAILS production non-empty + isPlatformAdmin prod fail-closed; uditProductionEnv +INTEGRATIONS_ENCRYPTION_KEY; P9-DB-004 retained accepted (not revoked, createPlan DML; recommend pp_platform_*); PG188/387/TS0/ESLint0/build0 reconfirmed. See docs/production/PRE_PRODUCTION_FINAL_REPORT.md,ACCEPTED_RESIDUAL_RISK_REGISTER.md,PRODUCTION_MIGRATION_EXECUTION_RUNBOOK.md.


## Phase 9.3 addendum
 033 one-current-subscription unique WHERE status IN('trialing','active','past_due');  034 pp_webhook_apply_subscription_charged update current_period_*; subscription.authenticated->trialing not active; proxy PUBLIC /api/webhooks/razorpay (BILLING-INGRESS-001); getPaymentProviderAdapter prod fail-closed (P8.7); subscription_items RLS +  025 journal verified; billing docs docs/production/BILLING_*. PG188/387/TS0/ESLint0/build0 reconfirmed. No live Razorpay; P8.1/8.3/8.4/8.5/8.6/P7/P12/P9.4/P9.5 etc documented not fully.


## Phase 9.4
See docs/production/PHASE_9_4_BILLING_COMPLETION_REPORT.md. Re-confirmed PG188/387/TS0/ESLint0/build0/no new migration; honest status.


## Phase 9.5
See docs/production/PHASE_9_5_BILLING_COMPLETION_REPORT.md. Re-confirmed regression; honest BLOCKED provider items; no Razorpay sandbox creds; no production/live; no new source forced.
