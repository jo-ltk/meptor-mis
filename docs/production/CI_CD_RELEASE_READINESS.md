# CI/CD Release Readiness

**No push/PR/merge. No repository settings modified.** 

## `.github/workflows/ci.yml`
On `main`+`feature/**` + PR `main`. `permissions: contents: read`. `concurrency`. timeout. `actions/checkout@v4 persist-credentials:false`. `pnpm/action-setup@v4`,`setup-node@v4` node22 `cache:pnpm`. `pnpm install --frozen-lockfile`. `pnpm typecheck`,`pnpm lint`,`pnpm test`,`pnpm build`. Build env `DATABASE_URL=pglite:memory`,`BETTER_AUTH_SECRET=ci-build-only...`,`BETTER_AUTH_URL=http://localhost:3000`,`NEXT_PUBLIC_SENTRY_DSN=""`. no secret echo. **Real-PG tests `pnpm test:pg` NOT in CI `ci.yml`** (needs disposable PG service; app supports; `pnpm test:pg`; `tests/pg`; `artifacts/release-qa/postgres-test-setup.sql`). recommend optional staging PG service (not added). 
## `supabase-backup.yml`
`contents:read`,`persist-credentials:false`,`environment:production-backup`, GitHub secrets,`persist-credentials`, not committed, GPG, SHA256,`restore_test`,`permissions`. **production backup NOT verified here.** 
## `.github/workflows` `vercel`? no. Vercel deploy separate human. 
## Security
No `${{ secrets }}` in PR-untrusted-fork contexts; read perms; no printing. `.env*`. 
## Dependency cache + lockfile + `--frozen-lockfile`. 
## Recommended staging workflow (not added)
`pnpm test:pg` disposable PG service + `auditProductionEnv` + build + E2E isolated + scanner. **no prod deploy.** 

## Current regression
**TS0/ESLint0/387/188/E2E0/build0/audit1mod.** 
