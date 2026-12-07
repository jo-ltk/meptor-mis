# Phase 9.3 — Dependency & Secret Security

**Tools (official sources, user-scope, no untrusted binaries, no elevation, no TLS-verify disable):**
- **Trivy 0.77.0** (winget `AquaSecurity.Trivy`; `trivy fs --scanners vuln,secret,misconfig`). 
- **OSV-Scanner 2.7.1** (winget `Google.OSVScanner`; `osv-scanner scan source --lockfile pnpm-lock.yaml`; osv-scalibr 0.5.3). 
- **Gitleaks 8.30.1** (winget `Gitleaks.Gitleaks`; `--redact`). 
- **pnpm audit 11.25.0** (`pnpm audit --prod`; npm advisory DB). 
- **Semgrep** `p/secrets` + `p/supply-chain` (see `02`).
No Docker. PostgreSQL 18.7, Node 24, pnpm 11.25.0.

## Scans executed & evidence
`evidence/trivy-summary.json`, `evidence/osv-summary.json`, `evidence/pnpm-audit-prod.json`, `evidence/semgrep-summary.json`. Raw scanner output containing secret match strings kept **outside the repo**; secrets redacted; `.env.test.local`, `.env.production.local`, `.env*` never copied into reports; nothing from `.env.test.local` printed. No real secrets in any artifact. Repo `.gitignore` `.env*` (`!.env.example`), `.env.test.local`; verified `git check-ignore` + `git ls-files`. 

### Dependency vulnerabilities (classify Critical/High/Medium/Low/Informational)
**Production (`pnpm audit --prod`, Trivy pnpm, OSV):** exactly **1** known advisory in production dependencies:

| Severity | Package | Affected | Patched | Chain | Reachability / exposure | Safe fix? | Status |
|---|---|---|---|---|---|---|---|
| **Moderate→Medium** (GitHub: moderate; not Critical/High) | `glob` | `7.2.3` (`<=14.0.5`) | `>=14.0.6` | `exceljs@4.4.0 → archiver → archiver-utils → glob@7.2.3`; `exceljs → archiver → zip-stream → archiver-utils → glob`; `exceljs → unzipper → fstream → rimraf → glob` | **`GHSA-c6wh-w8c3-cv3g`** — absolute `ignore` pattern silently bypassed when `root`/`cwd` contains braces (CWE-20/CWE-693). `exceljs` used for XLSX import/export; `unzipper`/`archiver`/`fstream`/`rimraf` transitive. Meptor does not pass user-controlled `ignore` globs nor `root`/`cwd` with braces to `glob`; no user-named temp dirs with braces in `glob`; imports reject ZIP-slip; XLSX input read in-memory. **Not currently exploitable in Meptor.** | **No safe in-place fix.** `glob@7`→`14` is a breaking major; forcing `pnpm.overrides` glob→`>=14.0.6` would need to re-validate exceljs/archiver/unzipper compatibility (instruction: do not force incompatible major override). | **ACCEPTED RISK / OPEN** (deferred, documented in `docs/production/DEPENDENCY_DEFERRED_REMEDIATIONS.md`; matches historical). Re-review when `exceljs` updates or pin verified. **Not silently PASS.** |
**Development-only (OSV-Scanner scans devDependencies; pnpm audit --prod & Trivy suppress):**
| Informational | `minimatch@11.0.1` | `<=11.0.5` | `>=11.0.6`/`11.0.10` | `typescript-eslint@8.72.2 → @ts-morph/common@0.27.0 → ts-morph@26.0.0` (`eslint-config-next`, **devDependency**) | `GHSA-c859-jr93-m5j4` (MODERATE, CVE-2026-140006, `minimatch.escape()` over/under-match), `GHSA-cf2h-pxjq-68xw` (advisory HIGH, CVE-2026-140008, quadratic `mergeRows`). Meptor app does not use `minimatch`; tool patterns not attacker-controlled; **not shipped to runtime**. Separate `minimatch@11.0.10` (via `@sentry/bundler-plugins`, build-time) not affected. | dev-only; upgrade `typescript-eslint` when available; no forced override. | **Informational/OPEN (dev-only)**. |
No Critical/High dependency findings. No new app-dependency CVEs beyond above. `pnpm audit` total deps 418 prod / 668 total; OSV 1023 packages scanned. Lockfile `pnpm-lock.yaml` frozen in CI (`pnpm install --frozen-lockfile`).

### Secrets
- **Gitleaks (tracked working tree + `git` history, `--redact`):** findings are (a) **documented throw-away keys** for isolated local profiles — `scripts/with-env.mjs` (`e2e-test-only-secret...`, `pg-...-not-used-in-production`, `SETUP_TOKEN` `...-not-secret`, shared `DATABASE_IDENTITY_HMAC_KEY` hex `79c6...` for PGlite/e2e/pg only), `src/db/rls.ts` `LOCAL_PGLITE_IDENTITY_KEY` (`79c6...`, "Never valid for a real PostgreSQL database"), `tests/*`, `vitest.config.ts`, `tests/pg/*` test keys; (b) **untracked build output** `.next-codex-release-e2e/**` (not git-tracked; framework preview props + `jose` `private-key` string inside bundled library); **no real production secrets; no customer data.** `identity-key.test.ts` proves production rejects test/short/missing keys. 
- **Trivy secret scan:** **1** finding — `jwt-token` in **`.env.production.local`** (line ~33). This file is **not tracked by git**, is `.gitignore`d (`.env*`), holds local secrets (`SUPABASE_SERVICE_ROLE_KEY`, `VERCEL_OIDC_TOKEN`, `OPENROUTER_API_KEY`, `BETTER_AUTH_SECRET`, `DATABASE_URL`, ...). **Value not printed.** It is not in the repo or history. **P9-INFO-SUPABASE-LOCAL (Informational):** it's a live local secret on disk; recommend keeping it out of any shared/exported artifact and **rotating it** if it has ever been shared; `with-env.mjs pg/e2e` pins production-only keys to empty for isolated profiles; `auditProductionEnv` rejects test keys & `NEXT_PUBLIC_*SECRET`. Semgrep `p/secrets` clean on tracked source. 
- **`.env.example`** (tracked) contains no real secrets. **`.env.test.local`** not tracked; not printed; not in any report. **No secrets in any generated artifact.**

## Remediation policy / CI
Do not permanently fail CI on the deferred `GHSA-c6wh-w8c3-cv3g`. Use explicit severity thresholds + traceable exception (`docs/production/DEPENDENCY_DEFERRED_REMEDIATIONS.md`). Never suppress Critical/High. Provide `scripts/security/security-dependency-scan`. No commit/push.

## Other infrastructure scanning
Trivy misconfig scanner: `num=0` config files, no misconfigurations; no Dockerfile/K8s/Terraform/`vercel.json` issues; `vercel.json` minimal (`regions`); `next.config` headers reviewed (`12`); CI workflows `ci.yml` (permissions `contents:read`, `persist-credentials:false`, `--frozen-lockfile`, no secret echo, build env test-only) + `supabase-backup.yml` (scheduled GPG-encrypted backups, `restore_test`, secrets via GitHub secrets, not committed, `no-role-passwords`, `persist-credentials:false`, `permissions: contents:read`, `environment: production-backup`); `auditProductionEnv`. See `12`,`13`.
