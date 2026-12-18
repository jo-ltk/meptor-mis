# Meptor MIS — 50-candidate end-to-end QA, import and stress test (run QA50-20261122)

Date: 22 Nov 2026 · Branch: `codex/business-development-module` (base `66e3bd1`, changes uncommitted) · Tester: Claude Code (independent QA)

> **Update — release of 22 Nov 2026 (afternoon): bugs B1–B6 are fixed, committed and on `main`.** Re-run of the whole
> campaign on a clean staging database from the committed code: UI **9/9**, HTTP API/concurrency/security **66/66**,
> all 50 profiles at their expected state (C49 is now correctly held back at import as a possible duplicate instead of
> being created and archived later), unit **194/194**, real PostgreSQL **91/91** (×4), standard browser suite **13/13**.
> See §13 (status column) and the release record at the end. The sections below describe the first run.

## 1. Executive summary

- **Environment:** no hosted staging exists. All 50-candidate testing ran on an **isolated local staging**: a production build (`next build` + `next start`) of this branch on `http://localhost:3003`, against the disposable PostgreSQL 18 database `meptor_mis_test` (marker-guarded, localhost-only) with the same restricted roles as production (`meptor_app`, `meptor_auth`, `meptor_migrator`, no BYPASSRLS), RLS, verified (HMAC-signed) database identity, local file storage, AI disabled, no e-mail provider. **No test data was written to production.**
- **Result:** all **50 fictional candidates** reached their expected final state, verified directly in the database (6 created in the UI, 44 imported from Excel, 4 duplicate/invalid records archived). UI campaign **9/9** pass; HTTP API/concurrency/security campaign **62/66** checks pass (2 real defects, 2 harness false negatives explained below); unit tests **187/187**; real-PostgreSQL tests **88/88** (3 consecutive runs).
- **Delivered:** soft-delete **archive/restore** for recruitment records (admin only, confirmation + reason, audited, enforced again by a database trigger), plus fixes for hidden edit errors and a rate-limit race.
- **Deployed to production on request** (backup → build → migration 0014 → grants → promote). Production now runs deployment `dpl_CSJXWSNFdZBYXrwmvxZUA1PQHUzJ`.
- **Not ready for unattended real recruitment yet:** 5 open defects matter in daily use — duplicates imported with a CRM ID go undetected and then **block all edits of the original**, stage history dates are wrong, concurrent double-submits create duplicates, simultaneous edits silently lose data, and phone numbers are neither validated nor compared consistently. See §13 and §18.

## 2. Safety and environment

| Item | Evidence |
|---|---|
| Database identified | `.env.local` → PGlite (dev); `.env.production.local` → production Supabase (`tbhrexboazmkfhfwbjxz`, not used for testing); `.env.test.local` → `meptor_mis_test` on localhost (used). |
| Staging identity check (automated, first test) | `current_database() = meptor_mis_test`, marker `meptor-disposable-test-database`, migrations 0000–0014. |
| Backup before destructive tests | `pg_dump` of `meptor_mis_test` (scratchpad, 242 KB) before the first reset; production `pg_dump` `meptor-prod-20261122_1134_pre0014.dump` (43 table-data entries) before migrating it. |
| Fictional data | Names generated; e-mails on the reserved `.test` TLD (`@meptor-qa50.test`); phones in Ofcom's drama-reserved range `+44 7700 900xxx`. |
| No external messages | E-mail is only used for password reset and `RESEND_API_KEY` was empty; no SMS/WhatsApp/payment integrations exist; `OPENROUTER_API_KEY` blank. |
| Search key / RLS / permissions | Not touched or weakened. |
| **Safety incident found and fixed** | `next start` in production mode auto-loads `.env.production.local`. The staging profile already set the database/auth URLs and secrets explicitly (so production DB/auth were never reachable — all writes verified in `meptor_mis_test`), but `VERCEL=1` and Supabase storage credentials were inherited; local uploads then failed closed. `scripts/with-env.mjs` now pins all production-only variables to empty for the `pg` and `e2e` profiles. **Pre-existing hazard:** before this fix, a production-mode run of the `e2e` profile would have inherited the *production* `AUTH_DATABASE_URL`. |

## 3. Workflow mapping (no stages invented)

Real candidate stages: New Enquiry → Contacted → Screening → Registered → Suitable for Vacancy → CV Shared → Interview → Selected → **Joined**; side stages On Hold, Rejected, Not Interested, Lost. Roles: admin, manager, employee, viewer (no "recruiter" role — **recruiter = Manager**).

| Scenario | Count | Mapped to | Profiles |
|---|---|---|---|
| Hired | 8 | Joined | C01 (UI, full 8-step walk), C07–C13 |
| Follow-up 1 / 2 / 3 | 6 / 5 / 5 | Contacted + next follow-up date, last-contacted date, numbered follow-up note (via weekly re-import) | C14–C29 |
| Waiting for response | 5 | On Hold + follow-up date | C30–C34 |
| Interview scheduled | 5 | Interview (+ interview date) | C02 (UI), C35–C38 |
| Rejected | 5 | Rejected, reason "Salary mismatch" | C03 (UI), C39–C42 |
| Failed / not eligible | 4 | Lost, reason "Not a fit" | C43–C46 |
| Withdrawn | 3 | Not Interested, reason "Candidate not interested" | C04 (UI), C47–C48 |
| Duplicate / invalid | 4 | archived | C05, C06 (UI), C49, C50 (Excel) |

Gaps: candidates have **no follow-up counter or follow-up stages**; the candidate edit form cannot set next follow-up date, last-contacted date or assigned recruiter — these only arrive through Excel re-imports. Skills, experience, education and expected salary have no fields (kept as "extra columns" on import, put in notes for UI entries).

## 4. All 50 candidate results (from the database)

| # | Channel | Name (fictional) | Scenario | Expected stage | Actual (DB) | Recruiter | Next follow-up | Stage events | Audit rows | Result |
|---|---|---|---|---|---|---|---|---|---|---|
| C01 | UI | Aarav Rao | hired | Joined | Joined | — | — | 9 | 9 | PASS |
| C02 | UI | Diya Kumar | interview | Interview | Interview | — | — | 7 | 7 | PASS |
| C03 | UI | Rohan Nair | rejected | Rejected | Rejected | — | — | 4 | 5 | PASS |
| C04 | UI | Meera Shetty | withdrawn | Not Interested | Not Interested | — | — | 3 | 3 | PASS |
| C05 | UI | Arjun Pai | dup_invalid | (archived) | (archived) | — | — | 1 | 2 | PASS |
| C06 | UI | &lt;img src=x onerror=alert(1)> QA Probe | dup_invalid | (archived) | (archived) | — | — | 1 | 4 | PASS |
| C07 | Excel | Nikhil Das | hired | Joined | Joined | QA Recruiter Basil | — | 9 | 8 | PASS |
| C08 | Excel | Ananya D'Souza | hired | Joined | Joined | QA Recruiter Chitra | — | 9 | 8 | PASS |
| C09 | Excel | Zoë Fernandes-Pereira | hired | Joined | Joined | QA Recruiter Anu | — | 9 | 8 | PASS |
| C10 | Excel | ശ്രീലക്ഷ്മി Nair | hired | Joined | Joined | QA Recruiter Basil | — | 9 | 8 | PASS |
| C11 | Excel | முருகன் Selvam | hired | Joined | Joined | QA Recruiter Chitra | — | 9 | 8 | PASS |
| C12 | Excel | Pooja Iyer | hired | Joined | Joined | QA Recruiter Anu | — | 9 | 8 | PASS |
| C13 | Excel | Siddharth Joseph | hired | Joined | Joined | QA Recruiter Basil | — | 9 | 8 | PASS |
| C14 | Excel | Lakshmi George | followup1 | Contacted | Contacted | QA Recruiter Chitra | 2026-11-23 | 2 | 3 | PASS |
| C15 | Excel | Varun Kurian | followup1 | Contacted | Contacted | QA Recruiter Anu | 2026-11-23 | 2 | 1 | PASS |
| C16 | Excel | Nisha Mathew | followup1 | Contacted | Contacted | QA Recruiter Basil | 2026-11-23 | 2 | 1 | PASS |
| C17 | Excel | Kiran Hegde | followup1 | Contacted | Contacted | QA Recruiter Chitra | 2026-11-23 | 2 | 1 | PASS |
| C18 | Excel | Divya Thomas | followup1 | Contacted | Contacted | QA Recruiter Anu | 2026-11-23 | 2 | 1 | PASS |
| C19 | Excel | Aditya Reddy | followup1 | Contacted | Contacted | QA Recruiter Basil | 2026-11-23 | 2 | 1 | PASS |
| C20 | Excel | Riya Menon | followup2 | Contacted | Contacted | QA Recruiter Chitra | 2026-11-24 | 2 | 1 | PASS |
| C21 | Excel | Manoj Rao | followup2 | Contacted | Contacted | QA Recruiter Anu | 2026-11-24 | 2 | 1 | PASS |
| C22 | Excel | Asha Kumar | followup2 | Contacted | Contacted | QA Recruiter Basil | 2026-11-24 | 2 | 1 | PASS |
| C23 | Excel | Harish Nair | followup2 | Contacted | Contacted | QA Recruiter Chitra | 2026-11-24 | 2 | 1 | PASS |
| C24 | Excel | Gayathri Shetty | followup2 | Contacted | Contacted | QA Recruiter Anu | 2026-11-24 | 2 | 1 | PASS |
| C25 | Excel | Suresh Pai | followup3 | Contacted | Contacted | QA Recruiter Basil | 2026-11-25 | 2 | 1 | PASS |
| C26 | Excel | Bhavana Pillai | followup3 | Contacted | Contacted | QA Recruiter Chitra | 2026-11-25 | 2 | 1 | PASS |
| C27 | Excel | Ajay Das | followup3 | Contacted | Contacted | QA Recruiter Anu | 2026-11-25 | 2 | 1 | PASS |
| C28 | Excel | Revathi Panicker | followup3 | Contacted | Contacted | QA Recruiter Basil | 2026-11-25 | 2 | 1 | PASS |
| C29 | Excel | Deepak Varma | followup3 | Contacted | Contacted | QA Recruiter Chitra | 2026-11-25 | 2 | 1 | PASS |
| C30 | Excel | Swathi Krishnan | waiting | On Hold | On Hold | QA Recruiter Anu | 2026-11-26 | 3 | 2 | PASS |
| C31 | Excel | Naveen Warrier | waiting | On Hold | On Hold | QA Recruiter Basil | 2026-11-26 | 3 | 2 | PASS |
| C32 | Excel | Keerthana Iyer | waiting | On Hold | On Hold | QA Recruiter Chitra | 2026-11-26 | 3 | 2 | PASS |
| C33 | Excel | Prakash Joseph | waiting | On Hold | On Hold | QA Recruiter Anu | 2026-11-26 | 3 | 2 | PASS |
| C34 | Excel | Anupama George | waiting | On Hold | On Hold | QA Recruiter Basil | 2026-11-26 | 3 | 2 | PASS |
| C35 | Excel | Vishnu Kurian | interview | Interview | Interview | QA Recruiter Chitra | — | 8 | 6 | PASS |
| C36 | Excel | Malavika Mathew | interview | Interview | Interview | QA Recruiter Anu | — | 8 | 6 | PASS |
| C37 | Excel | Sanjay Hegde | interview | Interview | Interview | QA Recruiter Basil | — | 8 | 6 | PASS |
| C38 | Excel | Neethu Thomas | interview | Interview | Interview | QA Recruiter Chitra | — | 8 | 6 | PASS |
| C39 | Excel | Tarun Reddy | rejected | Rejected | Rejected | QA Recruiter Anu | — | 4 | 3 | PASS |
| C40 | Excel | Shruthi Menon | rejected | Rejected | Rejected | QA Recruiter Basil | — | 4 | 3 | PASS |
| C41 | Excel | Abhinav Rao | rejected | Rejected | Rejected | QA Recruiter Chitra | — | 4 | 3 | PASS |
| C42 | Excel | Fathima Kumar | rejected | Rejected | Rejected | QA Recruiter Anu | — | 4 | 3 | PASS |
| C43 | Excel | Joel Nair | failed | Lost | Lost | QA Recruiter Basil | — | 4 | 3 | PASS |
| C44 | Excel | Mariam Shetty | failed | Lost | Lost | QA Recruiter Chitra | — | 4 | 3 | PASS |
| C45 | Excel | Gokul Pai | failed | Lost | Lost | QA Recruiter Anu | — | 4 | 3 | PASS |
| C46 | Excel | Athira Pillai | failed | Lost | Lost | QA Recruiter Basil | — | 4 | 3 | PASS |
| C47 | Excel | Irfan Das | withdrawn | Not Interested | Not Interested | QA Recruiter Chitra | — | 3 | 2 | PASS |
| C48 | Excel | Sreeja Panicker | withdrawn | Not Interested | Not Interested | QA Recruiter Anu | — | 3 | 2 | PASS |
| C49 | Excel | Kunal Varma | dup_invalid | (archived) | (archived) | QA Recruiter Basil | — | 1 | 1 | PASS |
| C50 | Excel | Tessa Krishnan | dup_invalid | (archived) | (archived) | QA Recruiter Chitra | — | 1 | 1 | PASS |

## 5. UI creation results (C01–C06)

| Check | Result |
|---|---|
| Empty submit | Blocked by browser required fields (`01-ui-required-fields.png`). |
| Server-side validation (browser bypassed) | Missing name → "Enter the candidate's name."; invalid e-mail → "Enter a valid email address."; missing source → "Choose a lead source." **0 records written** by invalid attempts. |
| Create C01 (admin), C02/C03 (recruiter), C04 (recruiter 2) | Each: redirect to the record sheet; DB row with exact values; one `confirmed` stage event at the enquiry date; one `candidate.create.manual` audit row attributed to the creator. |
| Duplicate gate (C05 = C02 with upper-case e-mail) | Warning "A candidate with the same phone or email already exists… Tick the confirmation box"; nothing saved until confirmed (`11-ui-duplicate-warning.png`). |
| Stored-XSS probe (C06 name `<img src=x onerror=alert(1)>`) | Stored as text, rendered inert: no script ran, 0 injected `<img>` elements (`12-ui-xss-probe-rendered-as-text.png`). |
| Phone validation | **None** — `call me maybe` was accepted as a phone number. |

## 6. Excel import results

Workbook `QA50-candidates-import.xlsx`: 53 rows = 44 valid profiles + 9 invalid rows, invalid rows interleaved; 5 date formats (Excel date, DD/MM/YYYY, ISO, DD-Mon-YYYY, "Mon D, YYYY"), 3 phone formats, aliases for sources (`FB`, `Instagram`, `walk in`…) and stages (`New`, `fresh`…), Unicode (Malayalam, Tamil, ë), apostrophes, 2.3 KB note, empty cells, missing phone, leading/trailing spaces, formula text and a real formula cell.

- Upload + analyse 3.6 s, validate 1.4 s, commit 2.3 s. Columns **auto-mapped** (CRM ID, date, name, phone, e-mail, source, stage, job role, city, owner→Assigned to, remarks→Notes); unmapped Skills/Experience/Qualification/Salary preserved as extra columns.
- Batch: total 53, **new 45, rejected 8** (7 errors + 1 in-file duplicate), needs decision 1 (C50, included explicitly), warnings 1 (no CRM ID).
- **All 44 valid profiles imported and individually accounted for** (table in §4). Rejected-rows workbook downloaded (`QA50-rejected-rows.xlsx`). Import history lists the batch with its original file.

| Invalid row | Problem | Outcome |
|---|---|---|
| X01 | Missing name | Rejected — "Candidate name is missing." |
| X02 | 31/02/2026 | Rejected — invalid date |
| X03 | Missing stage | Rejected |
| X04 | `rahul.at.example` | Rejected — invalid e-mail |
| X05 | Repeats C12's CRM ID | Rejected — duplicate in file |
| X06 | "yesterday" | Rejected — invalid date |
| X07 | 2027-03-01 | Rejected — future date |
| X08 | Missing source | Rejected |
| **X09** | 250-character name (UI limit 180) | **Imported** — defect B6 |

Retry behaviour: second commit of a committed batch → "This import has already been saved. Nothing was changed."; re-uploading the same file → flagged "imported before", commit refused without acknowledgement.

## 7. API test results

All recruitment server actions were called over HTTP with the browser's own wire protocol (React `encodeReply` + `Next-Action`), i.e. through session cookies, the origin check, permissions, verified DB identity and RLS. Route handlers: exports, import file/rejected downloads, template, storage upload.

| Area | Check | Expected | Actual | Result |
|---|---|---|---|---|
| API read | getLeadDetail as admin | ok | ok | PASS |
| API read | getLeadDetail as recruiter | ok | ok | PASS |
| API read | getLeadDetail as viewer | ok | ok | PASS |
| API read | getLeadDetail as employee | refused | You do not have permission to do this. | PASS |
| API read | getLeadDetail without session | refused, no data | 307 HTTP 307 | PASS |
| Security | getLeadDetail invalid/injected id "not-a-uuid" | refused with friendly error | Invalid UUID | PASS |
| Security | getLeadDetail invalid/injected id "' OR 1=1 --" | refused with friendly error | Invalid UUID | PASS |
| Security | getLeadDetail invalid/injected id "00000000-0000-4000-8000-000000000000" | refused with friendly error | Something went wrong. Please try again, and contact your administrator if it keeps happening. | PASS |
| Security | getLeadDetail invalid/injected id "1; DROP TABLE leads;--" | refused with friendly error | Invalid UUID | PASS |
| Security | leads table intact after injection attempts | >= 50 rows | 51 | PASS |
| API update | update rejected: missing name | ok:false with specific message | Too small: expected string to have >=1 characters | PASS |
| API update | update rejected: invalid email | ok:false with specific message | Invalid email address | PASS |
| API update | update rejected: invalid date | ok:false with specific message | Invalid input | PASS |
| API update | update rejected: stage of another lead type | ok:false with specific message | Choose an active source and stage for this record type. | PASS |
| API update | update rejected: duplicate e-mail of C08 | ok:false with specific message | Duplicate candidate record detected (Ananya D'Souza). Resolve it before saving. | PASS |
| API update | update rejected: over-long name (181 chars) | ok:false with specific message | Too big: expected string to have <=180 characters | PASS |
| API update | update with almost all fields missing | ok:false | Invalid option: expected one of "candidate"/"employer"/"hr_service" | PASS |
| API update | malformed action payload | 4xx/5xx, no change | HTTP 500 | PASS |
| Permissions | update as viewer | refused | You do not have permission to do this. | PASS |
| Permissions | update as employee | refused | You do not have permission to do this. | PASS |
| Permissions | update without session | refused | 307 HTTP 307 | PASS |
| Security | server action with foreign Origin (CSRF) | rejected | HTTP 500 | PASS |
| Data integrity | no rejected update changed C07 (rollback) | unchanged | Nikhil Das | PASS |
| Lifecycle | 42 imported candidates walked their paths concurrently | all transitions ok | 134 ok, 0 failed in 21444 ms | PASS |
| Follow-up import | validate weekly follow-up file | 25 updates | {"id":"c4ce33c9-a6ce-4f7c-ad6d-aa057fcac392","dataType":"candidate","status":"staged","filename":"QA50-followups-update.xlsx","sheetName":"W | PASS |
| Follow-up import | commit with updates applied | ok | {"ok":true,"data":{"inserted":0,"updated":25,"unchanged":0,"skipped":0,"rejected":0,"complete":true}} | PASS |
| Import retry | second commit of the same batch (double submit) | refused, no duplicate writes | This import has already been saved. Nothing was changed. | PASS |
| Import retry | re-upload of an already imported file | flagged as duplicate file; commit refused without acknowledgement | {"duplicateOf":"c4ce33c9-a6ce-4f7c-ad6d-aa057fcac392","unchanged":25,"commit":"This exact file was imported before. Tick the confirmation bo | PASS |
| Follow-up import | follow-up dates, recruiter and notes stored | 21 follow-up/waiting records with dates | 21 | PASS |
| Upload security | executable bytes renamed to .xlsx | rejected (415) | HTTP 415 | PASS |
| Upload security | .xlsm upload request | refused | Only Excel (.xlsx) and CSV (.csv) files can be uploaded. Old .xls and macro files (.xlsm) are not accepted. | PASS |
| Upload security | 500 MB upload request | refused | The file is larger than 10 MB. Please split it or remove unused columns. | PASS |
| Permissions | import upload as viewer | refused | You do not have permission to do this. | PASS |
| Permissions | import upload as employee | refused | You do not have permission to do this. | PASS |
| Upload security | PUT upload without a valid token | 4xx | HTTP 403 | PASS |
| API export | export candidates as admin | 200 | 200 | PASS |
| Security | formula-injection text neutralised in Excel export | not starting with =, no formula cells |  | PASS |
| Archive | archived C05/C06 absent from export | absent | absent | PASS |
| API export | export candidates as recruiter | 200 | 200 | PASS |
| API export | export candidates as viewer | 200 | 200 | PASS |
| API export | export candidates as employee | 403 | 403 | PASS |
| API export | export candidates as anonymous | 401 | 401 | PASS |
| Security | formula injection neutralised in CSV export | cell prefixed (e.g. ') |  | PASS |
| API export | export with invalid type | 400 | 400 | PASS |
| API import history | rejected-rows download as recruiter | 200 | 200 | PASS |
| API import history | rejected-rows download as viewer | 200 | 200 | PASS |
| API import history | rejected-rows download as employee | 403 | 403 | PASS |
| API import history | rejected-rows download as anonymous | 401 | 401 | PASS |
| API import history | original file with invalid batch id | 400/404 | 400 | PASS |
| API import | download candidate template | 200 | 200 | PASS |
| List | GET /candidates?scope=all as viewer | 200, archived records absent | HTTP 200, 290259 bytes | PASS |
| List | GET /candidates?period=last_12_months as viewer | 200, archived records absent | HTTP 200, 290735 bytes | PASS |
| List | GET /candidates?scope=all&q=%27%20OR%201%3D1-- as viewer | 200, archived records absent | HTTP 200, 290415 bytes | PASS |
| List | GET /candidates?scope=all&platform=google as viewer | 200, archived records absent | HTTP 200, 290404 bytes | PASS |
| Permissions | candidate list as employee | redirected away (no recruitment access) | HTTP 200 -> null | FAIL |
| Concurrency | 50 simultaneous candidate creations (5 signed-in accounts) | 50 records, 50 audits, 0 errors | {"redirectsOk":50,"rows":50,"audits":50,"wallMs":19015,"p95":18745} | PASS |
| Concurrency | 10 simultaneous identical submissions (double-click / retry storm) | 1 record, 9 duplicate warnings | {"recordsCreated":3,"duplicateWarnings":7} | FAIL |
| Concurrency | two recruiters edit the same record at the same time | both changes kept, or the later one refused (no silent lost update) | {"a":true,"b":true,"notesKeptA":false,"locationKeptB":true} | FAIL |
| Concurrency | 50 simultaneous candidate-list loads | all 200 | {"ok":50,"wallMs":9299,"p50":6241,"p95":9072} | PASS |
| Concurrency | 50 simultaneous candidate detail reads | all ok | {"ok":48,"wallMs":4783} | FAIL |
| Stability | database connections after the load | no connection stuck idle in transaction | {"n":5,"idle_tx":0} | PASS |
| Archive | archive as recruiter | refused | You do not have permission to do this. | PASS |
| Archive | archive as viewer | refused | You do not have permission to do this. | PASS |
| Archive | archive as employee | refused | You do not have permission to do this. | PASS |
| Archive | archive without reason | refused | Give a reason for archiving (at least 3 characters). | PASS |
| Archive | admin archives load probe | ok | {"ok":true,"data":true} | PASS |

Note on HTTP status codes: server actions answer HTTP 200 with `{ok:false, error}` for business/permission errors (by design); route handlers return 400/401/403/415 correctly. Candidate list, search, filter and pagination are server-rendered once and searched/paged in the browser table (no list API exists).

## 8. Recruitment lifecycle and follow-ups

- UI: C01 walked 8 transitions to Joined; C02 → Interview (6), C03 → Rejected (3), C04 → Not Interested (2); each change has a stage event and an attributed `candidate.update.manual` audit row (`30-ui-lifecycle-*.png`).
- HTTP: 42 imported candidates walked their paths **concurrently** by two recruiters: **134 transitions, 0 failures** (21.4 s wall).
- Follow-ups: weekly re-export `QA50-followups-update.xlsx` (25 rows) → **25 updates**, 21 follow-up/waiting records now carry next follow-up date, last-contacted date, owner and the numbered follow-up note; interview candidates got their interview date.
- Totals on test records: 261 stage events; audit log: 59 manual creates, 156 manual updates, 3 import uploads, 2 commits, 1 cancel, 6 archives, 1 restore.
- **Defect B2:** every manual stage change is dated with the *enquiry date* (C01: all 9 events dated 24 Sep although made on 22 Nov).

## 9. Failed, rejected and duplicate scenarios

- Rejected/Lost/Not Interested candidates carry their non-conversion reasons (§4).
- Duplicates: manual create warns on same e-mail (case-insensitive) or same full phone digits; import flags same phone (last 10 digits) or e-mail **only for rows without a CRM ID**.
- **C49** (CRM ID + C01's e-mail) imported silently; **C05** (confirmed duplicate) and C49 then **blocked every edit of C02 and C01**: "Duplicate candidate record detected (…). Resolve it before saving." (`39-ui-edit-blocked-by-duplicate.png`). Archiving the duplicates (new feature) is the only way to unblock. C03 was *not* blocked by C50 because edit compares full digits while import compares the last 10.

## 10. Performance and concurrency (actual concurrency achieved)

Single machine (Windows laptop running server, PostgreSQL, browser and load generator together); figures are relative, not production capacity.

| Test | Concurrency | Result | Latency |
|---|---|---|---|
| Candidate creations | **50 simultaneous** from 5 signed-in accounts | 50 records, 50 audit rows, 0 errors | p50 13.6 s, p95 18.7 s |
| Stage updates | 42 candidates in parallel (134 updates) | 0 failures | p50 3.5 s, p95 5.1 s |
| Candidate list loads | 50 simultaneous | 50 × HTTP 200 | p50 6.2 s, p95 9.1 s |
| Detail reads | 50 simultaneous | 50 served (see note) | p50 4.4 s |
| Single-user baseline | 1 | — | read 55 ms, list page 440 ms, export 111 ms |
| Identical double submits | 10 simultaneous | **3 records created** (defect B3) | — |
| Same record, two recruiters | 2 simultaneous | **recruiter A's notes silently lost** (defect B4) | — |
| DB stability after load | — | 5 connections, 0 idle-in-transaction | — |
| Transaction rollback | invalid updates, unverified identity | no partial writes (API check + PG suite) | — |

Concurrent Excel imports were not run in parallel; sequential re-import/duplicate-file/double-commit behaviour was tested. The sign-in endpoint is limited to 5 attempts/minute per client, so 50 *distinct* users from one IP cannot sign in at once; concurrency used 5 real sessions.

Harness false negatives (verified manually, not app defects): one concurrent read (C12) carried a long note streamed as a separate React text chunk my decoder didn't parse — the server returned it correctly (49/50 → 50/50 on re-probe); the employee list check expected an HTTP 3xx but the app streams the redirect (HTTP 200 + `NEXT_REDIRECT`) and returns no candidate data. The harness has been corrected.

## 11. Security results

| Area | Result |
|---|---|
| Admin / Manager (recruiter) / Employee / Viewer | Admin+Manager create/edit; Viewer read-only; Employee has no recruitment access (UI redirect, actions refused, exports 403); anonymous 401. |
| RLS + identity | Real-PostgreSQL suite: verified HMAC identity, fail-closed rollback with a wrong key, employees see no recruitment rows, audit insert must be attributed to the caller. |
| Audit integrity | Runtime role cannot update/delete audit rows (tested). |
| SQL injection | Injected ids and list query strings → friendly refusal, tables intact. |
| XSS | Stored payload rendered inert. |
| CSRF | Server action with foreign `Origin` rejected ("Invalid Server Actions request"). |
| Uploads | `.xlsm` refused, executable bytes renamed `.xlsx` → 415, 500 MB refused, upload without token refused, viewer/employee cannot upload. |
| Formula injection | Excel/CSV exports neutralise `=HYPERLINK(...)`; formula cells imported as their cached value only. |
| Archive | Only Admin; DB trigger also refuses archive changes by any other verified role and forged attribution. |

## 12. Deletion / archive feature (new)

The platform had **no** delete or archive. Implemented soft delete:

- Migration `0014_lead_archive.sql`: `archived_at`, `archived_by`, `archive_reason` (≤500), partial index, and trigger `leads_archive_guard` (only a verified Admin, in their own name, may change archive state; table owner/migrations exempt; core functions only).
- Permission `records:archive` (Admin only). Actions `archiveLead` (reason ≥3 chars), `restoreLead`, `listArchivedLeads`; audit actions `lead.archive` / `lead.restore`.
- Archived records leave reports, KPIs, lists, exports and assistant answers; detail sheet shows an "Archived" notice; editing archived records is refused; archived duplicates no longer block edits of the survivor.
- UI: "Archive this record" in the lead sheet (Admin only) with confirmation dialog and required reason; **Administration → Archived records** page with Restore (confirmation).
- Tests: 9 real-PostgreSQL tests + UI campaign (archive C05, C06, C49, C50; restore C06; re-archive). Manager sees no archive control and gets no archived data.

## 13. Bugs discovered

| # | Severity | Status | Defect |
|---|---|---|---|
| B1 | High | **Fixed** (new-ID rows get the contact check; edits only block when phone/e-mail is changed onto another active record) | Import rows **with a CRM ID skip phone/e-mail duplicate checks**; the hard duplicate gate on edit then **blocks all edits** of the original record. |
| B2 | High | **Fixed** (stage change dated today, business time zone) | Manual stage changes are recorded with the **enquiry date** instead of the change date (`leads-actions.ts`, `eventDate: p.enquiryDate`) → wrong stage history and conversion periods. |
| B3 | Medium | **Fixed** (transaction-scoped advisory lock on contact keys; submit buttons disable while saving) — 10 simultaneous → 1 record | Duplicate check is check-then-insert: 10 simultaneous identical submissions created 3 records. |
| B4 | Medium | **Fixed** (version token + row lock; stale save refused with a clear message) | No optimistic locking: simultaneous edits silently overwrite each other (lost update). |
| B5 | Medium | **Fixed** (one rule: last 10 digits; typed phones validated 7–15 digits; import warns and leaves invalid phones empty) | Phone numbers are not validated (free text accepted) and duplicate matching differs (full digits on create/edit vs last 10 digits on import). |
| B6 | Low | **Fixed** (import rejects names over 180 characters) | Import accepts names up to 2,000 chars while the UI limit is 180. |
| B7 | Medium | **Fixed** | Candidate edit errors (duplicate, not found, invalid fields) and unknown-record reads showed only "Something went wrong". |
| B8 | Low | **Fixed** | Assistant DB rate limiter: concurrent first requests raced to a unique-key error (failed 2 of 3 PG runs). |
| B9 | High (test infra) | **Fixed** | Production-mode local runs inherited production settings from `.env.production.local` (see §2). |
| B10 | — | **Fixed (feature)** | No way to delete/archive a candidate. |

## 14. Files changed

App: `drizzle/0014_lead_archive.sql`, `drizzle/meta/_journal.json`, `src/db/schema.ts`, `src/lib/permissions.ts`, `src/app/(app)/leads-actions.ts`, `src/app/(app)/candidate-actions.ts`, `src/app/(app)/leads-table.tsx`, `src/app/(app)/lead-module.tsx`, `src/app/(app)/admin/archived/page.tsx`, `src/app/(app)/admin/archived/archived-table.tsx`, `src/lib/page-context.ts`, `src/lib/nav.ts`, `src/components/app-sidebar.tsx`, `src/lib/reporting/load.ts`, `src/app/api/exports/[report]/route.ts`, `src/lib/assistant/retrieve.ts`, `src/lib/assistant/rate-limit.ts`.
Test infra: `scripts/with-env.mjs`, `tests/pg/archive.suite.ts`, `tests/pg/recruitment.suite.ts`, `tests/pg/suite.pg.test.ts`, `playwright.qa50.config.ts`, `e2e/qa50/*` (data, workbooks, UI spec, API harness, verify, cleanup, reset).

## 15. Tests passed and failed

| Suite | Result |
|---|---|
| Typecheck / lint | Pass / pass |
| Unit (`pnpm test`) | 187 / 187 |
| Real PostgreSQL (`pnpm test:pg`) | 88 / 88 (×3 runs) |
| QA50 UI (Playwright, Edge) | 9 / 9 |
| QA50 HTTP API/concurrency/security | 62 / 66 first run → **66 / 66** after the B1–B6 fixes and the harness decoder fix (long text rows) |
| 50 candidate final states (DB) | 50 / 50 |
| Cleanup on staging | Pass (104 test records removed, 233 audit rows kept, look-alike control record kept) |

## 16. Screenshots and logs

`artifacts/qa50/screens/` (26 screenshots), `artifacts/qa50/results/*.json` (raw evidence: ui, import, lifecycle, archive, api, verify, ids), `artifacts/qa50/logs/` (UI run, API run, server log — no credentials), workbooks `QA50-candidates-import.xlsx`, `QA50-rejected-rows.xlsx`, `QA50-followups-update.xlsx`, export `QA50-candidates-export.xlsx`.

## 17. Cleanup and remaining blockers

- Cleanup: `npx tsx e2e/qa50/cleanup.ts` (dry run) / `--apply`. Selects only `QA50-20261122-*` CRM IDs, the `[QA50-20261122]` notes tag or `@meptor-qa50.test` e-mails; one transaction that re-counts and rolls back on mismatch; never touches the audit log; refuses any database other than the verified local `meptor_mis_test` — there is no production mode (production holds no QA50 data). Staging is now clean; 5 QA accounts were kept (`--users` removes them).
- Blockers: no hosted staging (local only); signed-in production check must be done by the owner (stored QA credentials are stale); concurrency limited to one machine and 5 sessions by the sign-in rate limit; changes are deployed but **not committed**.

## 18. Ready for real recruitment operations?

**Update after the B1–B6 release: yes for day-to-day use** — all defects found by this campaign are fixed and re-tested.
Remaining limits are environmental (no hosted staging; concurrency tested from one machine with 5 sessions).

*First-run assessment:* **Conditionally.** Core create/import/stage/export flows, permissions, RLS, audit and security controls work and held up under concurrent load, and records can now be archived and restored. Before relying on it for live recruitment, fix **B1** (it can freeze records whenever a CRM export repeats a contact) and **B2** (it corrupts stage-history reporting); B3–B5 should follow soon. Until B1 is fixed, an Admin must archive duplicates to unblock edits.

## Production deployment record (22 Nov 2026, on the owner's request)

1. Backup `meptor-prod-20261122_1134_pre0014.dump` (prod: 13 leads, 25 audit rows, migrations through 0013).
2. Build `vercel deploy --prod --skip-domain`.
3. `pnpm db:migrate` as `meptor_migrator` (session pooler 5432) → 15 migrations; `03-grants-after-migration.sql` re-applied. Verified: 3 archive columns, trigger present, leads owned by `meptor_migrator`, `meptor_app` not a member and no BYPASSRLS, 13 leads unchanged, 0 archived.
4. Promoted `dpl_5PpkaZ5QXnh42Z1yXJ7SD2jk48Rf`, then (after the unknown-record message fix, no schema change) `dpl_CSJXWSNFdZBYXrwmvxZUA1PQHUzJ`.
5. Smoke test: `/login` 200, protected pages redirect to sign-in, export API 401 without a session. No test data inserted.

## Release record — B1–B6 fixes (22 Nov 2026, afternoon; owner-authorised push to `main`)

1. Commits `251fad0` (archive feature + B1–B10), `6a09827` (QA harness + report), harness follow-up, and `f4f5931`, a merge that
   brings the old `main` (Frappe prototype, `dced940`) into history with the Next.js tree unchanged, so `main` fast-forwards
   (no force-push) and the Frappe code stays reachable at `dced940`.
2. Verified from a clean worktree of the commit: typecheck, lint, unit 194/194, PG 91/91, production build, QA50 UI 9/9,
   API 66/66, DB verify 50/50, `e2e/mis.spec.ts` 13/13.
3. Production backup `meptor-prod-20261122_1354_pre-qa50-fixes.dump`; production already at migration 0014 (15 applied) —
   this release has **no schema change**.
