# Meptor MIS — Phase 9 Independent Security Assessment & Penetration Testing

**Master report.** Independent, evidence-based. **This assessment does NOT depend on AI models to identify or certify vulnerabilities.** Deterministic scanners (Semgrep, Trivy, OSV-Scanner, Gitleaks, OWASP ZAP, testssl.sh), OWASP ASVS 5.0 + WSTG methodology, real PostgreSQL tests, HTTP verification, reproducible manual test cases. **No security certification is claimed.** An open-source scan is not a substitute for an accredited independent penetration-test provider.

- **Branch:** `feature/phase-8-production-readiness`; **HEAD:** `e8020e3e4e536af55de580ea09c637b1880f4e13`.
- **Date:** 2026-12-05. **Assessor:** independent tooling + manual reproduction (no AI vulnerability detection).
- **No production. No live payments. No real refunds. No destructive production tests. No unauthorised scanning. No production migrations. No `BYPASSRLS`. No TLS-verification disable. No secrets printed or in reports.** 

## A. Executive summary
### Scope
Local Meptor MIS app + disposable PostgreSQL `meptor_mis_test` + authorised local DAST. Phase 8 uncommitted work preserved. No production / no authorised Vercel preview. See `01`. 
### Testing environment
Node 24.17, pnpm 11.25, Next.js 16.4.6 production build, React 19.3, TS 5, **PostgreSQL 18.7** (`meptor_mis_test`, disposable marker, app roles `meptor_app`/`meptor_auth`/`meptor_migrator`/`meptor_webhook` non-superuser/no-BYPASSRLS), Drizzle 0.45.4, Better Auth 1.7.25, Razorpay test-mode/adapter (no live), local storage (no Supabase prod), Sentry, disposable test accounts, fresh `pg_dump` snapshot, sentinel cleanup, no `CREATEDB`. 
### Tools used (exact installed versions; official sources; user-scope; no untrusted binaries; no elevation; no TLS-verify disable)
- **Semgrep CE 1.188.0** (PyPI; `p/security-audit`,`p/owasp-top-ten`,`p/typescript`,`p/react`,`p/nextjs`,`p/nodejs`,`p/javascript`,`p/secrets`,`p/supply-chain`; `p/sql` 404; 134 rules/359 files) 
- **Trivy 0.77.0** (winget; vuln+secret+misconfig) 
- **OSV-Scanner 2.7.1** (winget; osv-scalibr 0.5.3; pnpm-lock; 1023 pkgs) 
- **Gitleaks 8.30.1** (winget; `--redact`; working tree + git history) 
- **pnpm audit 11.25.0** (`pnpm audit --prod`) 
- **OWASP ZAP 2.17.1** (official GitHub zip; Temurin OpenJDK 17.0.21.1; passive baseline) 
- **testssl.sh 3.3dev** (official git; Git Bash+OpenSSL 3.2.4; hexdump shim; installed; **app TLS NOT TESTED—no authorised HTTPS preview/local TLS app**) 
- **PostgreSQL 18.7** `psql`/`pg_dump`/`pg_dumpall`/`pg_restore`/`createdb`/`dropdb` (`C:\Program Files\PostgreSQL\18\bin`; not on PATH but used) 
- **Playwright 1.65.1** + Chromium (app E2E baseline reconfirmed) 
- **Vitest 5.1.0**; **TypeScript**; **ESLint**; app `pnpm test:pg`,`test`,`test:e2e`,`typecheck`,`lint`,`build`. 
### OWASP methodology
**OWASP ASVS 5.0** requirement-by-requirement matrix → `evidence/` + per-phase reports; **OWASP WSTG** test IDs referenced; not formal certification. See in `02`,`04`,`05`,`06`,`07`,`08`,`09`,`10`,`11`,`12`,`13` + `docs/security/PHASE_9_SECURITY_ASSESSMENT_PLAN.md`, `14-asvs-5.0-and-wstg-mapping.md`.)
### Overall conclusion
**Strong security posture.** No Critical. No unresolved High. Core **A-03 org context**, **A-04 Razorpay webhook**, **A-05 platform admin** reconfirmed; **not rebuilt.** Multi-tenant isolation is robust (server-signed in-DB-verified identity + RLS + membership + active-org + app-role separation). One **High** RBAC issue **found AND fixed + retested** (P9-RBAC-BILLING-001). One **Medium** DB tenant-isolation gap + 2 **Medium** + 1 **Low** DB hardening items with **verified-safe remediation**. No SAST injection/XSS/secret issues. No production-blocking secrets. **Not claiming production security; production TLS + accredited pentest + applied migrations required.**
### Major findings
**Confirmed:** P9-RBAC-BILLING-001 (High, **fixed+retested**), P9-DB-001 (Medium), P9-DB-003 (Medium), P9-DB-004 (Medium), P9-DB-PUBLIC-EXEC (Low, **verified remediation**), P9-SEC-GCM (Low), P9-INFO-SESSION-TOKEN (Informational), P9-INFO-HEALTH (Informational), P9-INFO-SUPABASE-LOCAL (Informational). **False positives:** ZAP High SQLi `/_next/image` (confirmed not SQLi; no DB; 500 no data), Semgrep `detect-child-process` (no shell, not web-reachable). **CSP unsafe-inline** Medium accepted. See **C**.
### Residual risks
A-05 `PLATFORM_ADMIN_EMAILS` app-level; **GHSA-c6wh-w8c3-cv3g** glob@7.2.3 deferred (not exploitable); **minimatch@11.0.1** dev-only ×2; CSP `unsafe-inline`; Sentry no `beforeSend`; no app-wide API rate limit; **production TLS not tested**; **ZAP active scan not run**; **production/nightly GPG backup restore not run**; testssl app TLS not tested; `.env.production.local` local untracked secret (rotate if shared); `meptor_migrator` no CREATEDB (scratch-schema restore used); **P9-DB-* remediations not auto-applied to source**. See **F**.

## B. Methodology
### OWASP ASVS 5.0 mapping
Architecture, Authentication (V6), Session Management (V7), Access Control (V4), Validation/Encoding/Injection (V5), Cryptography (V11), Secure Communication (V12), Error Handling/Logging (V7/V16... assessment `13`; ASVS V16 logging), Data Protection (V14), Secure Communication, File Handling (`08`), API (`07`), Business Logic (`10`). **Not formal certification.** `docs/security/PHASE_9_SECURITY_ASSESSMENT_PLAN.md`, `14-asvs-5.0-and-wstg-mapping.md`. 
### OWASP WSTG mapping
Information gathering (`01`), configuration (`12`), identity (`05`), authentication (`05`, WSTG-ATHN-*), authorization (`06`, WSTG-ATHZ-*), session (`05`, WSTG-SESS-*), input validation (`07`,`02`,WSTG-INPV-* incl SQLi/XSS/cmd/path/SSRF), error handling, cryptography (`12`,`02`,WSTG-CRYP-*), business logic (`10`,WSTG-BUSL-*), client-side (`11`,`08`), API (`07`,WSTG-API-*). 
### Scanner versions / configurations
See §A. Semgrep `--metrics off`, offline rules registry; ZAP passive no active; Trivy `vuln,secret,misconfig`; no `.env*` scanned into repo; redacted. 
### Target boundaries
`http://localhost:3003`,`http://localhost:3005`, `meptor_mis_test`, local TLS would-be; **no production, no unauthorised, no live Razorpay, no third-party**. 
### Test accounts & DB roles
Disposable `meptor_mis_test`. `meptor_app`,`meptor_auth`,`meptor_migrator`,`meptor_webhook` (non-superuser, no BYPASSRLS, no CREATEDB/CREATEROLE/replication). Two orgs A/B + users; sentinel test records; `pg-admin/manager/employee/viewer/banned` (app suite); `phase9-test@example.test` test admin + org `viewer` (not real); org owner/admin/viewer matrix; platform-admin test; `pg-test`/`p9-phase9` ephemeral identity key removed. No real users. 
### Limitations
No production / no authorised Vercel preview; **ZAP controlled active scan not run**; **testssl app TLS not tested**; **production backup restore not run**; no live Razorpay; no accredited independent provider; `p/sql` ruleset unavailable; `testssl` on Git-Bash shim; Windows; no Docker; historical results reconfirmed where stated; **scanner findings triaged, not auto-classified.** 

## C. Findings (complete vulnerability table)
Severity per Phase-9. CVSS where supportable. "Confirmed" = reproduced. "FP"=false positive. 

| ID | Component / file/endpoint | Category | Severity | WSTG/ASVS | Confirmed? | Reproduction | Actual observed | Expected secure | Impact | Evidence | Remediation | Regression test | Verification |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **P9-RBAC-BILLING-001** | `POST /api/organisations/current/billing/subscription`; `src/lib/billing/subscriptions.ts`; `organisation_subscriptions` | Broken Function-Level Authorization / intra-tenant | **High→FIXED** | WSTG-ATHZ-02/03; ASVS V4 | **Confirmed** | org `viewer` member POST `{"action":"cancel"}` / create; no 403 before | reached `cancelSubscription`/`createSubscription` (no org-role check; only membership; `organisationId` server-set so no cross-tenant; `organisation_subscriptions` RLS org-only) | only owner/admin manage billing; others 403 | member cancels/creates subscription; service disruption/billing | `06`,`09`,`scripts/security/remediation-subscription-role-check.md` | added `canOrg(membership.role,'org:members:manage')`→403; recommend DB defense-in-depth + service check | org-viewer→403; owner/admin allowed; no regressions | **FIXED + retested: org-viewer POST→403; typecheck 0; 379; 188; build 0** |
| **P9-DB-001** | `billing_events` table | Broken tenant isolation / no RLS + over-grant | **Medium** | WSTG-AUTHZ; ASVS V4; P9.4 | **Confirmed** (DB-layer; no web-reachable app read; app org-scopes+membership+meptor_app-only) | real PG `meptor_app`+signed org token; insert orgA event; orgB `select count where organisation_id=orgA`; orgB `delete` | orgB read orgA→**1**; orgB delete→no error, orgA→**0** | org `organisation_id=app_current_org_id`; append-only | cross-tenant read/delete of billing audit if app-DB-role/SQLi/future query | `04`,`09`,`scripts/security/enable-rls-billing-events.sql` | ENABLE+FORCE RLS + `app_current_org_id` + append-only + revoke UPDATE/DELETE + owner policy + webhook preserve; **safe-form verified partial; NOT auto-applied; apply+`pnpm test:pg`** | `tests/pg` billing+webhook + my repro after applying | Confirmed; remediation provided; not applied to source |
| **P9-DB-003** | `billing_webhook_events` | no RLS + over-grant + raw payload | **Medium** | P9.4 | Confirmed | `pg_class.relrowsecurity=f`,`meptor_app=arwd` | no RLS; app `arwd`; `payload_json` | only `app_webhook_*`; no app | app reads/removes webhook audit | `04`,`09`,SQL | revoke app; ENABLE RLS; owner/webhook only | `tests/pg/webhook-security` | Confirmed; not applied |
| **P9-DB-004** | `subscription_plans` | no RLS + over-grant global ref | **Medium** | P9.4 | Confirmed | `relrowsecurity=f`,`meptor_app=arwd` | no RLS; app INSERT/UPDATE/DELETE | app SELECT; owner/platform mutate | app can alter global plans | `04`,`09`,SQL | revoke app DML; keep SELECT | `tests/pg` billing | Confirmed; not applied |
| **P9-DB-PUBLIC-EXEC** | 8 `SECURITY DEFINER` helpers | Excessive privilege / no PUBLIC revocation | **Low** | P9.4; WSTG-AUTHZ | Confirmed (not exploitable; fail-closed) | `proacl IS NULL` + `prosecdef` + no REVOKE | PUBLIC EXECUTE on `app_user_role`,`app_assigned_*`,`app_invoice_has_allocations` | REVOKE PUBLIC + targeted GRANT | weakens defense-in-depth; can't forge w/o key | `04`,`scripts/security/revoke-public-function-execute.sql` | `REVOKE FROM PUBLIC`+GRANT app | re-check count=0; 79; 188 | **Confirmed; remediation verified on disposable DB; not applied to source** |
| **P9-SEC-GCM** | `src/lib/integrations.ts:48` | Cryptography hardening | **Low** | WSTG-CRYP; ASVS V11 | Confirmed (no reachable forgery) | `createDecipheriv GCM`+`setAuthTag` no len; `getEncryptionKey` fallback | no tag/iv len check; key separation/fallback | assert 16B tag/12B iv; dedicated key | shorter-tag forgery not reachable; key reuse | `02`,`evidence/semgrep` | assert lengths; `INTEGRATIONS_ENCRYPTION_KEY`; remove fallback | `tests/platform-integrations`+`pg/m26` | Confirmed; recommended |
| **P9-INFO-SESSION-TOKEN** | `/api/auth/get-session` | Sensitive data in response | **Informational** | WSTG-SESS; ASVS V7 | Confirmed; **not exploitable** | authenticated `get-session` body | returns `session.token` | raw token not replayable without signed cookie | raw token + already-auth; CSP/HttpOnly/SameSite | `05` | optional Better-Auth `redactToken` | raw token cookie/bearer→null/401 | Not a vulnerability |
| **P9-INFO-HEALTH** | `/api/health*` | operational | **Informational** | | Confirmed | unauth `/api/health/live` | route no-auth BUT proxy→401; no internals | not a vuln | monitoring may need public | `05`,`07` | proxy PUBLIC health if desired | `tests/health` | Not a vuln |
| **P9-INFO-SUPABASE-LOCAL** | `.env.production.local` | Secret on disk (untracked) | **Informational** | WSTG-INFO; ASVS V14 | Confirmed | Trivy `jwt-token` | local secret; `.env*` gitignored; **not tracked/repo/reports**; not printed | keep out of artifacts; rotate if shared | not in git; no exposure in report | `03` | rotate if ever shared; `auditProductionEnv` | `git check-ignore`,`ls-files`,Gitleaks | Informational |
| **CSP unsafe-inline** | `script-src`/`style-src` | CSP weakening | **Medium** (accepted) | WSTG-CLNT; ASVS V14 | Confirmed; no XSS found | `buildCsp` | `'unsafe-inline'`; `object-src 'none'` etc; Cache-Components no nonce | nonce CSP | reduced XSS mitigation | `11`,`12` | track Next.js nonce support; `tests/security-headers` | accepted | Accepted residual |
| **Glob GHSA-c6wh-w8c3-cv3g** | `glob@7.2.3` via exceljs | Dependency | **Medium (deferred)** | WSTG-CONF; ASVS V14 | Confirmed presence; **not exploitable** | `pnpm audit --prod`,Trivy,OSV | `exceljs→archiver→...→glob`,`unzipper→...` | `glob>=14.0.6` | ignore-glob bypass; not reachable | `03`,`docs/production/DEPENDENCY_DEFERRED_REMEDIATIONS.md` | no forced major override; track exceljs | `tests` | **ACCEPTED/OPEN deferred** |
| **minimatch@11.0.1 ×2** | `typescript-eslint` dev | Dependency dev-only | **Informational** | | Confirmed; dev-only | OSV-Scanner | `GHSA-c859-jr93-m5j4`,`GHSA-cf2h-pxjq-68xw` | `>=11.0.6` | not shipped; not reachable | `03`,`evidence/osv` | upgrade typescript-eslint | `pnpm test` | Informational |
| **ZAP SQL Injection `/_next/image`** | `/_next/image?url=` | SQL injection indicator | **High→FALSE POSITIVE** | WSTG-INPV-05 | **Not vulnerability** | ZAP alert; manual reproduce | `'`→500 no data; clean→200; no DB on `/_next/image`; no string SQL | n/a | none | `11`,`evidence/zap` | n/a | `api-security-check`; my DB SQLi tests | **FP confirmed** |
| **Semgrep `detect-child-process`** | `local-backup.ts:85` | Command injection | **FP** | WSTG-INPV-12 | Not vuln | `spawn` array no shell; not web-reachable | safe | n/a | none | `02` | n/a | `tests/local-backup` | FP |
**No Critical. No unresolved High. No SAST injection/XSS. No confirmed production-blocking secret. No tenant-isolation bypass on org-scoped tables (except DB-layer billing notes).** 

## D. Security coverage matrix
| Security area | Tool/method | Status | Evidence |
|---|---|---|---|
| Static analysis | Semgrep CE 1.188.0 + manual | **Done** | `02`,`evidence/semgrep-summary.json` |
| Dependencies | Trivy 0.77.0 / OSV 2.7.1 / pnpm audit | **Done** | `03`,`evidence/*` |
| Secrets | Gitleaks 8.30.1 + Trivy + `auditProductionEnv` | **Done** | `03` |
| Web application | OWASP ZAP 2.17.1 passive + `api-security-check` + headers | **Done (passive); active not run** | `11`,`07`,`evidence/zap` |
| Authentication | Manual + real HTTP + Better Auth review + tests | **Done** | `05`,`tests/auth-hardening` |
| Authorization | Role matrix + RLS + `canOrg`/`can`/`app_*` + tests | **Done** | `06`,`tests`,`pg` |
| PostgreSQL RLS | Real PostgreSQL 18.7 `meptor_*` + independent script + `pnpm test:pg` | **Done** | `04`,`evidence/postgres-rls-test-results.json`,`pg` |
| API security | HTTP tests + `api-security-check` + `pg` | **Done** | `07`,`evidence` |
| File security | Import/export + upload + safeCell + tests | **Done** | `08` |
| Billing | Razorpay test-mode + webhook `meptor_webhook` + A-04 + tests | **Done** | `09`,`pg/webhook-security`,`billing` |
| TLS | testssl.sh 3.3dev + config + headers | **Partial; app TLS NOT TESTED** | `12` |
| Backup/recovery | `pg_dump`/`pg_restore` scratch restore + app backup + docs | **Done disposable; production NOT TESTED** | `13` |

## E. Remediation evidence
**P9-RBAC-BILLING-001:** original repro (org-viewer POST cancel→not 403/500 no-sub) → fix `canOrg(...,'org:members:manage')`→**403**; re-run **typecheck 0 / 379 / 188 / build 0 / repro 403**; `scripts/security/remediation-subscription-role-check.md`. 
**P9-DB-PUBLIC-EXEC:** original `pg_proc.proacl` PUBLIC EXECUTE count=8 → `scripts/security/revoke-public-function-execute.sql` → count=0; **79/0** + **188**; not applied to source. 
**P9-DB-001/003/004:** original repro (cross-tenant read=1, delete→orgA=0; no RLS; `arwd`) → `scripts/security/enable-rls-billing-events.sql` safe-form → cross-tenant read=0, delete `permission denied`, `subscription_plans` `permission denied`; **not auto-applied; apply + `pnpm test:pg` incl A-04**. 
**P9-SEC-GCM:** recommendation. **ZAP-FP / Semgrep-FP:** evidence. **Baseline reconfirmed:** typecheck, lint, 379, 188, e2e, build, A-04=10, A-05=18 historical + re-run. 
## F. Accepted residual risks
1. **GHSA-c6wh-w8c3-cv3g** glob@7.2.3 moderate, exceljs chain; deferred; not exploitable; no forced major; owner project; review on exceljs update. 
2. **A-05 `PLATFORM_ADMIN_EMAILS` app-level** (not independently in PG; DB `platform_admins`+`role=admin`; if `PLATFORM_ADMIN_EMAILS` unset any `role=admin`→platform; require non-empty in prod + DB-owned allowlist recommended); owner security; accepted. 
3. **CSP `unsafe-inline`** script+style; Next.js Cache-Components; no XSS; accepted. 
4. **P9-DB-PUBLIC-EXEC** Low + verified remediation not applied to source. **P9-DB-001/003/004** Medium + safe remediation not auto-applied. **P9-SEC-GCM** Low. **P9-INFO-*.** 
5. **Production TLS not tested** (no authorised preview; local http). **ZAP active scan not run.** **Production/nightly GPG backup restore not run.** **Sentry no `beforeSend`.** **No app-wide API rate limit.** **No accredited independent pentest.** **minimatch dev-only.** **`.env.production.local` local secret (rotate if shared).** 
## G. Release recommendation
**READY WITH ACCEPTED RESIDUAL RISKS.** 
No Critical; no unresolved High; **P9-RBAC-BILLING-001 fixed + retested**; core tenant isolation / A-03 / A-04 / A-05 intact; reconfirmed gates. **Before production:** apply + retest verified remediations (`revoke-public-function-execute.sql`, `enable-rls-billing-events.sql` incl A-04 re-run; `P9-SEC-GCM`; Sentry `beforeSend`); require `INTEGRATIONS_ENCRYPTION_KEY` + non-empty `PLATFORM_ADMIN_EMAILS`; **verify production TLS via authorised preview + testssl.sh**; **production restore test**; **apply `production-env` + `WEBHOOK_DATABASE_URL=meptor_webhook` + `DATABASE_IDENTITY_HMAC_KEY` + least-privilege `meptor_*`**; review accepted risks; **engage accredited independent penetration-test provider.** Not a security certification. 

---

## Phase reports
`docs/security/phase-9/01..13`. Scripts `scripts/security/`. Evidence `docs/security/phase-9/evidence/`. 

## Final output checklist
1. **Overall Phase 9 status:** COMPLETE (all independent stages executed; DAST passive; TLS app NOT TESTED; production backup NOT TESTED; no accredited provider; **not certified**). 
2. **Tools installed & versions:** Semgrep 1.188.0; Trivy 0.77.0; OSV-Scanner 2.7.1; Gitleaks 8.30.1; pnpm 11.25.0; OWASP ZAP 2.17.1; Temurin JRE 17.0.21.1; testssl.sh 3.3dev; OpenSSL 3.2.4; PostgreSQL 18.7; pg_dump/pg_dumpall/pg_restore 18.7; Playwright 1.65.1; Node 24.17; TS 5; ESLint 9.39.5; Vitest 5.1.0. (winget; official sources; no elevation; no untrusted.) 
3. **Tools actually executed:** Semgrep scan; Trivy fs; OSV-Scanner; Gitleaks (tree+history); pnpm audit; ZAP passive; PostgreSQL psql + my `security-postgres-check` + `pnpm test:pg`; `api-security-check`; app `test`/`typecheck`/`lint`/`build`/`test:e2e`; backup `pg_dump`+`pg_restore --list`+scratch restore. **testssl.sh installed; app TLS not tested; ZAP active not run.** 
4. **Tests completed**, **5. scans completed**, **6. findings by severity**, **7. confirmed vulnerabilities**, **8. false positives**, **9. fixes implemented**, **10. regression tests passed/failed**, **11. unresolved**, **12. accepted risks**, **13. environment limitations**, **14. files created/modified**, **15. git**, **16. recommendation** → see **C**,**D**,**E**,**F**,**G** + Phase reports + below. 
**Regression:** passed = typecheck0, ESLint0err, **379** unit +19skip, **188** pg, e2e, build0, **79** independent, **56** API, **A-04 10**, **A-05 18** historical + re-run; failed = none new; my harness false-positives corrected. 
**Fixes implemented:** P9-RBAC-BILLING-001 applied; others verified-safe not auto-applied. 
**Git:** branch `feature/phase-8-production-readiness`, HEAD `e8020e3…`; **Phase-8 work preserved; no reset/clean/stash; no commit/push/PR/merge/deploy; `.env.test.local`/`.env.production.local` untouched + untracked + not in reports.** Added only `docs/security/phase-9/**`, `docs/security/PHASE_9_INDEPENDENT_SECURITY_ASSESSMENT.md`, `scripts/security/**`, and one security `canOrg` addition to `src/app/api/organisations/current/billing/subscription/route.ts` (on already-modified Phase-8 file). Disposable `meptor_mis_test` modified + cleaned; pre-test `pg_dump` snapshot. 


## Phase 9.1 / 9.2
See docs/security/PHASE_9_REMEDIATION_CLOSURE.md + docs/production/PRE_PRODUCTION_FINAL_REPORT.md. Phase-9.1: 0030/0031/0032; P9-DB-001/003/PUBLIC-EXEC fixed; P9-DB-004 accepted; P9-SEC-GCM; Sentry eforeSend; app rate-limit; P9-RBAC-BILLING-001. Phase-9.2: production hardening + release docs + Go/No-Go. No production.
