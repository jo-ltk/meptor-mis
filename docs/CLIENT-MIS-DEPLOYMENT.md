# Client MIS: pre-deployment checklist

Nothing here has been run against Supabase, Vercel or production. Follow the project sequence
(`CLAUDE.md`, `docs/DEPLOYMENT.md`, `docs/PRODUCTION_CHECKLIST.md`): **backup → build `--skip-domain` → migrate + grants → promote**,
deploying only from a clean worktree of the reviewed commit, never the shared main folder.

## 0. Decisions (approved by the client)
- [x] Consultant feedback is entered only by Administrator and MIS Manager (`targets:manage`); Viewers read, Employees have no access.
- [x] A blank milestone date keeps the recorded date (no clear-date action); a typed date replaces it and is audited.
- [x] HR status lists stay as configured (`HR_*_STATUSES`), with the "Not recorded" fallback.
- [x] "Other" uses the existing Notes / Remarks field; no extra field.
- [x] Paid Ads = Google Ads + Meta Ads only; every other source stays under Other.
- [x] A conversion = the lead reaches its final configured outcome: Candidate **Joined**, Employer **Joining confirmed**, HR Service **Converted**.
- [ ] Still yours to decide: which deployment gets `MEPTOR_CLIENT_PROFILE=recruitment` (a dedicated client deployment is recommended so
      other users keep the full app; the switch is a runtime variable that changes navigation and pages only), and the release commit
      to deploy (always from a clean worktree of that commit).

## 1. Migrations that will be applied
Production is recorded at **0014** (lead archive). Deploying this branch therefore applies **both**:
- `0015_bd_invoice_corrections` (BD invoice corrections; needs the column grant already in `03-grants-after-migration.sql`)
- `0016_client_mis` (additive: 4 HR columns, 2 target columns, `income_entries.consultant_id`, new `consultant_budgets` with RLS)

No existing column, row or policy is dropped or rewritten. Do not change the identity key (`DATABASE_IDENTITY_HMAC_KEY` / key id).

## 2. Before touching production
- [ ] Fresh database backup (`docs/BACKUP_RESTORE.md`) and a recorded restore point; `pnpm storage:backup` for uploads.
- [ ] Rehearse on an isolated copy or staging (never the QA database used by `pnpm test:pg`): restore the backup, run
      `pnpm db:migrate` as `meptor_migrator`, run `docs/production/03-grants-after-migration.sql`, then `04-verify.sql`.
- [ ] `pnpm env:check <production env file>` passes (only checks; do not paste secrets anywhere).
- [ ] Local gates on the release commit: `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm test:pg` (QA database only).

## 3. Release
1. [ ] Backup taken and verified (step 2).
2. [ ] Build the release commit **without promoting**: `--skip-domain` (new code is not live yet).
3. [ ] Migrate as the owner role: `pnpm db:migrate` (applies 0015, 0016).
4. [ ] Re-run `docs/production/03-grants-after-migration.sql` as `meptor_migrator` (new table `consultant_budgets` needs its grants).
5. [ ] Run `docs/production/04-verify.sql`; confirm `meptor_app` cannot read `identity_verification_keys` and that
       `consultant_budgets` has RLS enabled with four policies.
6. [ ] Set `MEPTOR_CLIENT_PROFILE=recruitment` on the client deployment only.
7. [ ] Promote the build.

## 4. Smoke test after promote (read-only first)
- [ ] Sign in; the sidebar shows only the eight client modules plus Administration; `/quotations`, `/invoices`, `/payments`,
      `/business-development`, `/companies` redirect to the dashboard.
- [ ] Dashboard, Candidate/Employer/HR pages, Income Generation, Weekly and Monthly MIS load; figures match a known past period.
- [ ] Excel export of leads, income and targets downloads; the import template has the new columns.
- [ ] As Admin/Manager on a **test record only**: edit an HR record (status + milestone date), record a payment, save a
      consultant budget; as a Viewer these are refused.
- [ ] No demo or showcase data created in production by this release (`--cleanup` of showcase data is a separate decision).

## 5. Rollback
- Code: re-promote the previous deployment (the migrations are additive; the old code ignores the new columns and table).
- Data: restore from the step 2 backup only if data was corrupted. Do not drop the new columns during rollback.
- Profile only: unset `MEPTOR_CLIENT_PROFILE` to bring back the full navigation.
