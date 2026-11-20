# Production deployment checklist (simple English)

**Status on 20 Nov 2026: the code is ready; nothing has been deployed.** Do the steps in order. Tick each box only when you
have seen it work. The long explanations are in `docs/DEPLOYMENT.md`; backups are in `docs/BACKUP_RESTORE.md`.

Words used here: **role** = a database login with limited rights. **Pooler** = Supabase's shared door to the database.
**Owner** = the role that can change the database structure.

## A. Before you start (decisions and accounts)
- [ ] Meptor has approved hosting, and the plans allow commercial use (Vercel **Pro**, Supabase **Pro** or higher).
- [ ] Domain chosen, for example `mis.meptor.com`.
- [ ] A password manager is ready. Nothing secret goes into chat, e-mail, Git or screenshots.
- [ ] The code is reviewed and merged by you. (I did not push, merge or deploy anything.)
- [ ] On your computer: `pnpm install`, then `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm test:pg`, `pnpm test:e2e:pg` all pass.

## B. Supabase
- [ ] Create the project in **Mumbai (ap-south-1)**. Turn on daily backups (and Point-in-Time Recovery if possible).
- [ ] SQL Editor: run `docs/production/01-create-roles.sql` after replacing the 3 passwords. Save them in the password manager.
- [ ] From your computer, set the owner connection (session pooler, port 5432) in the PowerShell window and run `pnpm db:migrate`.
      It must end with "Done: schema is up to date".
- [ ] Run `docs/production/03-grants-after-migration.sql` as `meptor_migrator` (use `psql`).
- [ ] SQL Editor: run `docs/production/04-verify.sql`. Every answer must match the "Expected" line above it.
- [ ] Settings -> API: remove `public` from the Data API schemas.
- [ ] Storage: create bucket `mis-imports`, **Public bucket OFF**, 10 MB limit. No storage policies.
- [ ] Run `pnpm storage:check --roundtrip` (with the three SUPABASE values set in that window only). Every line must say PASS.

## C. First administrator
- [ ] Create the admin with `pnpm admin:create` exactly as in `docs/DEPLOYMENT.md` section 2.7 (uses the app and auth roles).
- [ ] Do **not** put `SETUP_TOKEN` in Vercel. (It was already removed from the local `.env.local`.)

## D. Vercel
- [ ] Import the repository. Framework Next.js. Region **sin1** (pinned in vercel.json; use the region nearest your Supabase project). Max function duration 60 s.
- [ ] Add the Production variables listed in `docs/DEPLOYMENT.md` section 1 (and nothing else).
      Most important: `DATABASE_URL` (app role, **session pooler port 5432**), `AUTH_DATABASE_URL` (auth role), `DATABASE_PREPARE=false`,
      `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` (https), `STORAGE_DRIVER=supabase`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.
- [ ] Do **not** add: `SETUP_TOKEN`, `DATABASE_MIGRATION_URL`, `AUTO_MIGRATE`, any `DEMO_`, `TEST_`, `E2E_` value.
- [ ] Save the same list in a text file **outside the project folder** and run `pnpm env:check <that file>`. It must say "No errors".
- [ ] Preview deployments: off, or a separate test database. Never the production one.
- [ ] Add the domain. Check `BETTER_AUTH_URL` is exactly the same address.
- [ ] Deploy.

## E. Test the live site (about 15 minutes)
- [ ] The address opens with the padlock (https). Opening `http://` jumps to `https://`.
- [ ] Sign in as the admin. Browser developer tools -> Application -> Cookies: the session cookie is named `__Secure-mis.session_token`
      and is marked **HttpOnly** and **Secure**.
- [ ] Type a wrong password 6 times in a row: the 6th attempt is refused with "too many requests". Try the same from a phone on mobile
      data: it still works (proves addresses are counted separately).
- [ ] Dashboard opens. Upload a small test CSV in Imports, then use "download original". Open the link again after 10 minutes: it no longer works.
- [ ] Business Development: create a test company, enquiry and quotation (then clear it in agreement with Meptor).
- [ ] Create an **Employee** user: they see only Business Development, only their own assigned work, and cannot open `/weekly`,
      `/candidates`, `/imports`.
- [ ] Sign out in one tab; in another tab click anything: you are sent to sign-in (and API calls answer 401).
- [ ] Vercel logs show no passwords, keys or connection strings.

## F. Backups and safety net
- [ ] First `pg_dump` taken and listed with `pg_restore --list` (BACKUP_RESTORE.md section 2).
- [ ] First file backup taken: `pnpm storage:backup` (section 3).
- [ ] **Restore drill done** into a new empty project and a person signed in there (section 4). Date: ________
- [ ] Agreed with Meptor: how long uploaded spreadsheets and backups are kept.

## G. Known open items (not blockers, but tell Meptor)
- Recruitment data (candidates, employers, income, imports) is protected by the application only, not by the database.
  The Employee role is blocked everywhere in the code and in 29 browser tests, but a future coding mistake could expose it.
  Details: `artifacts/release-qa/SECURITY_AUDIT.md`.
- No two-step login (MFA/SSO) yet.
- No Content-Security-Policy header yet.
- The AI assistant has no per-user request limit (sign-in is required; free models only).
- Items marked **[verify live]** in `docs/DEPLOYMENT.md` can only be proven on the real accounts - this checklist is where you do that.

## H. Routine after go-live
- Every migration: backup, `pnpm db:migrate` (owner), re-run `03-grants-after-migration.sql`, deploy.
- Every quarter: restore drill. Every 90 days: rotate the database passwords and the service-role key (update Vercel, redeploy).
  Rotating `BETTER_AUTH_SECRET` signs everyone out.
