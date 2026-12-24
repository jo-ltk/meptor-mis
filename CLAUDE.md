# Meptor MIS – shared agent instructions

Read `AGENTS.md` first: this is a recent Next.js with breaking changes; check `node_modules/next/dist/docs/` before writing Next code.
Keep this file short. Link to `docs/` instead of copying it (ARCHITECTURE, DATABASE, DEPLOYMENT, PRODUCTION_CHECKLIST, BACKUP_RESTORE, AUTOMATED_BACKUPS, USER-MANUAL).

## Architecture

- Next.js 16 App Router (Cache Components), React 19, TypeScript, pnpm.
- Data: PostgreSQL via Drizzle (Supabase in production, embedded PGlite locally in `.data/`). Auth: Better Auth, no public sign-up; roles Administrator / MIS Manager / Employee / Viewer.
- UI: shadcn (Base UI `base-nova`), `@ui-sdk/*`, Recharts, TanStack Table, React Hook Form + Zod. Spreadsheets: ExcelJS + PapaParse (formulas are never evaluated).
- Two separate workflows that must not share records: **Recruitment** (Excel/CSV import -> validated leads/candidates -> weekly/monthly MIS) and **Business Development** (enquiry -> quotation -> invoice -> payment).

## Where things are

- `src/app/(app)/` pages (`business-development`, `enquiries`, `quotations`, `invoices`, `payments`, `candidates`, `leads`, `imports`, `weekly`, `monthly`, `reports`, `admin`); `src/app/api/` route handlers.
- `src/lib/business-development/{rules,service}.ts` BD logic and money rules; `src/lib/imports/` parse/validate/service; `src/lib/{auth,permissions,session,audit,storage,contact-keys}.ts`.
- `src/db/` schema; `drizzle/` SQL migrations (latest 0064; additive; every file journalled – `tests/migration-journal.test.ts`; check `drizzle.__drizzle_migrations` on a target database before assuming what it has); `scripts/` ops tooling; `tests/` Vitest; `e2e/` Playwright.

## Commands

- `pnpm typecheck`, `pnpm lint`, `pnpm test` (Vitest, in-memory PG), `pnpm test:pg`, `pnpm test:e2e`.
- `pnpm db:generate` / `pnpm db:migrate`; `pnpm env:check <file>`.
- Local prod-mode builds/servers must go through `node scripts/with-env.mjs <profile> ...`; plain `pnpm build` loads `.env.production.local`.

## Rules

- Never read, print, log or commit secrets (`.env*`, tokens, keys, cookies, passwords). Never touch Supabase, Vercel or production data unless the owner explicitly asks.
- Never change the identity/search key (`DATABASE_IDENTITY_HMAC_KEY` / key id) or reintroduce pgcrypto calls in migrations (use `public.app_hmac_sha256`).
- Migrations are additive and reviewed; prod order is backup -> build `--skip-domain` -> migrate + grants -> promote.
- Tenant keys: configuration, document numbers (quote/order/invoice), payment idempotency keys, recruitment/income business keys and `settings` are unique per organisation (0035, 0038). New `ON CONFLICT` targets must include `organisation_id`. Lists use keyset cursors (`src/lib/pagination.ts`); never `limit(N)` silently.
- In RLS policies write `(SELECT public.app_...())`, never a bare `app_...()`: a bare call verifies the identity for every row (0064, `tests/rls-once-per-query.test.ts`). PGlite skips RLS, so time data-heavy work with `tests/pg/large-data.pg.test.ts`.
- Long work (imports) uses `runLongAction` with short `steps.transaction` steps; never read a file or call another service inside a transaction (one DB connection per instance).
- The `user` table is platform-wide: RLS limits it to yourself plus members of the active organisation (0039, `app_is_org_member`), and `src/lib/admin-tenant-guard.ts` (Better Auth `hooks.before`) confines every `/admin/*` auth-plugin call to that organisation. Never add a code path that reads or changes users by bare id.
- Lead edits require the `version` (updatedAt ISO) token. Money, permissions and RLS changes need tests in `tests/` (`bd-money`, `permissions`, `auth-hardening`).
- UI: keep branding subtle (teal #26565D family, no bright green, no global restyling). For ui-sdk tabs use `aria-selected:` not `data-selected:`.
- Deploy only from a clean worktree of a commit, never the shared main folder (it may hold others' uncommitted work).
- Don't add dev tooling (Headroom etc.) as dependencies of the app.

## Known recurring errors

- Playwright times out when another process loads the machine or stray dev servers run; stop them first.
- `pnpm test:pg` wipes the QA staging DB.
- Sign-in is rate limited (5/min per client) in production mode.
- Builds edit `tsconfig.json` includes; revert those lines.

## Working method (adapted from the `claudeism` skill, vkpdeveloper/skills)

- Before the first edit: read `AGENTS.md`/this file and run `git status`; find the nearest existing file doing something similar and copy its shape; grep call sites before choosing an approach; check whether the feature already exists and only needs wiring up.
- Bugs: reproduce first; fix the cause, not where it shows up. When a result looks wrong, suspect the check/test before the code. Don't retry the same command, raise a timeout, or wrap a failure in try/catch to make it go away.

## Tool usage (token-saving)

- Prefer Grep/Glob and ranged `Read` over reading whole large files; use `git diff --stat` before full diffs.
- Run tests with a targeted path first; show only failures (`--reporter=dot` or tail) unless the full output is needed.
- If a tool result contains a `Retrieve more: hash=...` marker (Headroom), call `headroom_retrieve` when the omitted detail matters.
