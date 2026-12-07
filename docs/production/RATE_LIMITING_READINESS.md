# Rate Limiting Readiness

`src/lib/rate-limit.ts`,`app_rate_limits` `0032`,`auth.ts`. `docs/production/API_RATE_LIMIT_COVERAGE`. **Not changing limits.** 

## `rate-limit.ts`
`enforceRateLimit`,`rateLimit`. `app_rate_limits`. atomic `INSERT...ON CONFLICT`. reset `window_start`. `429`+`retry-after`. trusted keys (`billing:user:id:org`,`clientIp` server `x-vercel-forwarded-for`, Vercel overwrite; not caller user id; **no org-ID bypass**). no shared incorrect global. webhook exempt. 

## Coverage matrix (ref `API_RATE_LIMIT_COVERAGE`)
Better-Auth `/sign-in/email`5/min,`/request-password-reset`3/5min,`/reset-password`5/5min,`max100`,`twoFactor lockout`; `proxy`+`require*`. **billing POST `enforceRateLimit 10/60`** + `canOrg`. `/api/assistant` rate-limit. **Remaining sensitive (recommended not forced):** onboarding/invites/platform/import/export/search/financial. **`app_rate_limits`.** webhook not app-limited + `ON CONFLICT`. 

## Concurrency + expiry + atomic
single SQL upsert; tested `pnpm test`+`test:pg` `0032`. 

## Cleanup recommended
`DELETE WHERE window_start < now()-interval`. 

## Status
**billing+auth+assistant+`app_rate_limits`; not every route; not changing.** 
