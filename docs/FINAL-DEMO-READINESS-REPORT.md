# Meptor MIS – Final demo-readiness report

Audit date: 17 Nov 2026 (local stack, WSL distro `MeptorFrappe`, compose project `meptor-hr`).
Scope: audit and testing only. No code, configuration or business record was changed, nothing was committed or pushed, and `remove_demo` was not run. No secret values appear in this report.

Status key: **PASS** · **FAIL** · **BLOCKED** · **NOT TESTED**

---

## 1. Overall demo readiness: **READY WITH LIMITATIONS**

The application works end to end. Every automated test passed, every figure that was cross-checked matches its source, and no layout or console defect appeared at any of the four screen widths. Nothing found blocks a demo.

The limitations are:
- **Google Ads and Meta are not live.** Neither integration was tested against the real service. Both must be presented as "built, tested with simulated data, awaiting credentials".
- **One security finding must be fixed before the repository is shared with anyone** (a database root password is committed, see B1).
- **All 15 client confirmations are still open.** None blocks the demo; all affect production.
- **A few small presentation traps** (section 10) can make a demo look wrong if the presenter is not warned.

---

## 2. Environment test results

| Check | Status | Evidence |
|---|---|---|
| WSL distro running | PASS | `MeptorFrappe` Running, version 2 |
| Docker containers | PASS | 11 services up (backend, frontend, websocket, queue-short, queue-long, scheduler, db, redis-cache, redis-queue, metabase, metabase-db). The one-shot `configurator` exited 0, as designed. MariaDB and Metabase-Postgres report healthy. |
| Frappe backend / frontend | PASS | `/api/method/ping` returned 200 on both sites |
| MariaDB, Redis | PASS | MariaDB healthy; both Redis containers up |
| Background workers and scheduler | PASS | 2 workers online. Scheduler enabled and not inactive on `mis.localhost`; its most recent scheduled-job log entries show status Complete. |
| MIS site (`mis.localhost`) | PASS | `/app/meptor-mis` 200. Apps: frappe 16.56.0, crm 1.92.0, meptor_mis 0.1.0 |
| CRM UI | PASS | Works after login. Logged out, `/crm` shows Frappe CRM's own "Not Permitted" page with a Login link (see section 10) |
| HR site (`localhost:8080`) | PASS | Responds 200; apps unchanged (frappe, erpnext, hrms, india_payroll, meptor_recruitment). Not touched during the audit. |
| Metabase + Postgres | PASS | `/api/health` 200. Image `metabase/metabase:v0.64.6.2`. Login page loads. |
| Logins | PASS | Frappe and Metabase logins worked (via the test suite's real login screens) |
| Container logs | PASS | No scheduler or queue errors. Backend: gunicorn worker recycles (SIGTERM). Metabase: a known Jetty metrics warning. Neither affects users. |
| Memory headroom | PASS, watch | WSL 2.7 GB used of 7.9 GB. **Metabase uses 1.40 of its 1.75 GB cap (about 80%).** |

---

## 3. Functional test results

Automated tests actually run:

| Suite | Result |
|---|---|
| `bench --site mis.localhost run-tests --app meptor_mis` | **10 of 10 passed** (7.3 s) |
| Playwright UI suite (`qa/`, desktop 1440 + mobile 390) | **17 of 17 passed** (3.5 min) |
| Own read-only checks against the database and Metabase API | See sections 4 and 6 |

| Area | Status | Notes |
|---|---|---|
| Candidate lead create / edit / search / move stage | PASS | Playwright 03, 04, 05; unit tests for the starting stage and for the history row |
| Employer lead | PASS | Same tests |
| HR-service enquiry | PASS | Same tests |
| Category-specific pipelines | PASS | Unit test: an Employer lead cannot take a Candidate-only stage |
| Google and Meta source tracking | PASS | Source normalised to Google Ads / Meta Ads in the data, the reports and Metabase. This tests the tracking, not live ingestion (see section 7). |
| Stage movement and history | PASS | History rows are written on every change and cannot be edited (unit test) |
| Follow-up task creation and completion | PASS | Unit test creates the CRM Task; Playwright 06 creates, reschedules and completes one |
| Overdue follow-up filtering | PASS, with a minor inconsistency | Works, but the CRM filter and Metabase give different counts (89 against 83, see B2) |
| Weekly MIS calculations | PASS | Busiest demo week (24–30 Aug): every milestone count equals the independent count from the SQL view. Enquiries 13 + 6 + 2 = 21 equals the view. |
| Monthly MIS calculations | PASS | October: enquiries 86 equals 49 + 19 + 18 from the view. INR collected 274,500 equals 22,000 + 67,500 + 185,000. AED collected is 0. |
| Income tracking and currency separation | PASS | See section 4 |
| Targets against actual income | PASS | Income vs Target: targets INR 1,960,000 and AED 60,000; collected INR 704,500 and AED 3,750. Both equal the underlying tables. |
| Frappe reports | PASS | All 7 run without error: Weekly (98 rows), Monthly (269), Follow-up Monitor (244), Campaign Performance (9), Recruiter (3), Consultant (2), Income vs Target (16). Live data set also runs (returns zeros). |
| Exports | PASS | Saved MIS Review exports to PDF (62 KB) and Excel (8.5 KB); Playwright 09 passed |
| Metabase – three dashboards | PASS | Every question card on Weekly MIS, Monthly MIS and Lead Sources & Campaigns returned a result with no error, for both DEMO and LIVE. LIVE correctly returns zeros. Playwright 10 passed (date filter changes the figures). |
| CSV import fallback | NOT TESTED, and the documented headers are wrong | Not run, because it would write records. See B5. |

---

## 4. Data validation results

| Check | Status | Result |
|---|---|---|
| 287 demo records present | PASS | 287 CRM Leads (174 Candidate, 58 Employer, 55 HR Service) |
| All flagged `is_demo` | PASS | 287 with `is_demo = 1`, 0 with `is_demo = 0`. Also flagged: all 69 Income Entries, 16 Targets, 8 Campaigns and 76 Job Requirements. All 198 tasks and 1,140 stage-history rows belong to demo leads. |
| Demo clearly identifiable | PASS | Every lead name ends "(DEMO)", organisations start "DEMO", and a banner reads "You are looking at DEMO data". The docs say "prefix"; it is a suffix on lead names (B5). |
| Reports default to Demo | PASS | MIS Settings default is Demo; the report header shows "Data set: Demo". The Metabase DEMO/LIVE filter defaults to DEMO. |
| No double counting of skipped stages | PASS | 0 duplicate (lead, milestone) rows in the view; 0 leads where distinct milestones differ from highest rank. Unit test confirms a lead that jumps from Contacted to CV Shared counts the skipped stages once, and moving backwards does not count again. |
| INR and AED separate | PASS | Entries and payments are split per stream and currency. No report adds currencies. Totals are shown per currency. |
| Proposed, invoiced, collected separate | PASS | Separate fields on Income Entry. Collected comes only from payment rows. No entry is overpaid. |
| Dashboards match underlying views | PASS | Metabase: 287 enquiries, 126 Google, 130 Meta, 11 joined, INR 704,500, equal to the views. Overdue is 83 in both Metabase and the view (see B2 for the CRM figure). |
| No real personal data | PASS | All 287 emails are at `example.com`. All phone numbers are `+91 90000 xxxxx`. 0 file attachments. The 7 users are all `example.com` addresses plus Administrator and Guest. |
| Existing records unchanged | PASS | Snapshot before and after all tests: lead modified-time hash, income, stage-history and target hashes identical; row counts identical. The only difference is +13 Comment rows. These are Frappe's own "Deleted" audit entries from the Playwright cleanup that removed its 3 test leads (see "Side effects" below). |

---

## 5. UI and browser test results

Chromium only. 15 pages at each of 4 widths, with console errors, HTTP errors, failed requests and horizontal overflow recorded. The pages were the Dashboard, 7 reports, Income list, MIS Reviews, MIS Settings, Integration Log, CRM Leads, CRM Tasks, CRM Kanban and the 3 Metabase dashboards, giving 72 page loads.

| Width | Status | Result |
|---|---|---|
| 1920 | PASS | 18 of 18 loaded. 0 overflow. No errors on Frappe pages. |
| 1440 | PASS | Same |
| 768 | PASS | Same |
| 390 | PASS | Same. Mobile dashboard is single column with all three add buttons reachable. |

| Check | Status | Notes |
|---|---|---|
| Horizontal overflow | PASS | 0 px on all 72 loads |
| Failed network requests | PASS | None (no 4xx or 5xx) |
| Console errors on Frappe and CRM pages | PASS | None |
| Console errors on Metabase | PASS, cosmetic | One Content-Security-Policy console message from Metabase's own pages, at every width. No visible effect. |
| Search, filters, buttons, dropdowns | PASS | Playwright 04, 07, 08 and the mobile suite |
| Navigation | PASS | Sidebar reaches every area (Playwright 02; mobile menu test) |
| Overlapping elements | PASS | None seen in screenshots reviewed (Dashboard 390, Weekly MIS 390, Metabase Weekly 1440, CRM kanban 1440). Not all 72 screenshots were reviewed by eye. |
| Empty and loading states | PASS | LIVE data set shows zeros and empty tables cleanly; no crash |
| Chart rendering while changing Weekly MIS filters quickly | PASS, with a low-severity console error | See B4. The report always ended in the correct state with the table and chart drawn. |
| Cosmetic | NOTE | On mobile the Weekly MIS chart's x-axis labels are truncated ("C…", "E…", "H…") |

---

## 6. Security and GitHub results

Repository inspected: `frappe-hr` (remote `jo-ltk/meptor-mis`, **private**, 191 tracked files, 3 commits).

| Check | Status | Notes |
|---|---|---|
| No `.env` files tracked | PASS | `stack/.env` exists locally and is ignored |
| No `LOCAL-CREDENTIALS.txt` | PASS | Ignored; never in git history |
| No passwords, keys or tokens in tracked files | **FAIL** | A MariaDB root password is hardcoded in `stack/docker-compose.yml` and is in commit `83f198a` (B1). No Google, Meta, GitHub or cloud tokens found (pattern scan for `ghp_`, `AIza`, `AKIA`, `EAA`, private-key blocks: none). |
| No database dumps or runtime volumes | PASS | `backups/` and `wsl/` are ignored and absent from git |
| No real candidate documents or personal data | PASS | None tracked; demo data is synthetic |
| `.gitignore` protects sensitive files | PASS, with gaps | Covers `.env`, `stack/LOCAL-CREDENTIALS.txt`, `backups/`, `wsl/`, `qa/.auth/`, logs and `node_modules`. **Not covered:** `.env.*` variants, `*.sql`, `*.gz`, `*.pem`, `*.key`. |
| `.env.example` placeholders only | **FAIL** (not present) | The pushed repo has **no** `.env.example`; `stack/.env` is generated by the scripts. The legacy Next.js repo has one and it contains empty placeholders only. |
| Installation docs accurate | PASS with notes | Version numbers, URLs and the commands I checked match the running system. Not verified by a clean install (NOT TESTED). Paths are hardcoded to `D:\works\IT\meptor\frappe-hr` and to the WSL distro name. `docs/METABASE_SETUP.md` is stale and contradicts the deployed system (B5). |
| Hardcoded demo password constant | NOTE | `apps/meptor_recruitment/meptor_recruitment/demo.py` sets a demo user password constant. It is HR-site demo data and not the MIS, but it is a literal in git. |

---

## 7. Integration status

| Integration | Status | What is actually proven |
|---|---|---|
| Google Ads lead-form webhook | **Simulated only.** Not live. | Endpoint `meptor_mis.api.google_ads.lead_webhook` exists. Unit test `test_google_webhook` passed: valid payload creates a Google Ads lead; duplicate is rejected; wrong key is rejected; Google's `is_test` payload is logged without creating a lead; the key never appears in the log. The webhook is **disabled** in MIS Settings (no key set), the Integration Log has 0 rows, and no HTTPS public URL exists. Google has never called it. The URL shown in Settings has no port and no HTTPS, so it is a placeholder until a real host exists. |
| Meta (Facebook / Instagram) | **Not configured. Not tested.** | Relies on Frappe CRM's built-in lead sync, which CRM labels beta. There is no Lead Sync Source and no token. Source normalisation to "Meta Ads" is covered by a unit test (`test_meta_source_normalised`). No lead has ever been pulled from Meta. |
| CSV import fallback | NOT TESTED | Documented. Column headers in the docs do not match the CRM Lead field labels (B5), so the import would need column mapping or the docs corrected first. |
| Campaign spend | Manual | The Google Ads API (pull of spend) is not connected; spend is typed on the Campaign record. |

**Do not tell the client that Google or Meta leads flow in automatically today.**

---

## 8. Pending client confirmations (from `docs/MIS-CLIENT-CONFIRMATIONS.md`)

"Before demo" means a decision that changes what the client sees or how you must word the demo. None of the 15 blocks the demo technically.

| # | Topic | Current default | Impact if unconfirmed | Needed |
|---|---|---|---|---|
| 1 | Name of the weekly report ("WPSR"/"WPRS") | "Weekly MIS" | Wrong label on reports and workspace. Cosmetic. | Ask in the demo; rename before production |
| 2 | Reporting week | Monday–Sunday, Asia/Kolkata | Every weekly count moves to a different week if wrong | **Ask during the demo.** Weekly figures depend on it. Must be confirmed before production. |
| 3 | Financial year | April–March | Quarter-to-date and year-to-date columns wrong | Production |
| 4 | Consultant budget estimation | Manual entry only | The client brief mentions it, so expect questions. No automatic figure. | **Mention in the demo**; formula before production |
| 5 | Meaning of "income from candidates" | Stream "Candidate", no fixed fee | Candidate income may be classed wrongly | Production, but discuss in the demo |
| 6 | Employer payment models | 6 listed options | Wrong or missing option on the lead form | Production |
| 7 | HR service categories | 7 listed | Wrong or missing category in reports | Production |
| 8 | Non-conversion reasons | 12 listed | Lost-reason report uses the wrong list | Production |
| 9 | Follow-up thresholds | 24 h / 7 d / 3 d / 7 d | "Pending" and "no update" flags fire at the wrong times | Production |
| 10 | AED to INR exchange rate | None for live data. **22.7 is in settings for illustration** | Without an agreed rate, totals stay per currency. With the invented rate, a combined total is possible (see B3). | Production; **disclose in the demo** |
| 11 | Monthly income targets | None for live data (demo targets are made up) | Income vs Target is empty on live data | Production |
| 12 | Who is a recruiter, BD person or consultant | Taken from Lead Owner | Performance reports attribute work to the wrong people | Production |
| 13 | Google Ads | Webhook built; simulated tests only | No automatic Google leads | Production: HTTPS URL, webhook key, form-ID mapping |
| 14 | Meta | CRM beta lead sync; not configured | No automatic Meta leads | Production: Meta token with `leads_retrieval`, Page and forms |
| 15 | Real data migration | Not done; no real data supplied | System starts empty | Production: Excel and existing CRM exports, cleaned |

**Missing client data and rules (not in the document, needed for production):**
- Real Excel / CRM exports and their column meanings (item 15).
- The user list: who may see what (candidate personal data against management totals), plus who may edit stages and income. Frappe roles and Metabase view access are not yet agreed.
- Meta Business and Google Ads account access, and the real form IDs and campaign names.
- A production domain with HTTPS and hosting (the docs outline one 4 vCPU / 8 GB server; nothing is provisioned).
- A privacy / retention rule for candidate personal data and CVs (the CRM Lead has a CV attachment field).
- Definition of "success" per stream if different from the current ones (Joined, Joining Confirmed, Converted).
- Currency policy beyond INR and AED, if other currencies occur.
- Backup and ownership of the system after hand-over.

---

## 9. Bugs found

| ID | Severity | Summary | Reproduction | Suggested fix (not applied) |
|---|---|---|---|---|
| **B1** | **High** (security; not demo-blocking) | MariaDB root password hardcoded in a tracked file. It is the same value the live database uses, and it is in git history (commit `83f198a`) of a **private** repo. | Open `stack/docker-compose.yml`, line with `MYSQL_ROOT_PASSWORD`. `git log -S` on that value finds `83f198a`. | Reference `${DB_PASSWORD}` from `stack/.env` instead of a literal; rotate the database password; decide whether to rewrite history before anyone else gets access. Do this before sharing the repo or going to production. |
| B2 | Low | Overdue count differs: 89 in the CRM list filter (*Follow-up Status = Overdue*) against 83 in Metabase and the MIS views. The difference is 6 leads in **On Hold**, which the MIS treats as not open but whose status still reads "Overdue". | CRM → Leads, filter Follow-up Status = Overdue → 89. Metabase Weekly MIS → "Overdue follow-ups (today)" → 83. Also: the desk number card "MIS: Overdue Follow-ups" is coded with `is_demo = 0`, so it would show 0 on this demo-only site (code reading only; not seen on screen). | Decide whether On Hold counts as overdue; make `follow_up_status` and `is_open` agree. Or do not show both numbers side by side. |
| B3 | Low | `remove_demo` does not remove the 22.7 AED to INR rate that `create_demo` adds to MIS Settings. After going live, that invented rate would still be active. | Read `demo.py`: `create_demo` appends the AED→INR 22.7 row; `remove_demo` deletes leads, income, targets, reviews and campaigns but not the rate. (Code reading; `remove_demo` was deliberately not run.) | Have `remove_demo` delete it, or get the real rate first (item 10). |
| B4 | Low | Console error `NotFoundError: removeChild` when Weekly MIS filters change very quickly. | Open Weekly MIS. Change the Data Set filter 4 times with about 300 ms between changes. 1 page error is logged. Not seen with 1.5 s gaps, nor with 12 changes issued back-to-back. The report always finished correctly (table and chart drawn). The stack points to Frappe's own chart code in `desk.bundle`, not Meptor code. | Upstream Frappe-charts behaviour; no action needed for the demo. |
| B5 | Low (documentation) | (a) `MIS-INTEGRATIONS.md` CSV headers do not match real field labels: *Mobile No* is "Mobile No.", *Lead Category* is "Enquiry Type", *No. of Positions Required* is "Number of Positions", *Remarks* is "Notes". (b) Docs say demo records carry a "DEMO" prefix; lead names carry a "(DEMO)" suffix. (c) `docs/METABASE_SETUP.md` says Metabase is "not implemented" and describes a Next.js/Supabase design. (d) The README's title and opening still describe only the HR evaluation. | Compare the documented headers to **Data Import → CRM Lead → Download template**. Read the first 3 lines of `METABASE_SETUP.md`. | Edit the docs. The client may read `METABASE_SETUP.md`, so fix or remove it first. |
| B6 | Low (tooling) | `scripts/mis/metabase_verify.py` crashes (`KeyError: 'name'`, HTTP 404) on dashboard text/heading cards, so the existing verification script cannot complete. | Run `scripts/mis/metabase-verify.sh`. | Skip dashcards with no `card_id`. I used my own checker for this audit. |
| B7 | Info | `.gitignore` gaps (`.env.*`, `*.sql`, `*.gz`, `*.pem`, `*.key`) and no `.env.example` in the pushed repo. | `git check-ignore` on those names. | Add the patterns and an `.env.example` with placeholder names. |
| B8 | Info | Metabase is at about 80% of its memory cap (1.40 of 1.75 GB). | `docker stats` | Fine for a demo; monitor on a busy day. |

No defect was found that prevents a demo.

**Side effects of this audit (to be transparent):**
- The Playwright suite created 3 test leads ("QA TEST …") and its own cleanup deleted them. Frappe left 13 "Deleted" audit comments and Deleted-Document entries, and the lead number series has most likely moved forward by 3 (not checked). No demo record changed.
- Metabase stores each user's last-used filter. The date-filter test left the Weekly MIS dashboard showing **"Previous 2 months"** for the Metabase admin user instead of its default (see section 10).
- A temporary `qa/_audit_tmp/` folder I created inside the repo was deleted. `git status` for the repo was clean at the end apart from this report file.

---

## 10. Exact actions required before the demo

1. **Start and check the stack.** Run `start-meptor-hr.ps1 -Mis`, then open `http://mis.localhost:8080/app/meptor-mis` and `http://localhost:3000`. Log in to **both** before the client arrives and stay logged in. Logged out, `/crm` shows a plain "Not Permitted" page.
2. **Reset the Metabase Weekly MIS dashboard filter.** Open it and click the reset (↻) icon next to *Period*. At the moment it shows "Previous 2 months" instead of "This week".
3. **Pick a busy week for the Weekly MIS.** Today (17 Nov) the default week has only a handful of demo records and a tiny chart. Use **24–30 Aug 2026** (about 100 milestone events) or the saved review for **9–15 Nov**.
4. **Keep the demo on the DEMO data set.** The banner and "(DEMO)" names are the safeguard; do not switch to Real data.
5. **Prepare the wording for Google and Meta.** Say: "built and tested with simulated leads, waiting for your accounts." Do not claim live leads.
6. **Do not show the overdue count in two places** (CRM filter 89 against Metabase 83) unless B2 is fixed first.
7. **Do not demonstrate the CSV import** unless the headers in the docs are corrected (B5).
8. **Do not use the 22.7 exchange rate as a business number.** Say it is illustrative.
9. **Rotate the committed database password and remove it from `docker-compose.yml` (B1)** before the repo is shared with anyone. This does not affect the demo, but do not leave it.
10. Close other heavy applications. Metabase uses about 1.4 GB.

## 11. Items that can wait until production

- All 15 client confirmations (section 8), apart from the demo talking points in 2, 4, 5, 10, 13 and 14.
- Live Google Ads webhook, HTTPS host and webhook key.
- Meta access token, Page and forms; Frappe CRM lead-sync setup.
- Real data migration and CSV import testing.
- Real exchange rate, monthly targets, thresholds, categories and roles.
- Deleting demo data with `remove_demo` (and the leftover rate, B3).
- User accounts, role permissions and Metabase access for Meptor staff.
- Production hosting, backups of MariaDB and Metabase-Postgres, and `.gitignore` / `.env.example` tidy-up.
- Doc corrections (B5), the follow-up status definition (B2), and `metabase_verify.py` (B6).
- A clean-machine installation test, and testing in Firefox and Safari.

## Not covered by this audit

- A clean install from a fresh GitHub clone (NOT TESTED).
- Role and permission testing for different users (NOT TESTED).
- Live Google Ads / Meta delivery (BLOCKED: no credentials).
- Load or performance testing, accessibility scan, browsers other than Chromium, and real phones or tablets (NOT TESTED).
- Visual review of every one of the 72 screenshots; four were reviewed by eye.
- The desk number cards on the workspace were not viewed on screen.

---

## Client-demo checklist

- [ ] Stack running; logged in to the MIS desk, CRM and Metabase; DEMO banner visible
- [ ] Metabase Weekly period filter reset (↻); a busy week chosen for Weekly MIS (24–30 Aug)
- [ ] Browser zoom 100%, notifications off, other heavy apps closed
- [ ] Wording ready for: Google/Meta "simulated, not live"; exchange rate "illustrative"; consultant budget "manual for now"
- [ ] List of the open confirmations (section 8) to hand over, with items 2 and 4 marked "please answer today"
- [ ] Backup plan: the saved screenshots, plus the saved Weekly (9–15 Nov) and Monthly (October) reviews that export to PDF/Excel

## Recommended demonstration sequence (about 20 minutes)

1. **Dashboard (2 min).** Open the MIS dashboard; show the DEMO banner, the key figures and follow-ups due.
2. **Capture an enquiry (3 min).** Add a Candidate enquiry from the dashboard button; show that Employer and HR Service use their own forms. Mark the Source as Google Ads or Meta Ads.
3. **Pipeline (3 min).** In CRM open the Candidate Pipeline kanban; drag a lead one stage forward with a comment; open the lead to show the stage history and the automatic follow-up task.
4. **Follow-ups (2 min).** Open *Follow-ups Due*; complete one task.
5. **Weekly MIS (3 min).** Open the report for 24–30 Aug; walk through sections A to E; point out Google / Meta / Other columns and that skipped stages count once.
6. **Monthly MIS and income (3 min).** Open October; show INR and AED shown separately, then Income vs Target.
7. **Export (1 min).** Open a saved MIS Review; download PDF and Excel.
8. **Metabase (3 min).** Show the three dashboards: Weekly MIS, Monthly MIS and Lead Sources & Campaigns (Google against Meta side by side). Change the period filter once.
9. **Integrations and next steps (2 min).** State plainly what is simulated; hand over the 15 confirmations and ask for items 2 and 4 now.
