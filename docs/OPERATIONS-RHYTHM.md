# Operations Rhythm — Meptor MIS

Light, regular habits so staff data is never lost and surprises are small.
Owner: Joel. Time needed: about 30 minutes a month, plus release checks.

## Before every production release

- [ ] CI green on the PR (typecheck, lint, tests, build)
- [ ] Migrations in the PR reviewed; if any, backup first, then
      `pnpm db:migrate` with the owner/migrator role, then verify
- [ ] Production env checked (`pnpm env:check` against Vercel values;
      never paste secret values into chat/tickets)
- [ ] `AUTH_DATABASE_URL` set to the `meptor_auth` role and `DATABASE_URL`
      to the restricted `meptor_app` role — the app now refuses to start
      in production otherwise (RLS protection)
- [ ] Public demo sign-up state is deliberate: it is ON by default during the
      current testing period (each sign-up gets its own isolated demo org);
      after testing set `DEMO_SIGNUP=off` in Vercel env and redeploy, then
      confirm /get-started shows sign-up closed. `AI_ASSISTANT_ENABLED` unset
      (normal) or `off` only as a
      deliberate deployment-wide kill switch — the per-organisation opt-in is
      Settings → AI assistant (owner/admin), off by default
- [ ] Deploy, then smoke test: login, dashboard, add + edit a lead,
      weekly report, one invoice PDF
- [ ] Note the release in a changelog staff can see

## Weekly (5 minutes)

- [ ] Dependabot PRs reviewed/merged (security ones first)
- [ ] Backup workflow last run is green
- [ ] Sentry: any new errors staff would have seen?

## Monthly (30 minutes)

- [ ] **Restore drill:** restore the latest backup into a throwaway
      database, login, confirm recent data is present. A backup that was
      never restored is not a backup.
- [ ] Dependency updates merged; app still passes CI
- [ ] Review who has admin/platform-admin access; remove anyone who left
- [ ] Confirm platform admin has 2FA enabled (required in production)
- [ ] Check Vercel/Supabase plan limits (connections, storage, bandwidth)

## When something breaks

1. Note the time, page, user and exact error. Screenshot if possible.
2. Check Sentry and Vercel logs for that time.
3. If data looks wrong, stop editing that record and export/screenshot it
   before trying fixes.
4. If the site is down for everyone: check Vercel deployment status and
   Supabase project status (paused project = site down) first.
5. Roll back to the previous Vercel deployment if a release caused it;
   database migrations are not rolled back by redeploying — restore from
   backup only as a last resort, with the owner role.

## Secrets and access rules

- Repo stays private. Secrets live only in Vercel/GitHub/Supabase settings.
- `MIS_ALLOW_UNSAFE_DB_ROLE=1` is an emergency override only. If it is ever
  set, remove it the same day the DB role is fixed.
- New staff: invite with the lowest role that does their job.
- Leaving staff: disable account the same day.
