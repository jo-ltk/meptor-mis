# Meptor MIS – reporting logic

These rules apply to the Frappe reports (Weekly MIS, Monthly MIS and the others), the MIS Review PDFs and Excel files, and the Metabase dashboards. The rules are coded in `meptor_mis/mis/engine.py`, the Metabase SQL views are in `meptor_mis/setup/views.py`, and the pipelines are defined in `meptor_mis/pipeline.py`.

## 1. Lead categories and pipelines (from the Weekly Update Sheet)

Every enquiry is one **CRM Lead**, so there is a single source of truth for each lead. Its **Lead Category** decides which statuses it may use. The server rejects statuses that belong to another category.

| Category | Pipeline (in rank order) | Side statuses |
|---|---|---|
| Candidate | New Enquiry → Contacted → Screening → Registered → Suitable for Vacancy → CV Shared → Interview → Selected → **Joined** | On Hold, Rejected, Not Interested, Lost |
| Employer | New Enquiry → Contacted → Requirement Received → Fee Discussion → Payment Model Agreed → Proposal Sent → Agreement Signed → Recruitment Active → Placement → **Joining Confirmed** | On Hold, Rejected, Not Interested, Lost |
| HR Service | New Enquiry → Contacted → Consultation → Commercial Discussion → Proposal Sent → Agreement Signed → Follow-up → **Converted** | On Hold, Rejected, Not Interested, Lost, Not Converted |

"Total Enquiries" is a count, not a stage. A Lost-type status requires a **non-conversion reason**, which is CRM's *Lost Reason* field. The reasons are configurable under Settings → Non-conversion Reasons.

## 2. Stage history (append-only)

Every status change writes a row to **Meptor Stage History** with:

- the previous status and the new status;
- the new status's pipeline rank;
- the user who made the change and the date and time;
- the comment from the lead's *Comment for this status change* field.

Rows cannot be edited; the controller refuses any update. CRM's own *status change log* is kept unchanged alongside it.

## 3. Counting rules

| Figure | Rule |
|---|---|
| **Enquiries in period** | Leads whose *Enquiry Date* falls inside the period. |
| **Milestone in period** (Contacted, Screening, CV Shared, Joined and the other stages) | A lead counts in the period in which it **first** reached that stage **or any later stage**. Skipped stages are achieved by reaching a later one, and moving back never counts a stage again. Current status is **not** re-counted every period. |
| **Lost / not converted in period** | Leads that moved into a Lost-type status during the period. |
| **Open pipeline, follow-up monitoring and pending payments** | A snapshot at the period end (or today, if the period end is later). Overdue follow-ups use the lead's *Next Follow-up Date*. Pending proposals, agreements and interviews use *Current Status Since*. |
| **Source** | Google Ads, Meta Ads or Other, taken from CRM *Source*. CRM's Facebook/Instagram sync source ("Facebook") is normalised to **Meta Ads**. |

### Follow-up monitoring thresholds (MIS Settings)

| Item | Default |
|---|---|
| Lead without contact | Still *New Enquiry* with no *Last Contacted On*, more than 24 hours after creation |
| Pending proposal | In Fee Discussion, Payment Model Agreed or Commercial Discussion for more than 7 days |
| Pending agreement | In Proposal Sent for more than 7 days |
| Interview awaiting feedback | Candidate in *Interview* for more than 3 days |
| Recruitment assignment without update | Employer lead in *Recruitment Active*, or open Job Requirement, not updated for 7 days |

### Follow-up rule (one definition for CRM, reports and Metabase)

A follow-up is **due** or **overdue** when the lead's *Next Follow-up Date* is today/earlier and the lead is **not closed** (not Won and not Lost). **On Hold leads are included**: they are not "open pipeline", but the follow-up date was a promise to the client or candidate. The CRM *Overdue* filter, the Follow-up Monitor, the Weekly/Monthly MIS, the dashboard and the Metabase "Overdue follow-ups" card all use this rule, so they show the same number (89 on the demo data). *Open pipeline* counts still exclude On Hold. If Meptor decides that On Hold leads should not be chased, change `is_followable()` in `meptor_mis/pipeline.py` and the matching *Follow-up Status* calculation.

## 4. Periods

- **Weekly MIS:** 7 days, starting on *Week Starts On* (MIS Settings; default **Monday–Sunday**, still to be confirmed by Meptor).
- **Monthly MIS** has these columns:
  - current month;
  - previous month;
  - month-on-month change and change %;
  - **quarter-to-date**, using financial-year quarters (Apr–Jun, Jul–Sep and so on);
  - **financial-year-to-date**, where the year starts in April by default (configurable).
- **Time zone:** System Settings, set to **Asia/Kolkata**.
- **Metabase:** the start of the week is set to Monday and the report time zone to Asia/Kolkata.

## 5. Money

- Each **Income Entry** keeps these amounts separately: **proposed** (proposal value and date), **expected** (agreed but not yet invoiced), **invoiced**, **collected** (the sum of its payment rows, each with its own payment date) and **outstanding** (invoiced minus collected).
- Collected income is counted on the **payment date**.
- Pending payments are counted **as of the period end**.
- **Currencies are never added together** unless MIS Settings → Exchange Rates holds a **verified** rate (the *Verified* box ticked, a *Rate Source* written, and an *Effective From* date on or before the report date) into the reporting currency (INR) for every currency involved. No rate is assumed or supplied by the system. Without one, the report states that a verified rate is missing instead of showing a total. A rate that is entered but not verified is ignored.
- Targets are monthly, per income stream (Candidate, Employer or HR Services) and per currency. Shortfall is target minus collected, never below zero. Achievement % is collected divided by target.

## 6. DEMO and Live data

Synthetic records have **DEMO Record = 1**. Lead names end with "(DEMO)" and organisations start with "DEMO". Every report has a **Data Set** filter (Live, Demo or All):

- The default comes from MIS Settings.
- On this demonstration site the default is **Demo**. Removing the demo data switches it back to **Live**.
- Every Metabase view exposes `data_set` (`LIVE` or `DEMO`), and every dashboard has a *Data set* filter.
