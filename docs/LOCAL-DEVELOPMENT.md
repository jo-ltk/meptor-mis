# Local development

No Docker, no cloud account and no Frappe services are needed. The database is **PGlite** – the real
PostgreSQL engine compiled to WebAssembly – stored in a folder under `.data/` (git-ignored).

## Requirements

- Node.js 20+ (tested with 24) and pnpm 11 (`corepack enable`)
- Optional for browser tests: Microsoft Edge or Chrome (Playwright uses the installed browser)

## First run

```bash
pnpm install
pnpm env:init            # .env.local with random BETTER_AUTH_SECRET and SETUP_TOKEN
pnpm db:migrate          # creates .data/pglite (also happens automatically on `pnpm dev`)
pnpm admin:create --email you@example.com --name "Your Name"
pnpm dev                 # http://localhost:3000
```

`admin:create` prints a temporary password unless `ADMIN_PASSWORD` is set. Alternatively open
<http://localhost:3000/setup> and use the `SETUP_TOKEN` from `.env.local` (works only while there are no
users). The development database starts **empty** – upload the template or a CRM export to see reports.

## Environments

| Profile | Command | URL | Database | Uploads | Purpose |
|---|---|---|---|---|---|
| development | `pnpm dev` | :3000 | `.data/pglite` | `.data/uploads` | normal work, starts empty |
| demo | `pnpm dev:demo` | :3001 | `.data/pglite-demo` | `.data/uploads-demo` | synthetic DEMO data, "DEMO DATA" badge |
| e2e | `pnpm test:e2e` | :3002 | `.data/pglite-e2e` (recreated) | `.data/uploads-e2e` | browser tests |

Profiles are applied by `scripts/with-env.mjs`; each uses its own build folder (`.next`, `.next-demo`,
`.next-e2e`) and cookie prefix, so they can run side by side.

### Demo data

```bash
pnpm demo:reset          # delete + rebuild the demo database
pnpm dev:demo
```

The generator creates 140 candidates, 50 employers, 45 HR-service enquiries over ~200 days, imports them as
10 weekly CRM exports through the real import pipeline (so baseline, observed and confirmed history all
occur), plus income with partial payments in INR and AED and monthly targets. Names end with "(DEMO)",
companies start with "DEMO", emails use example.com, phones start +91 00000. It refuses to run outside the
demo profile, in production, or on a database containing non-demo records. Sign-ins
`demo-admin@example.com`, `demo-manager@example.com`, `demo-viewer@example.com`; password from
`DEMO_ADMIN_PASSWORD` or printed once.

## Tests

```bash
pnpm typecheck
pnpm lint
pnpm test                # Vitest: rules, dates, parsing, validation, permissions, import integration (in-memory PostgreSQL)
pnpm test:e2e            # Playwright: login/setup, empty state, import wizard, role enforcement
pnpm build
```

## Using a real PostgreSQL instead of PGlite

Set `DATABASE_URL=postgresql://user:pass@localhost:5432/meptor_mis` in `.env.local`, then `pnpm db:migrate`.
If you use Docker for this, give the container a unique name/port/volume (e.g. `meptor-mis-pg`, port 55432)
and do **not** reuse the Frappe stack's containers or databases.

## Troubleshooting

| Problem | Fix |
|---|---|
| "The local database … is in use by another process" | PGlite allows one process per folder. Stop `pnpm dev` before `pnpm db:migrate` / `admin:create` (the demo and e2e databases are separate folders). |
| Sign-in loops on :3000 / :3001 | Cookies are per profile prefix; clear site data for localhost if you changed `AUTH_COOKIE_PREFIX`. |
| Upload says the link expired | Signed upload URLs last 5 minutes – choose the file again. |
| Start over | Stop the server, delete `.data/pglite` and `.data/uploads`, run `pnpm db:migrate`. |
