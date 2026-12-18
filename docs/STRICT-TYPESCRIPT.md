# Strict TypeScript roadmap (`noUncheckedIndexedAccess`)

`noUncheckedIndexedAccess` makes every index access (`rows[0]`, `parts[i]`,
`record[key]`) return `T | undefined`, so missing-row and out-of-range cases
must be handled explicitly instead of crashing at runtime. Turning it on for
the whole repo at once is not feasible yet: measured on this branch, the
full repo reports **1,543 errors** with the flag on (mostly in tests, e2e
helpers, and seed scripts; the largest single files are
`tests/pg/actions.suite.ts`, `tests/bd-comprehensive.test.ts`, and
`e2e/qa50/02-api.ts`).

## What is enforced now

`tsconfig.strict.json` extends the base config with the flag on and includes
a core subset that passes with **zero errors**:

- `src/lib/recruitment/**` (vacancies/submissions service and matching model)
- `src/lib/billing/**` (plans, subscriptions, entitlements, webhook processor)
- `src/lib/two-factor-enrolment.ts` (forced 2FA decision rules)

Run it with:

```bash
pnpm typecheck:strict
```

Because TypeScript follows imports, this also covers the transitive
dependencies of those modules. The 60 errors this subset initially reported
were fixed properly (no blanket assertions): missing returned rows now throw
a clear error, count queries default to `0`, regex capture groups and
`split(...)[0]` results are checked before use. Files fixed that way:
`src/lib/dates.ts`, `src/lib/modules/registry.ts`, `src/lib/branding/*`,
`src/db/bootstrap.ts`, `src/lib/licence/service.ts`, plus the billing and
recruitment services themselves.

## How to expand the subset

1. Pick one directory (next candidates, smallest first: `src/lib/licence`,
   `src/lib/business-development`, then `src/app` route handlers).
2. Add it to `include` in `tsconfig.strict.json` and run
   `pnpm typecheck:strict`.
3. Fix errors with real guards: check the row exists before using it,
   default counts, validate capture groups. Do not add `!` assertions or
   `as` casts just to silence the flag — that defeats its purpose.
4. Keep the subset green in CI once the workflow can be updated (add a
   `pnpm typecheck:strict` step next to `pnpm typecheck`; see
   `docs/CI-POSTGRES-E2E.md` for the workflow-edit note).

Tests and e2e helpers come last: they account for most of the remaining
errors and the runtime risk there is low. The goal is `src/**` fully covered;
only then consider flipping the flag in the base `tsconfig.json`.
