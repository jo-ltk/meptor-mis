# Meptor MIS — Staging verification report (17 Dec 2026, execution attempt)

> **Update, 17 Dec 2026 (after e3d4b88): sections below that say backups are broken are OUTDATED.** The database backup is green (run 50116147989, restore test passed) and the storage backup is green after the branding-key fix. Still true: the staging Supabase project is unreachable. Current state: `MEPTOR-PRODUCTION-READINESS-STATUS.md` ("Infrastructure verification, 17 Dec 2026") and `MEPTOR-REMAINING-ISSUES.md`.

Scope honoured: read-only checks only. **No deploy, commit, push, migration, restore, or settings change was performed** (none was explicitly authorised in this mission). All prior work preserved (now 16 modified + 6 untracked files).

## Decision: READY FOR STAGING (unchanged) — NOT staging-verified, NOT production-ready

Staging verification could not complete because the staging Supabase project is unreachable and Vercel access is blocked (below). Local gates remain green (typecheck/lint PASS after today's storage-backup fix; `release-checks` 18/18).

## 1. Backups — BROKEN since early December (owner action required)

Verified via GitHub API/CLI (`jo-ltk/meptor-mis`), names/metadata only, no secret values accessed:

- Environment `production-backup` exists (branch policy). Secrets present by name: `SUPABASE_DB_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_URL`, `BACKUP_ENCRYPTION_PASSPHRASE`. No repo variables set (defaults apply). `BACKUP_ALERT_WEBHOOK_URL` not set (optional).
- **Last successful run: 1 Dec 2026** (`workflow_dispatch` 46742784913). Artifacts present and unexpired: `meptor-db-2026-12-01T2053Z` (19,914 bytes, GPG-encrypted) and `meptor-storage-2026-12-01T2053Z` (323,620 bytes). That run's restore test passed (full dump→encrypt→decrypt→restore-compare pipeline) — encryption + restore procedure are proven working **as of 1 Dec**. Retention default 30 days → **these artifacts expire ~31 Dec 2026**.
- **Every scheduled run since has failed:**
  - Database job failing since **3 Dec**: `pg_dumpall … FATAL: (EAUTHQUERY) authentication query failed: connection to database not available` via the Supabase pooler (ap-southeast-2). Secrets are present (Configure step passes), so this is a pooler/backend availability or credential-staleness problem — most likely the `SUPABASE_DB_URL` secret no longer matches a live project (password rotated or project superseded around 1–3 Dec). Production app itself responds HTTP 200 (`/login`), so the live app DB path works; the backup secret path does not.
  - Storage job failing since **15 Dec**: `Bucket contains an unsupported object key; refusing to write outside the backup layout.` Root cause identified in code: the app writes branding logos (`branding/<org>/<uuid>.png|jpg|webp|ico`) into the same bucket, but `src/lib/release/storage-backup.ts` only accepted `imports/…` keys. **Fixed locally this session** (key pattern + content types + regression test, 18/18 pass) — but the fix is uncommitted, and the workflow runs from `main`, so nightly storage backups keep failing until it is committed/merged and a run succeeds.
- Failure notifications work (notify job succeeded; issue automation present).

**Owner actions (in order):** (1) check the Supabase project behind `SUPABASE_DB_URL` (paused? password rotated?) and update the secret if stale; (2) authorise commit/merge of the storage-backup fix; (3) dispatch a manual backup run and confirm both jobs + restore test green **before** the 1 Dec artifacts expire.

## 2. Staging configuration — BLOCKED on access

- Staging Supabase project (`cgswknpladbtlwzfyxby`, verified by ref-guard in `scripts/verify-staging-db.ts`): **unreachable**. Pooler: `EAUTHQUERY … connection to database not available`. Direct host `db.<ref>.supabase.co`: DNS `ENOTFOUND`. Consistent with a **paused/suspended free-tier project** (owner must unpause in Supabase dashboard; cannot be done from here). Migration journal therefore **could not be read** — staging migration status remains unknown.
- Vercel: CLI logged in as a personal account without access to the team project (`meptor-mis`, `prj_xY6c…`): `vercel env ls` fails ("Could not retrieve Project Settings"), API returns 403. `.vercel` link left untouched. **Owner action:** re-authenticate the CLI with team access (or verify env names in dashboard), then `vercel env ls preview` (names only) + export→`pnpm env:check`.
- Local `.env.production.local` values are `[SENSITIVE]` placeholders (redacted export) — unusable for live checks, by design. Local `.env.staging.local` correctly points at the staging ref but the project is down (above).
- Production probe (public, read-only): `https://meptor-mis.vercel.app/login` → HTTP 200. Production app is serving.

## 3. Deployment preparation (exact commands, NOT executed)

Prerequisites: commit/merge current diff from a clean worktree; unpause staging Supabase; Vercel team access; staging env audited (`env:check` 0 errors).

```powershell
# 1) Clean worktree of the reviewed commit (never the shared folder)
git worktree add ../meptor-release <reviewed-commit>
cd ../meptor-release
pnpm install --frozen-lockfile
pnpm typecheck; pnpm lint; pnpm test; pnpm audit   # must all pass

# 2) Staging database backup BEFORE migrations (owner DB URL in shell only)
#    Supabase dashboard backup, or: pg_dump --format=custom --schema public --schema drizzle <owner-url> > pre-staging-migrate.dump

# 3) Staging migrations (trusted machine only; never on Vercel)
$env:DATABASE_MIGRATION_URL = "<meptor_migrator staging URL>"   # set in shell, never committed
pnpm db:migrate
pnpm schema:check

# 4) Deploy Preview (staging) without touching Production domain
vercel deploy            # Preview deployment from the clean worktree; env scoped to Preview

# 5) Staging smoke via playwright.staging.config.ts (auth-smoke) + manual checklist
$env:STAGING_BASE_URL = "<preview-url>"; $env:STAGING_QA_EMAIL = "..."; $env:STAGING_QA_PASSWORD = "..."
pnpm exec playwright test --config playwright.staging.config.ts
```

Rollback: Vercel dashboard → previous deployment → Promote to Production (code rollback instant; no DB rollback unless migrations ran — then restore the pre-migration dump into a scratch project first per `MEPTOR-OPERATIONS-AND-RECOVERY-GUIDE.md`). Never edit the migration journal; never disable RLS.

## 4. Lighthouse on staging

Not measured (no staging deployment). Local baselines stand (home mobile 39 / login 81–83 / get-started 75–78; desktop login 99). Run 3× per route on staging before any perf code changes, per `MEPTOR-LIGHTHOUSE-OPTIMIZATION-REPORT.md`.

## 5. What unblocks verification (owner checklist)

1. Unpause staging Supabase project; confirm its journal (`verify-staging-db.ts` then journal SELECT).
2. Fix `SUPABASE_DB_URL` backup secret (project alive? password current?) — test with a manual workflow dispatch.
3. Authorise commit of the storage-backup fix (+ evaluate committing the session diff).
4. Restore Vercel team CLI access; audit Preview env names, then values via `env:check` file export.
5. Authorise staging deploy + migrations explicitly.

---

## Final blocker resolution (17 Dec 2026, second pass) — root causes confirmed

### B1. Database backups — credential drift, then project unavailability

Evidence gathered this pass (GitHub API metadata + run logs; no secret values accessed):

- All four `production-backup` secrets were created **2026-12-01 20:31–20:32 UTC and never updated** (`updated_at == created_at`). The manual dispatch at 20:53 that evening **succeeded end-to-end** (dump → GPG-AES256 pack → upload → decrypt → restore-test vs disposable Postgres). The secret was therefore correct at creation.
- **3 Dec → 15 Dec (every run):** `pg_dumpall … FATAL: password authentication failed for user "postgres"` (pooler `aws-1-ap-southeast-2:5432`). Backend reachable, password rejected. Since the GitHub secret never changed, the **database password on the target project changed after 1 Dec 20:53** (password reset / project restore / credential rotation between 1–3 Dec). If the target is production, Vercel's `DATABASE_URL` was evidently updated at that time (app serves), but the GitHub backup secret was not.
- **16 Dec → present:** `FATAL: (EAUTHQUERY) authentication query failed: connection to database not available`. Pooler can no longer auth against the backend at all — target project paused/unavailable via pooler (or pooler tenant rebuilt). A static-page HTTP 200 from `/login` does **not** prove DB health (that page is prerendered); DB-backed routes must be checked in the dashboard/logs.
- Intended target identity (owner-confirmed in `docs/release/MILESTONE_2_COMPLETION_REPORT.md`): **production = `ctazrgfjmvgyyurvdcre`**, staging = `cgswknpladbtlwzfyxby`. Which ref the secret embeds cannot be verified without revealing it — owner check below. (Historical warning in that report: a local `BACKUP_DATABASE_URL` once pointed at **staging** — confirm the GitHub secret embeds the **production** ref, not the staging ref. Never substitute staging credentials for production.)

**Exact owner correction (values never via chat):**
1. Supabase dashboard → project `ctazrgfjmvgyyurvdcre` → Settings → Database: confirm status **Active** (unpause/restore if paused). Note the current database password policy; reset the database password only if needed (this also breaks Vercel until updated — do both in the same sitting).
2. In the same session, copy the **Session pooler** connection string (port 5432, user `postgres.ctazrgfjmvgyyurvdcre`, host `aws-1-ap-southeast-2.pooler.supabase.com`) — format: `postgresql://postgres.ctazrgfjmvgyyurvdcre:<password>@aws-1-ap-southeast-2.pooler.supabase.com:5432/postgres`.
3. GitHub → Settings → Environments → `production-backup` → secret `SUPABASE_DB_URL`: replace with that string (paste in UI only). If Vercel `DATABASE_URL`/`AUTH_DATABASE_URL` still hold the old password, update them too (Production scope).
4. Actions → Supabase backup → Run workflow (manual dispatch, defaults: storage on, restore test on) → confirm **both jobs green** and DB summary shows restore test PASSED. Only then are backups healthy again.

### B2. Storage backups — branding keys (fix ready, uncommitted)

- Storage job succeeded daily **1 Dec → 14 Dec**; failing from **15 Dec** (`unsupported object key`).
- Root cause: app writes `branding/<org-uuid>/<uuid>.<png|jpg|webp|ico>` into the same bucket (`src/lib/storage.ts` `newBrandingKey`); backup accept-pattern only allowed `imports/…`.
- Fix reviewed this pass (`git diff`): `storage-backup.ts` KEY becomes an alternation with the **identical strict-UUID imports branch** plus a branding branch with strict UUIDs both segments and the same extension set the app generates; content-type mapping extended for images. Arbitrary/traversal keys remain rejected (existing tests cover `../outside.csv`, traversal manifests, duplicates). Regression test added (branding backup+restore round-trip). Re-run today: **18/18 PASS**; typecheck/lint PASS. Narrow, behaviour-preserving for imports.
- Commit commands (**after explicit authorisation only**):
  ```powershell
  git add src/lib/release/storage-backup.ts tests/release-checks.test.ts
  git commit -m "fix(backup): include branding objects in storage backup"
  git push origin main   # workflow runs from main; next scheduled/manual run then covers branding/
  ```
  Then dispatch a manual backup run and confirm the storage job is green.

### B3. Artifact expiry risk (verified via GitHub API, 19 artifacts, none expired)

| Recovery point | Latest artifact | Expires | Risk |
|---|---|---|---|
| Database | `meptor-db-2026-12-01T2053Z` (19,914 B) | **31 Dec 2026 20:55 UTC** | **High** — only DB recovery point; ~14 days left |
| Storage | `meptor-storage-2026-12-14T0858Z` (323,624 B) | 13 Jan 2027 | Medium — jobs failing since 15 Dec |

Encryption verified in `scripts/backup/db-dump.sh`/`pack.sh`: GPG symmetric **AES-256**, S2K-SHA512, checksum manifest inside + `.sha256` sidecar, passphrase ≥24 chars via file (never argv). Retention default 30 days (no repo variables set). Mitigation if B1 slips past ~28 Dec: manually download the 1 Dec DB artifact (owner, GitHub UI → run 46742784913 → Artifacts) to offline storage before expiry.

### B4. Staging Supabase — still unreachable (identity confirmed, status owner-side)

- Identity: staging = `cgswknpladbtlwzfyxby` (owner-confirmed; ref-guards in `scripts/verify-staging-db.ts` / `seed-staging-users.ts`). Do not assume paused — alternatives below.
- Re-probed today (read-only): pooler `CONNECT_TIMEOUT` (previously EAUTHQUERY); direct `db.<ref>.supabase.co` DNS `ENOTFOUND` (previous probe).
- Owner dashboard checks (Supabase → project `cgswknpladbtlwzfyxby`): ① Project status (Active vs Paused — free-tier auto-pause after inactivity; **Restore project** if paused); ② Settings → Database → password still valid / reset if original unknown; ③ Database → Connections: pooler `aws-1-ap-southeast-2:5432` tenant listed healthy. After restore: `pnpm exec tsx --env-file=.env.staging.local scripts/verify-staging-db.ts` (expect OK), then read-only journal check:
  ```sql
  SELECT tag FROM drizzle.__drizzle_migrations ORDER BY id;   -- expect subset of 0000..0050; record head
  SELECT rolname FROM pg_roles WHERE rolname LIKE 'meptor%';  -- expect meptor_app/auth/webhook/migrator (+postgres owner)
  ```
  Isolation proof: staging ref ≠ production ref (`ctazrgfjmvgyyurvdcre`) and staging credentials must fail against production (dashboard connection lists per project).

### B5. Vercel access — instructions only (no relink, no env changes)

Current CLI identity lacks team-project access (403). Restore without touching `.vercel/project.json` (already links `prj_xY6cYJ7uxTnsixM7I4J4ajWVIV4a`):
```powershell
vercel logout
vercel login            # sign in with the account that is a member of the owning team (team_xIcvx…)
vercel whoami           # confirm identity
vercel team ls          # confirm the owning team is listed/selectable
# do NOT run `vercel link` — existing .vercel/project.json is correct
vercel env ls preview   # names/targets only — expect the required set, no values printed
```
Then export Preview values to a file **outside** the repo (`vercel env pull` on owner's machine) and run `pnpm env:check <file>` (prints names/problems only). Dashboard equivalent: Project → Settings → Environment Variables (Preview scope) — compare names/targets; Sensitive values stay hidden by design.

### B6. Staging release commands (prepared, NOT executed)

See §3 above, plus after unblocking:
```powershell
# Pre-deploy checks (clean worktree of reviewed commit)
pnpm typecheck; pnpm lint; pnpm test; pnpm audit; pnpm build
# Staging backup BEFORE migrations: Supabase dashboard backup of cgswknpladbtlwzfyxby (or pg_dump via owner URL in shell)
# Migration inspection (read-only): verify-staging-db.ts + journal SELECT above; compare head vs 0050
# Authorized staging migration only:
$env:DATABASE_MIGRATION_URL = "<meptor_migrator staging URL from dashboard, shell only>"
pnpm db:migrate; pnpm schema:check
# Preview deploy:
vercel deploy
# Smoke + full E2E (staging config needs STAGING_BASE_URL + QA creds in shell):
pnpm exec playwright test --config playwright.staging.config.ts
# PostgreSQL/RLS on staging infra only if a disposable meptor_mis_test exists there (guarded; never test:pg against real staging):
pnpm test:pg
# Lighthouse 3x per route (/, /login, /get-started; mobile + desktop presets) against the Preview URL
# Rollback: Vercel dashboard promote previous deployment; DB restore from pre-migration dump into scratch first if migrations ran
```

### Current Git status

`main` @ `d0299fe`; 16 modified files + 7 untracked reports (incl. this one), all preserved, **nothing committed/pushed/deployed**. Storage-backup fix = 2 of the modified files (above).

### Safe next step (single action)

Owner: open Supabase dashboard → check status of **both** projects (`ctazrgfjmvgyyurvdcre`, `cgswknpladbtlwzfyxby`) → unpause/confirm passwords → update GitHub `SUPABASE_DB_URL` (production session-pooler string) → authorise the storage-fix commit → manual backup dispatch. That one sequence restores backup health and unblocks every downstream staging step. Status remains **READY FOR STAGING** until both backup jobs are green and staging is verified.
