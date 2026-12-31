Written for: the MIS owner, deciding whether to demo the app to a client.

# Final presentation readiness (2026-12-30)

Companion to [COMPLETE-FEATURE-COVERAGE-MATRIX.md](./COMPLETE-FEATURE-COVERAGE-MATRIX.md).

## Four different claims, kept apart

1. **Features that exist:** 25 of 25 manual areas have code paths (static review). Two have documentation mismatches, and two are partial. See the matrix.
2. **Features that work:** not established. No browser run was performed in this review.
3. **Features actually tested:** none. The local test server did not reach a healthy state during this session, and it was stopped.
4. **Features safe to demonstrate to a client:** not established. Only the code review has been done.

## Overall status

- Manual areas reviewed: 25.
- Areas with code found: 25 (2 of them partly or with mismatches).
- Areas browser-tested: 0.
- Areas with documentation mismatch: 2 (audit "latest 2,000 entries"; 2FA login challenge off by default).
- Areas partly implemented: 2 (HR services paste label; 2FA login challenge).

## Readiness decision

**NOT READY for an unscripted live demo.** The code exists for almost every feature, but nothing has been run in a browser, so no feature is verified to work. Do not demonstrate it as tested.

**READY WITH LIMITATIONS** if you rehearse the workflow yourself first, on a local demo database, and confirm each screen loads before the client sees it.

## Known mismatches to fix or reword before the demo

- Audit logs: the manual says the page shows the latest 2,000 entries. The code pages at 25 rows with no cap. Either change the manual or add a cap.
- Two-factor sign-in: the manual implies sign-in asks for a code. The code asks only when TWO_FACTOR_LOGIN_CHALLENGE=on, which is off by default. Do not demo 2FA sign-in unless that variable is set in the demo environment.
- HR services: the manual's "Add enquiry" label is not in the source. Check the actual button text before the demo.
- Viewer role: the code lets Viewer see candidate and employer lists. The manual's role table says read-only dashboards, reports and BD pages only.
- BD payment reversal: the action is gated by bd:view, not a finance permission. Confirm that is intended.

## Not verified (required before claiming any feature works)

- Excel import end to end, with database counts.
- PDF output content for quotations and invoices.
- Permission checks against live server actions, per role.
- Money calculations: income totals, allocations, outstanding balances, weekly and monthly totals.
- AI Assistant behaviour, including whether it is off by default in the demo environment.
- Responsive layouts at tablet and mobile widths.

## Live demonstration sequence

Not written. Writing it before a browser run would describe screens I have not seen. Create it after one rehearsal on the demo database, using DEMO_WALKTHROUGH.md as the outline.

## Safety notes

- Demo logins are in .data/demo-credentials.txt. Passwords were not printed in this review.
- The demo profile can reach a remote auth database if .env.local is not overridden. Use the local e2e or demo profile only.
- No production or Supabase data was touched.
