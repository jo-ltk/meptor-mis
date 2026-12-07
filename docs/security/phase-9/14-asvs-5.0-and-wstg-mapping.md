# Phase 9.14 — OWASP ASVS 5.0 Requirement-by-Requirement Evidence Matrix + WSTG Mapping

**Not formal ASVS certification.** Status: **Covered** (evidence + tested), **Partial** (with note), **N/A**, **Gap**. Cross-refs to Phase-9 reports + app code + tests. 

## OWASP ASVS 5.0 (selected relevant requirements)
### V1 Architecture, Design & Threat Modeling
| Req | Status | Evidence |
|---|---|---|
| Separation of trusted/untrusted; server-side controls; defense-in-depth; least privilege | Covered | `proxy` optimistic + server re-check; `getCurrentUser`; RLS; `app_*`; `meptor_*` roles; `01`,`04`,`12`. (Gap noted P9-DB-*.) |
| Multi-tenant isolation | Covered | `app_current_org_id`, membership, signed ctx, org RLS `WITH CHECK`; `04`. (P9-DB-001/003/004.) |
| No secrets in code; key mgmt; separation | Covered/Partial | `auditProductionEnv`, `sanitizeAuthLog`, `.env*`, `DATABASE_IDENTITY_HMAC_KEY`, webhook secret, `BETTER_AUTH_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, `identity_verification_keys`. (P9-SEC-GCM key separation recommendation.) |
| Safe failure / fail-closed | Covered | `app_*` NULL→deny; `friendlyError`; `SessionEndedError`; `PermissionError`. |
### V4 Access Control
| Req | Status | Evidence |
|---|---|---|
| Server-side access control; deny by default | Covered | `require*`,`can`,`canOrg`,`app_*`,RLS default-deny; `04`,`06`. |
| Object-level authorization (BOLA/IDOR) | Covered | membership + org-scoped + `app_assigned_*`; `07`. |
| Function-level authorization (BFLA) | **P9-RBAC-BILLING-001 fixed** | `06`,`09`. |
| Admin / platform separation; no privilege escalation | Covered | `app_user_role` DB; can't set role; `platform_admins`; A-05; **P9-DB-PUBLIC-EXEC remediation**. |
| Org boundary; no cross-tenant | Covered | `app_current_org_id`; `WITH CHECK`. (P9-DB-001.) |
### V6 Authentication
| Req | Status | Evidence |
|---|---|---|
| Email+password; min length 10; no public signup; no hardcoded; reset; not broken | Covered | `05`. |
| Credential storage (hashing) Better Auth | Covered | Better Auth; no plaintext; `account`. |
| Anti-brute-force rate limit; lockout; not attacked | Covered (code) / Not tested (no spraying) | `05`. |
| Multi-factor (2FA TOTP + recovery + lockout) | Covered | `twoFactor`,`accountLockout`; `05`. |
### V7 Session Management
| Req | Status | Evidence |
|---|---|---|
| Server-side session; secure cookie `HttpOnly`,`SameSite=Lax`,`Secure`,`__Secure-`,`Path=/`,no domain,7d; logout invalidation; no fixation; reuse-after-logout denied | Covered | observed `Set-Cookie`; `05`. |
| `MISSING_OR_NULL_ORIGIN` CSRF; `form-action 'self'`; `SameSite=Lax` | Covered | `05`. |
| Session token not in localStorage; `get-session` raw `session.token` not replayable | Covered/Partial | **P9-INFO-SESSION-TOKEN** informational; `05`. |
| Role/org re-evaluated per request; no cached client role; org switch revalidate | Covered | `getCurrentUser`,`app_user_role`,`resolveActiveOrganisation`,`switchActiveOrganisation`; `05`,`06`. |
### V5 Validation, Encoding, Injection
| Req | Status | Evidence |
|---|---|---|
| Server validation; `zod`; type/format/length; `uuid`; `CURRENCY`; enum; `bodySizeLimit`; upload limits | Covered | `02`,`07`,`08`. |
| SQL injection prevention; parameterized; safe `app_*`; no dynamic SQL | Covered | `02`,`04`,ZAP-FP `/_next/image`. |
| XSS; output encoding; React; `dangerouslySetInnerHTML`×1 benign; CSP | Covered / CSP `unsafe-inline` Medium | `02`,`11`,`12`. |
| Command injection; no shell; path traversal; SSRF; unsafe deserialization | Covered | `02`,`08`,`storage`,`webhook providerFetcher null`,`https`. (Semgrep child-process FP.) |
| Open redirect; safe redirects | Covered | `05`,`07`. |
| File handling safe (see V12 `08`) | Covered | `08`. |
### V11 Cryptography
| Req | Status | Evidence |
|---|---|---|
| Strong algorithms; no weak; no custom; TLS; secure keys; `pgcrypto`/sha256 HMAC; AES-256-GCM; HS256 JWT | Covered | `02`,`12`,`04`. |
| `setAuthTag` length; `INTEGRATIONS_ENCRYPTION_KEY` separation; no `dev-only` prod fallback | **P9-SEC-GCM Low** recommendation | `02`. |
| Secrets not logged; `sanitizeAuthLog`; `redact` | Covered | `13`. |
### V12 Secure Communication
| Req | Status | Evidence |
|---|---|---|
| HTTPS; HSTS; TLS; `upgrade-insecure-requests`; `assertSecureBaseUrl` prod https; `Secure` cookies; no downgrade | Covered config / **app TLS NOT TESTED** | `12`. |
| CORS restrictions; no `*`; no credentials+wildcard; `Origin` | Covered | `07`,`11`. |
| Cache-control sensitive `no-store`; no public sensitive cache | Covered | `12`,`07`,`08`. |
### V14 Data Protection
| Req | Status | Evidence |
|---|---|---|
| No excessive data; no secrets in response; `secretHint`; `encrypted_secret`; not `payload`; no `identity_verification_keys`; `production-env` no `NEXT_PUBLIC_*SECRET` | Covered | `02`,`07`,`09`. |
| `session.token` returned not replayable | Covered/Partial | **P9-INFO-SESSION-TOKEN**. |
### V13 API & Web Service + V4
| Req | Status | Evidence |
|---|---|---|
| API authn/authz; validation; response filtering; methods; pagination limits; rate limit (auth/assistant; note no app-wide); CORS; sensitive headers; no internals | Covered | `07`. |
### V16 Logging & Error Handling
| Req | Status | Evidence |
|---|---|---|
| Logging; no sensitive in logs; `sanitizeAuthLog`; `friendlyError`; no stack to user; `app-error` digest; `redact`; `Sentry` (recommend `beforeSend`); auditable financial; `audit_logs` | Covered/Partial | `02`,`13`. (P9-DB-001; Sentry `beforeSend` rec.) |
### V8 Data & V9 Communication & V10 Malicious Code & V3 Session... summary
No confirmed malicious-code; no client-only trust; no `eval`; safe `JSON.parse`; no `dangerouslySetInnerHTML` injection; no `localStorage` secrets; `server-only`. 
### V17/V18 Business Logic + V19/V20 API... 
`10`,`09`,`07`. 
## OWASP WSTG mapping (identifiers)
- **Information Gathering WSTG-INFO-*** `01`. **Configuration WSTG-CONF-*** `12`. **Identity WSTG-IDNT-*** `05`. **Authentication WSTG-ATHN-*** `05`. **Authorization WSTG-ATHZ-*** `06`. **Session WSTG-SESS-*** `05`. **Input Validation WSTG-INPV-*** SQLi/XSS/cmd/path/SSRF/XXE/SSI `02`,`07`,`08`. **Error Handling WSTG-ERRH-*** `02`,`13`. **Cryptography WSTG-CRYP-*** `12`,`02`. **Business Logic WSTG-BUSL-*** `10`,`09`. **Client-side WSTG-CLNT-*** `11`,`08`,`12`. **API WSTG-API-*** `07`. 
## Gaps / partials (tracked)
CSP `unsafe-inline`; P9-DB-001/003/004 + P9-DB-PUBLIC-EXEC (remediation); P9-SEC-GCM; P9-INFO-*; **production TLS not tested**; **ZAP active not run**; **production backup not tested**; no app-wide rate limit; Sentry `beforeSend`; A-05 app-level; glob deferred; minimatch dev. 
