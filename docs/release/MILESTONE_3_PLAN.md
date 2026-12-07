# Milestone 3 plan (draft): staging acceptance, then release readiness

Starts when Milestone 2 closes (staging migrated). No production release is part of it.

1. **Staging migration and acceptance** (carried over from M2). With the `meptor_migrator` URL: fresh dump, migrate 0017-0038, grants, verify, `schema:check`. Then a pass against the staging deployment: sign-in, onboarding, organisation switching, two organisations, settings, recruitment import, companies through payments, reports, pagination, audit logs. Use `playwright.staging.config.ts`. Never run `test:pg` there.
2. **Confirm environment wiring.** The owner checks Vercel and Supabase (M2 report 11.1). Remove staging-profile variables from Vercel Production if they are not intended. Give production its own `BACKUP_DATABASE_URL`. Run and restore-test a production backup (read-only dump) before any release.
3. **Release candidate hygiene.** With owner approval, commit the reviewed work in logical commits on the branch. Normalise `drizzle/meta/_journal.json` whitespace, delete stray files and logs, build from a clean worktree, and rerun typecheck, lint, `test`, `test:pg` and `test:e2e:pg`.
4. **Production rehearsal.** Repeat the 0017-0038 rehearsal on a fresh copy of the production dump (done for staging data in M2). Read the production ledger with a migrator role. Order: backup, build `--skip-domain`, migrate + grants, promote. Rollback: promote the previous deployment and restore the dump.
5. **Open risks.** Billing prerender log noise, accepted residual risks (P9-DB-004, `glob` advisory, CSP `unsafe-inline`, no `FORCE RLS`), HTTP-stack cross-organisation tests for every route. Razorpay stays excluded.
