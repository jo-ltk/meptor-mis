Written for: the MIS owner and the developer preparing the client demo.

# Complete feature coverage matrix (code review only)

Source of truth: docs/USER-MANUAL.md (the beginner's manual). Date: 2026-12-30. Commit reviewed: 705de2f.

**What this matrix is:** a static code review. Each area was matched to source files under `src/app/(app)/dashboard/`, `src/lib/` and `src/app/api/`.

**What this matrix is not:** no browser was run, no server was started, no test data was created, and no screenshots exist. Column C (browser-tested) is therefore empty for every row. A status of "IMPLEMENTED BUT NOT TESTED" means the code path exists. It does not mean it works at runtime.

## Status key

- IMPLEMENTED AND VERIFIED: none yet (no browser run).
- IMPLEMENTED BUT NOT TESTED: code path found; behaviour not run.
- PARTIALLY IMPLEMENTED: some claims in the manual have no matching code.
- DOCUMENTATION MISMATCH: the manual states something the code does differently.

## Matrix

| # | Area | A. Manual claim | B. Code (static) | C. Browser-tested | Key files | Status | Outstanding issue |
|---|---|---|---|---|---|---|---|
| 1 | Dashboard | Now / Week / Month tabs, money goal, "Do this next", More figures, My day for recruiters and employees | Found. Tabs are separate routes | No | src/lib/nav.ts:590-592, src/components/dashboard/pulse.tsx, src/app/(app)/dashboard/page.tsx, my-day/page.tsx | IMPLEMENTED BUT NOT TESTED | Click-through of "More figures" lines not confirmed |
| 2 | Candidates | Add, edit, archive; CV parsing; duplicate detection by phone/email; Overview / Jobs / History; filters | Found | No | src/lib/recruitment/service.ts:83-96, src/lib/cv-autofill/heuristic.ts, candidates/candidate-profile.tsx | IMPLEMENTED BUT NOT TESTED | CV parsing is heuristic only, no AI. Archive is admin-only. |
| 3 | Employers | Add, edit, archive; vacancies; history; follow-ups | Found | No | src/lib/recruitment/employer-view.ts, vacancies/*.tsx | IMPLEMENTED BUT NOT TESTED | Close and delete-vacancy rules not read in detail |
| 4 | HR services | Paste-message parsing; manual add; stages; history; statistics; "Choose another stage" | Partly found | No | src/lib/recruitment/hr-service-view.ts, leads/lead-dialogs.tsx:268, hr-services/statistics/page.tsx | PARTIALLY IMPLEMENTED | The manual's "Add enquiry" label does not appear in source. Paste parser not verified. HR writes need imports:manage, which the manual does not mention. |
| 5 | Meta Ads | Monthly spend import (Excel/CSV); manual month entry; "Another month"; "Money back" | Found | No | src/app/(app)/dashboard/ad-spend-actions.ts (targets:manage), src/lib/ads/report-file.ts, ad-report-drop.tsx | IMPLEMENTED BUT NOT TESTED | "Money back" linkage query not traced |
| 6 | Google Ads | Same as Meta Ads | Found (same code path) | No | google-ads/ pages, ad-spend-actions.ts | IMPLEMENTED BUT NOT TESTED | As row 5 |
| 7 | Recruitment statistics | Sources, stages, charts, date filters | Pages found for candidates, employers, HR services, Meta, Google | No | */statistics/page.tsx | IMPLEMENTED BUT NOT TESTED | Chart logic and date filter not read |
| 8 | Import history | Batch details; original download; error-row download; resume interrupted import; 30-day undo (candidate, employer, HR) | Found | No | src/app/api/imports/[id]/file/route.ts, imports/[id]/rejected/route.ts, imports/actions.ts:429, src/lib/imports/service.ts:1488-1500 | IMPLEMENTED BUT NOT TESTED | Matches manual. Undo is admin-only. BD, income and target undo refused (code confirmed). |
| 9 | Excel exports | Candidates, employers, HR services, income, targets, weekly and monthly templates | Found | No | src/app/api/exports/[report]/route.ts, src/app/api/template/route.ts | IMPLEMENTED BUT NOT TESTED | Server PDFs for invoices and quotations exist but the manual omits them |
| 10 | Income | Add and edit; payment dates; multiple receipts; INR / AED / USD / SGD | Found | No | income/actions.ts (saveIncomeRecord, recordIncomePayment), src/lib/config/defaults.ts:263 | IMPLEMENTED BUT NOT TESTED | "Add income record needs only the amount" not verified. Verified-rate conversion not traced. |
| 11 | Targets | Month, quarter, financial year; by type and currency; importable | Found (UI periods and saveTarget) | No | income/income-forms.tsx:124-128, income/actions.ts:34 | IMPLEMENTED BUT NOT TESTED | Target import path not traced |
| 12 | BD dashboard board | Four columns; drag and drop; charts; balances by currency | Found | No | src/components/business-development/board.tsx:18-42, src/lib/business-development/money-summary.ts | IMPLEMENTED BUT NOT TESTED | Drop handlers and per-currency split not read |
| 13 | BD companies | Create; duplicate detection; company history | Found | No | src/lib/business-development/companies.ts:118-135, companies/[id]/page.tsx | IMPLEMENTED BUT NOT TESTED | None found in review |
| 14 | BD enquiries | Call today; overdue calls; next 7 days; Log call; callback needs next action; 3 No Response closes; admin reopen with reason | Found | No | business-development/rules.ts:97-106, enquiries.ts:332-345, step-popups.tsx:206 | IMPLEMENTED BUT NOT TESTED | Matches manual in code |
| 15 | Quotations | Items; discount; tax; validity; terms; Mark as sent; client yes/no | Found | No | src/lib/business-development/quotations.ts:59-66, 267-313, mark-sent-button.tsx | IMPLEMENTED BUT NOT TESTED | Expiry is manual ("Mark it Expired"), not automatic. The manual does not claim automatic expiry. No email is sent, as the manual says. |
| 16 | Work orders | Start; hold; complete; cancel; assignment | Found | No | step-popups.tsx:120,284, src/lib/business-development/work-orders.ts:39,60 | IMPLEMENTED BUT NOT TESTED | Assignment field not verified |
| 17 | Invoices | Partial invoicing; numbering; overdue; outstanding | Found | No | src/lib/business-development/next-step.ts:147-153, invoices.ts:77,140-154,350,467 | IMPLEMENTED BUT NOT TESTED | Matches manual in code |
| 18 | Payments | Partial receipts; allocation oldest-first; advance; Put on invoice; Correct with reason | Found | No | next-step.ts:177, payments.ts:172, payment-actions.tsx:33,57 | IMPLEMENTED BUT NOT TESTED | Reversal action is gated by bd:view, not bd:finance. Confirm this is intended. |
| 19 | Reports | Weekly and monthly; CSV and Excel; PDF via browser print | Found | No | api/exports/[report]/route.ts, reporting/reports.ts, reports/page.tsx:103 | IMPLEMENTED BUT NOT TESTED | None found in review |
| 20 | Admin users | Create; role change; password reset; deactivate | Found | No | admin/users/actions.ts:39,66,149; src/lib/auth.ts:211 | IMPLEMENTED BUT NOT TESTED | Role-change action not separately located |
| 21 | Permissions | Role restrictions enforced on the server | Found (grant table and requirePermission) | No | src/lib/permissions.ts:43-61,67,75-78, src/lib/session.ts | IMPLEMENTED BUT NOT TESTED | Viewer also holds leads:view (candidates and employers). The manual's role table omits this. Backend enforcement not exercised in a running app. |
| 22 | Settings | Stages; sources and aliases; lists; currencies and rates; reporting rules; import limits 10 MB / 20,000 rows | Found | No | src/lib/config/defaults.ts:199-200,263-266, api/storage/upload/route.ts:27-47, admin/settings/settings-client.tsx | IMPLEMENTED BUT NOT TESTED | Column matching at api/imports/match-columns/route.ts |
| 23 | Audit logs | User, action, timestamp, changes; "latest 2,000 entries" | Found, but paged | No | src/lib/page-data.ts:13 (AUDIT_PAGE_SIZE = 25), :86 (cursor paging), admin/audit/page.tsx:23 | DOCUMENTATION MISMATCH | No 2,000-entry cap in code. The page is cursor-paged at 25 rows, so older entries are reachable. Fix the manual or add a cap. |
| 24 | Account security | Authenticator 2FA setup; one-time recovery codes | Setup UI found. Login challenge is env-gated | No | src/lib/auth.ts:348-358, account/security/security-client.tsx | PARTIALLY IMPLEMENTED | The 2FA plugin is registered only when TWO_FACTOR_LOGIN_CHALLENGE=on, which is off by default. Enrolled users are not asked for a code at login unless the variable is set. Single-use recovery codes are delegated to the library and not verified here. |
| 25 | AI Assistant | Off by default; enabled in Settings > AI assistant; OpenRouter; built-in help fallback; data limits | Found | No | src/lib/assistant/gate.ts:4-41, admin/settings/settings-client.tsx:813-837, src/lib/assistant/openrouter.ts, api/assistant/route.ts:9 | IMPLEMENTED BUT NOT TESTED | Deployment kill switch AI_ASSISTANT_ENABLED=off is not in the manual. Data-scope restriction not traced. No provider call was made, so no credentials were used. |

## Code that the manual omits

- Server-side PDF downloads for invoices and quotations (src/app/api/business-development/*/pdf).
- Deployment-wide AI kill switch (src/lib/assistant/gate.ts).
- Two-factor login challenge is env-gated.
- Viewer can see candidate and employer lists.
- Ad-spend write permission is targets:manage (MIS Manager and Administrator only).

## Manual claims with no matching code found

- "Add enquiry" paste box label (HR services).
- "Money back" linkage logic (Meta and Google Ads).
- "Add income record needs only amount" (not verified).
- Target import path (not traced).
- Employee and recruiter default landing page beyond my-day/page.tsx:70-97.

## Not covered by this review

- Any browser test (column C), at every viewport.
- Excel import end to end, with database checks.
- PDF content inspection.
- Permission checks against live API calls.
- AI Assistant behaviour against the configured provider.
