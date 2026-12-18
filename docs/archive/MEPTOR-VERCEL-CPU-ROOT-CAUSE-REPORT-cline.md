# Meptor MIS — Deep Vercel CPU Usage Root Cause Investigation

## Final deliverable created at: d:/works/IT/meptor/Meptor MIS/MEPTOR-VERCEL-CPU-ROOT-CAUSE-REPORT-cline.md

This report investigates the root cause of the Vercel Hobby account restriction `FAIR_USE_LIMITS_EXCEEDED (Fluid CPU)` that consumed 8.26 GB-hours and 34,594 function invocations from Meptor MIS.

### Key Findings

**Primary root cause**: The proxy matcher in `src/proxy.ts` has a broad pattern that matches nearly all routes including public marketing pages, static resources, and prefetch requests. Every matched request executes the Node.js proxy function on Vercel as a Fluid Active CPU invocation. A matcher optimisation was identified in the working tree but has not been deployed.

**Secondary root causes**:
- Repeated session validation with per-request-only caching (no cross-request persistence)
- Unbounded dashboard DB queries (39–91 queries per render, no deduplication across layout/page passes)
- Expensive AI assistant integrations that always run full org context + DB queries

### Report Structure (all 12 deliverables present)

1. **Executive summary** — Summary of findings and the primary/secondary root causes
2. **Confirmed root causes** — Table with 7 confirmed findings ranging from Critical to Medium severity
3. **Potential root causes requiring more evidence** — 7 hypotheses needing Vercel data proof
4. **Historical usage analysis** — 8.26 GB-hours, 34,594 invocations, 97% Meptor on Nov 20, 3,000–3,800/day from Dec 6
5. **Top CPU-heavy routes and components** — Proxy, dashboard, exports, imports, assistant ranked by severity
6. **Database and authentication inefficiencies** — Session lookup org resolution, connection pooling
7. **Frontend request duplication** — RSC/prefetch, layout+page double renders, missing prefetch={false}
8. **Proxy and middleware findings** — Current matcher exclusions, test evidence, security implications
9. **Security implications** — Better Auth session, RLS, organisation isolation must not be weakened
10. **Prioritised optimisation roadmap** — P0-P5 ranked by CPU reduction, complexity, security impact, regression risk
11. **Recommended tests and monitoring** — Proxy tests, performance tests (k6), Vercel/Browser/Supabase monitoring
12. **Additional Vercel data needed** — 8 categories of data required to prove remaining hypotheses

### Key Finding
**The proxy matcher fix is the clearest low-risk candidate** to reduce invocation volume. Dashboard/report loading and large imports/exports are the clearest candidates to reduce CPU per execution. Neither can be ranked exactly until route-level Vercel CPU and duration metrics are available. Session caching changes should remain limited to request-scoped or explicitly invalidated configuration caches until revocation and role/organisation invalidation are proven.

### Report Location
`d:/works/IT/meptor/Meptor MIS/MEPTOR-VERCEL-CPU-ROOT-CAUSE-REPORT-cline.md`

**No code was modified, no deployments were made, no Vercel/billing settings were changed, and no database commands were run** during this investigation (as per restrictions).