# Items for Meptor to confirm

The build follows the Weekly Update Sheet. The points below were **not** defined in the source material, so each one has a configurable default. Nothing here is real company data.

| # | Topic | Current default | Where to change |
|---|---|---|---|
| 1 | Name of the weekly report ("WPSR" / "WPRS" in the handwritten notes is unclear) | **Weekly MIS** | Report and workspace labels |
| 2 | Reporting week | **Monday–Sunday**, Asia/Kolkata | MIS Settings → Week Starts On |
| 3 | Financial year used for quarter and year-to-date figures | **April–March** | MIS Settings → Financial Year Starts In |
| 4 | "Total budget estimation for the assigned consultants from the income generated" | **Not calculated.** It is entered manually on each HR-services Income Entry (*Consultant Budget Estimate* plus *How the budget was estimated*). A % of income or a fixed amount per engagement can be switched on. | MIS Settings → Consultant Budget Estimation |
| 5 | What "income generated from candidates" means (registration or service fee, or something else) | Income stream **Candidate**, with no fixed fee | Income Entry |
| 6 | Payment models offered to employers | % of annual CTC / fixed fee per position / retainer / milestone-based / candidate-paid / other | Custom Field options on CRM Lead → *Payment Model* |
| 7 | HR service categories | HR Consultancy, Payroll Management, Employee Onboarding, Training & Development, Performance Management, HR Compliance, Other HR Services | Settings → HR Service Categories |
| 8 | Non-conversion reasons | 12 reasons (No response, Fee not acceptable, Budget, Chose another provider, and others) | Settings → Non-conversion Reasons |
| 9 | Follow-up thresholds | Without contact 24 h, proposal/agreement pending 7 days, interview feedback 3 days, no update 7 days | MIS Settings |
| 10 | Exchange rate AED→INR used to combine currencies | **None for live data.** Totals stay per currency. The demo uses 22.7 for illustration only. | MIS Settings → Exchange Rates |
| 11 | Monthly income targets per stream and currency | None for live data | Income Targets |
| 12 | Who is a recruiter, a business-development person or a consultant | Taken from the lead's **Lead Owner** (CRM assignment) | CRM lead assignment and assignment rules |
| 13 | Google Ads | Webhook built and tested with simulated payloads. **Needs:** HTTPS public URL, webhook key, form IDs → category mapping | MIS Settings → Google Ads, Lead Form Routing |
| 14 | Meta (Facebook / Instagram) | Uses Frappe CRM's built-in **beta** lead sync. **Needs:** Meta access token with leads_retrieval, the Page and forms | CRM → Settings → Lead Syncing; MIS Settings → Lead Form Routing |
| 15 | Real data migration from Excel and the existing CRM | Not done; no real records were supplied | CSV import (docs/MIS-INTEGRATIONS.md) |
