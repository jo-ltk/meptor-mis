# CI: PostgreSQL tests and browser smoke tests

The main CI job (typecheck, lint, unit tests with coverage, build) does not
need a database server. Two more jobs cover what it cannot:

1. **postgres-tests** — `pnpm test:pg` against a real PostgreSQL 17 service
   container, using the restricted roles (`meptor_migrator`, `meptor_app`,
   `meptor_auth`, `meptor_webhook`) on the disposable database
   `meptor_mis_test`. This is the only place RLS, grants, and migration
   behaviour are tested against a real server in CI.
2. **e2e-smoke** — a small Playwright run (`e2e/billing.spec.ts` +
   `e2e/navbar.spec.ts`) against the isolated PGlite e2e server. It proves
   the app boots, setup/login work, and the navbar renders. The full browser
   suite stays a local/manual run; it is too slow for every push.

## If the workflow file could not be pushed for you

The Muse GitHub App does not have the `workflows` permission, so changes to
`.github/workflows/ci.yml` may need to be applied by Joel manually: open
`.github/workflows/ci.yml` on the `chore/code-quality-90` branch (or on
`main` after merging) and paste the two jobs below under the existing
`jobs:` key, at the same indentation as `quality-and-build`. The rest of the
supporting code (`scripts/ci-postgres-setup.mjs`, the setup SQL, the e2e
first-admin fix) is already in the branch, so no other change is needed.
Also apply the two small edits already in the branch's local `ci.yml` if they
are missing on GitHub: Node `22` → `24`, and `pnpm test` →
`pnpm test:coverage` in the quality job.

```yaml
postgres-tests:
  name: PostgreSQL Tests (real server, restricted roles)
  runs-on: ubuntu-24.04
  timeout-minutes: 20
  services:
    postgres:
      image: postgres:17
      env:
        POSTGRES_PASSWORD: ci-postgres-superuser-only
        POSTGRES_DB: meptor_mis_test
      ports:
        - 5432:5432
      options: >-
        --health-cmd "pg_isready -U postgres -d meptor_mis_test"
        --health-interval 5s
        --health-timeout 5s
        --health-retries 10
  env:
    # CI-only dummy passwords for the disposable database. Never reuse elsewhere.
    CI_PG_SUPERUSER_URL: postgres://postgres:ci-postgres-superuser-only@localhost:5432/meptor_mis_test
    CI_PG_MIGRATOR_PASSWORD: ci-migrator-only
    CI_PG_APP_PASSWORD: ci-app-only
    CI_PG_AUTH_PASSWORD: ci-auth-only
    CI_PG_WEBHOOK_PASSWORD: ci-webhook-only
    TEST_DATABASE_URL: postgres://meptor_migrator:ci-migrator-only@localhost:5432/meptor_mis_test
    TEST_DATABASE_APP_URL: postgres://meptor_app:ci-app-only@localhost:5432/meptor_mis_test
    TEST_DATABASE_AUTH_URL: postgres://meptor_auth:ci-auth-only@localhost:5432/meptor_mis_test
    TEST_DATABASE_WEBHOOK_URL: postgres://meptor_webhook:ci-webhook-only@localhost:5432/meptor_mis_test
  steps:
    - name: Checkout
      uses: actions/checkout@v4
      with:
        persist-credentials: false

    - name: Setup pnpm
      uses: pnpm/action-setup@v4

    - name: Setup Node.js
      uses: actions/setup-node@v4
      with:
        node-version: 24
        cache: pnpm

    - name: Install dependencies
      run: pnpm install --frozen-lockfile

    - name: Prepare disposable database (roles, marker, grants)
      run: node scripts/ci-postgres-setup.mjs

    - name: PostgreSQL tests
      run: pnpm test:pg

e2e-smoke:
  name: Browser Smoke Tests (isolated PGlite server)
  runs-on: ubuntu-24.04
  timeout-minutes: 20
  steps:
    - name: Checkout
      uses: actions/checkout@v4
      with:
        persist-credentials: false

    - name: Setup pnpm
      uses: pnpm/action-setup@v4

    - name: Setup Node.js
      uses: actions/setup-node@v4
      with:
        node-version: 24
        cache: pnpm

    - name: Install dependencies
      run: pnpm install --frozen-lockfile

    - name: Install Microsoft Edge for Playwright
      run: pnpm exec playwright install --with-deps msedge

    - name: Browser smoke tests
      run: pnpm exec playwright test e2e/billing.spec.ts e2e/navbar.spec.ts
```

## How the PostgreSQL job prepares the database

`node scripts/ci-postgres-setup.mjs` runs PART 1 of
`docs/archive/artifacts/release-qa/postgres-test-setup.sql` as the
`postgres` superuser, replacing the `CHANGE_ME_*` password placeholders from
the job environment, then creates the `meptor_auth` role and grants
`CONNECT` to `meptor_auth`/`meptor_webhook` (PART 1 only grants it to
`meptor_migrator`/`meptor_app`). PART 2 grants are applied automatically by
the test harness after migrations (`tests/pg/env.ts` reads the same setup
SQL from its archived path).

Safety properties, unchanged from the local setup:

- The setup SQL refuses to run unless the database is named
  `meptor_mis_test`, the caller is a superuser, and `public` is empty.
- The harness refuses to run unless the database carries the
  `meptor-disposable-test-database` marker and each URL uses its expected
  restricted role on localhost.
- All passwords in the workflow are CI-only dummies for a throwaway
  container. Never reuse them anywhere else, and never point these
  variables at a real database.

Local equivalent: `docs/archive/artifacts/release-qa/POSTGRES_TEST_SETUP.md`.

## Browser tests and the shared first administrator (finding H)

All specs in the default Playwright config share one throw-away database,
which has exactly one first administrator, created once through `/setup`.
Specs used to each create their own first admin with a different e-mail, so
whichever spec ran second failed to sign in.

Fixed in this branch: every spec that only needs an administrator now uses
`signInAsFirstAdmin` from `e2e/first-admin.ts`, which creates the canonical
`e2e-admin@example.com` admin if `/setup` is still open and otherwise signs
in as that admin (legacy per-spec admin e-mails are still recognised for
databases created by older runs). `e2e/mis.spec.ts` keeps the real
wrong-token/setup flow, but only when setup is still open; if an earlier
spec already created the admin, it asserts setup is locked instead.

Not changed: `e2e/qa50/*` (separate staging config/database) and
`e2e/pg-auth-roles.spec.ts` (asserts the setup audit trail after
`mis.spec.ts` in the PostgreSQL config; it does not create an admin).

Note: `mis.spec.ts` MFA tests sign in as the canonical admin and expect the
name "E2E Admin", so run the suite against a fresh e2e database (the config
recreates `.data/pglite-e2e` per run) rather than a database created by an
old per-spec admin.
