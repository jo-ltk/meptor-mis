# Phase 9.2 — Static Code Security (Semgrep CE + manual review)

**Tool:** Semgrep Community Edition **1.188.0** (installed via official PyPI `pip install semgrep`; Windows). Deterministic; `--metrics off`. No AI.
**Rulesets:** `p/security-audit`, `p/owasp-top-ten`, `p/typescript`, `p/react`, `p/nextjs`, `p/nodejs`, `p/javascript`, `p/secrets`, `p/supply-chain`. **`p/sql` not found (HTTP 404)** — not applied; SQL injection covered by `security-audit`/`owasp-top-ten` + manual raw-SQL review + real PostgreSQL penetration tests (`04`).
**Scope:** `src drizzle scripts` (+ scanned app source, server routes, server actions, DB helpers, security tests). `node_modules/.next/dist/artifacts` excluded. 134 rules, 359 files.
**Repro:** `scripts/security/security-static-scan` (see §Reproducible commands); evidence `evidence/semgrep-summary.json`. Raw output kept outside repo (no secrets).

## Result: 2 findings; both manually triaged. No Critical/High SAST.

### Finding P9-SEC-CHILDPROCESS — **FALSE POSITIVE** (`javascript.lang.security.detect-child-process`, `src/lib/backup/local-backup.ts:85`)
- `spawn(cmd, args, { windowsHide: true })`. `child_process` from an internal `cmd`. **No `shell:true`.** `args` passed as array (no shell interpretation). `cmd` internally constructed (`pg_dump`,`pg_dumpall`,`tar`,`gpg`,`PG_BIN_DIR`/`BACKUP_GPG_PATH`). Not reachable from any HTTP request; `BACKUP_*` env are operator-controlled. `pgEnv` passes password via `PGPASSWORD` env, **not** on the command line; `redact()` strips secrets from error output. No command injection. **Not a vulnerability.**
- Recommendation (hardening): document; keep no-`shell`.

### Finding P9-SEC-GCM — **LOW** (`javascript.node-crypto.security.gcm-no-tag-length`, `src/lib/integrations.ts:48`)
- `createDecipheriv("aes-256-gcm", key, iv)` + `decipher.setAuthTag(Buffer.from(tagHex,"hex"))` without asserting tag length; `encryptSecret` produces a 16-byte tag. **ciphertext+tag are server-generated and stored server-side** (`organisation_integrations.encrypted_secret`, org-scoped, app never returns it; `upsertOrganisationIntegration` re-encrypts; no raw caller-supplied ciphertext path confirmed). **No currently reachable forgery.** Semgrep's concern (shorter-than-expected tag accepted) not demonstrated exploitable here.
- **Remediation (minimal):** assert `iv.length===12`, `tag.length===16`, reject truncated; `decipher.setAuthTag` 16 bytes; reject unexpected `dataHex`. 
- **Key management (hardening, related):** `getEncryptionKey()` = `sha256(INTEGRATIONS_ENCRYPTION_KEY || BETTER_AUTH_SECRET || "dev-only-integrations-key-not-for-production")`. Production requires `BETTER_AUTH_SECRET`≥32 + `assertSecureBaseUrl`, so `dev-only...` fallback is unreachable in prod; BUT reusing `BETTER_AUTH_SECRET` for integration encryption reduces key separation, and `production-env.auditProductionEnv` does not require `INTEGRATIONS_ENCRYPTION_KEY`. Recommend dedicated `INTEGRATIONS_ENCRYPTION_KEY`, require it in production, and remove the `dev-only...` fallback. (GCM tag-length fix independent.)
- **Verification:** existing `tests/platform-integrations.test.ts`, `tests/pg/m26`, `tests/billing` etc.; `pnpm test` + `pnpm test:pg` green.

## Manual review (focus areas) — no additional confirmed issues
**Authentication:** Better Auth; `disableSignUp`; `minPasswordLength:10`/max128; `BETTER_AUTH_SECRET`; `assertSecureBaseUrl` (prod https + BETTER_AUTH_URL); `useSecureCookies`+`__Secure-`; `httpOnly`,`sameSite:'lax'`,`secure`,`Path=/`, no `Domain`, 7-day; session in PostgreSQL; `updateAge`; `getSession` re-checks; `banned`→null; `twoFactor`+`accountLockout`(5/900s); `resetPasswordTokenExpiresIn=3600`; `sanitizeAuthLog` (redacts `params:`, long tokens, `[redacted]`, ≤500); `MISSING_OR_NULL_ORIGIN`; `trustedOrigins`; signed cookie; no client trust. `demo-role-actions` impersonation non-production + `impersonatedBy`. No session fixation (server-side session id; sign-out deletes; no session-id-from-client). 
**Authorization:** `getCurrentUser`; `requirePermission`; `requirePage`; `can()`; `requireOrganisationPermission`; `canOrg`; `resolveActiveOrganisation`; `validateOrganisationMembership`; `app_resolve_user_org`; org-scoped `app_current_org_id`; `app_user_role`; no client-only checks; `runAction`. **See P9-RBAC-BILLING-001** (subscription POST not org-role-gated; membership only) — `06`. Platform admin strict + `app_platform_*` (A-05). 
**Injection:** Drizzle parameterized; `sql` tagged-template; `app_*` use `$1`/`format(%I)` safe; no string SQL concat from user input; **no SQL injection**; React escaping; `dangerouslySetInnerHTML`×1 benign `<style>` `<data-chart>` no user HTML; no `eval`/`Function`; `child_process` no-shell; no path traversal in storage keys (org-prefix + sanitise + `verifyUploadToken`; local storage path-join + reject `..`); no SSRF (`OPENROUTER_BASE_URL` https server env; webhook no outbound fetch `providerFetcher:null`; `/_next/image` allowlist); safe redirects (`next` sanitised; `callbackURL`; no open redirect found); no unsafe deserialization (`JSON.parse` try/catch; zod; no `node-serialize`); XLSX/CSV safe (`cellToPlain` no formula eval; `safeCell`; `detectKind`; hidden-sheet skip; `maxRows`; no ZIP-slip; `.xls/.xlsm/.xlsb` refused; `Papa` `dynamicTyping:false`). 
**Data protection:** no passwords in logs; `sanitizeAuthLog`; `friendlyError` no SQL/stack/row/credential; `apiError`; `console.error` name-only for storage; `app-error` digest; Sentry `sanitize`; no `NEXT_PUBLIC_*SECRET`; `production-env` rejects; no API keys in client; `secretHint` only last-4; no `.env*` tracked; no sensitive cache (`no-store`; `private`); `console.error("Error processing Razorpay webhook", error)` server-side only (see `13`).

## Reproducible commands
```powershell
# Semgrep
semgrep scan --config p/security-audit --config p/owasp-top-ten --config p/typescript --config p/react `
  --config p/nextjs --config p/nodejs --config p/javascript --config p/secrets --config p/supply-chain `
  --metrics off --json --output semgrep.json src drizzle scripts
# project's own gates
pnpm typecheck ; pnpm lint ; pnpm test ; pnpm test:pg   # all green (see master)
```
