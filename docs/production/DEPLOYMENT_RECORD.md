# Production deployment record

| | |
|---|---|
| Production URL | https://meptor-mis.vercel.app |
| Deployment date | 20 Nov 2026 |
| Git commit deployed | `28a7bd5` on branch `codex/business-development-module` (deployed from the local working tree with `vercel deploy --prod`; the Vercel project is also connected to `jo-ltk/meptor-mis`) |
| Vercel | Hobby plan (see risks), function region `sin1` (`vercel.json`) |
| Supabase | project `tbhrexboazmkfhfwbjxz`, region ap-southeast-1 (Singapore) |

No secret values are recorded here. Secrets live in Vercel's encrypted settings and in a local folder outside the repository.

## Verified live (evidence gathered 20 Nov 2026)

**Database (Supabase)**
- Roles `meptor_migrator`, `meptor_app`, `meptor_auth` created; no superuser/createdb/createrole/replication/bypassrls; members of no other role.
- `pnpm db:migrate` run as `meptor_migrator` on an empty database: "schema is up to date and default configuration is present"; 10 migrations applied.
- `03-grants-after-migration.sql` applied; `04-verify.sql` all as expected (0 tables without RLS, tables owned by the migrator, auth role sees only its 5 tables, `anon`/`authenticated` see nothing, app role cannot delete BD history).
- App and auth roles log in; app role sees 0 rows of session/account/verification and cannot create tables.

**Storage**
- Private bucket `mis-imports` (10 MB limit, spreadsheet/CSV MIME types). `pnpm storage:check --roundtrip`: all 10 checks PASS, including: anonymous/public URL refused, unsigned download refused.
- Production uses `STORAGE_DRIVER=supabase`; local storage is refused on Vercel by the code.

**Site**
- HTTPS; `http://` redirects (308) to `https://`; HSTS and security headers present.
- First admin created with `pnpm admin:create` (no `SETUP_TOKEN` in production); sign-in works; cookie is `__Secure-mis.session_token`, `HttpOnly`, `Secure`, `SameSite=Lax`.
- Signed-out requests: pages redirect to `/login`; APIs answer 401. After sign-out the old cookie is rejected (pages redirect to `/login`, APIs 401).
- Admin: all recruitment pages (dashboard, imports, history, weekly, monthly, reports, candidates, user admin) and all Business Development list pages load completely in 1-3 s.
- Excel export (weekly, monthly, income) returns valid `.xlsx` files; the import template downloads.
- Employee role (temporary test user, since removed): every recruitment/admin page redirects to `/business-development?denied=1` with no page content; export, template and assistant APIs answer 403.
- Login rate limit: 5 wrong passwords answer 401, the 6th and later 429.
- No secret patterns in ~560 KB of rendered responses or in the last 40 minutes of runtime logs.

## NOT tested (do not treat as passing)
- Business Development workflows end to end in the live UI: create company, enquiry, quotation, work order, invoice, payment (server actions; only page loads were checked live; these are covered by the real-PostgreSQL QA on the test database).
- Excel **import** upload, "download original" and signed-link expiry in the live UI (storage round trip itself passed at API level).
- The `leads` export (needs parameters).
- Rate limiting from two different networks (checks that client addresses are counted separately).
- Session expiry by time (sign-out revocation was tested; the 7-day expiry was not).
- Preview deployments: Preview has no environment variables set, but Vercel Authentication / preview-off was not confirmed.
- **Backup and restore drill**: not done. `pg_dump`/`pg_restore`/`psql` are not installed on the deploying machine. `pnpm storage:backup` was not run.
- Supabase automatic backups / PITR status and retention were not checked (plan not verified).

## Problems found and fixed during deployment
1. `pnpm storage:check` crashed (top-level `await` under CommonJS). Fixed by wrapping in `main()`.
2. Supabase's transaction pooler (port 6543) silently drops queries when more simultaneous queries are issued than the pool size (the report pages issue 5-8). Pages hung until Vercel's 300 s timeout; the dashboard threw `toISOString` errors from mis-delivered results. Reproduced outside the app (10 parallel queries, half never returned on 6543; 20 of 20 returned on the session pooler 5432). **Runtime URLs now use the session pooler, port 5432**, `DATABASE_POOL_MAX=3`, and the app closes idle connections after 5 s (`src/db/index.ts`).
3. Vercel CLI uploaded the local database folder and build output. `.vercelignore` added.
4. Two builds were killed by Vercel for running out of memory (Turbopack, 8 GB machine); a clean build (`--force`) succeeded. Expect this may recur; if it does, retry with `vercel deploy --prod --force`.

## Remaining risks
- **Vercel Hobby** is personal/non-commercial per Vercel's terms, and has lower limits (the 60 s function duration advised in DEPLOYMENT.md needs Pro). Move to Pro before client use.
- Supabase's secret key and the first database password candidate were pasted into a chat during setup. **Rotate the Supabase secret key** (and update `SUPABASE_SERVICE_ROLE_KEY` in Vercel) now that the deployment works. The three role passwords were never displayed but live in a local file (`C:\Users\joelt\meptor-secrets`); move them to a password manager and delete the files.
- Session pooler connections are limited (default pool ~15 per role across all instances). Fine for a small team; revisit if usage grows.
- Recruitment data is protected by application code only (see SECURITY_AUDIT.md); no MFA; no Content-Security-Policy; the assistant has no per-user rate limit.
- Builds can run out of memory on the 8 GB build machine (see above).
- Git history on this branch was re-authored for the last commits; older commits carry a different author identity.
