# Production readiness report (Milestone 3)

Date 2026-12-06 · branch `feature/phase-8-production-readiness` + uncommitted work.
**Verdict: ready for staging acceptance; NOT ready for production.** Everything that can be proved on a local machine is proved (see `TEST_EXECUTION_REPORT.md`); everything that needs staging, production, Supabase, Vercel or the owner is listed as blocked and was not performed. No external verification is claimed.

## Readiness by area

| Area | Local result | Staging / production |
|---|---|---|
| Code quality | typecheck clean, lint 0 errors / 16 warnings, 418 unit tests | CI run on a committed revision not possible yet (nothing committed) |
| Database | migrations 0000-0040 apply cleanly; additive; upgrade rehearsals pass; restored-staging-copy rehearsal (to 0038) passed in M2 | **BLOCKED**: staging at 0016, production at ~0016, no migrator credential |
| Tenant isolation | 206 PostgreSQL tests incl. two-organisation acceptance; catalog sweep; user-directory leak fixed (0039) | **BLOCKED**: not exercised on hosted databases |
| Security | `SECURITY_REVIEW_REPORT.md`: 1 High + 1 Low fixed with regression tests; no known unresolved High or Critical | No pentest, no TLS or ZAP active scan, hosted RLS behaviour untested |
| Performance | keyset pagination on all big lists, FK indexes (0040), build 80 pages | no staging load test; reporting engine loads per-organisation data in memory (O3) |
| UI on devices | 8/8 device-class checks, 0 findings after fixes | no physical iOS/Android device pass |
| Operations | runbooks: deployment, rollback and recovery, migration, incident, backup | restore of a production dump, PITR, monitoring and alert delivery not verified |
| Billing | excluded (Razorpay not activated) | n/a |

## Conditions before production (all owner or external)

1. Confirm production and staging identities and the Vercel variable hygiene (REMAINING_WORK E3).
2. Staging migration 0017-0040 and acceptance (Milestone 4).
3. Reviewed commits, clean-worktree build, CI green.
4. Fresh production dump with a verified restore.
5. Decide the "view as role" preview (O1) and the accepted residual risks (O6).
6. Approve recovery objectives (none approved yet).

## Known behaviour changes the owner should expect

- **Known gap (M3-FUNC-001):** Admin > Users "Add user" creates a sign-in that belongs to no organisation, so the new person does not appear in the list until they are made a member (invitations do this). Decide the intended flow before release.
- User management lists only members of the active organisation. People without any membership are no longer visible there.
- Exports, invitations and organisation creation are rate limited (429 with `retry-after`).
- Cross-site mutations on `/api/*` are refused with 403.
- Touch screens get 16 px text fields.
