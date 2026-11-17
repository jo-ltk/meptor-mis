# Meptor MIS (Frappe app)

Weekly & Monthly Management Information System for Meptor HR Solutions, built **on top of Frappe CRM**
(no fork, no separate frontend). Frappe CRM remains the working UI for leads; this app adds the Meptor
data model, pipelines, stage history, income/targets, Weekly/Monthly MIS reports and Metabase views.

| Adds | How |
|---|---|
| Lead categories (Candidate / Employer / HR Service), Google/Meta source, campaign & UTM fields, candidate/employer/HR-service fields, follow-up fields | Custom Fields on **CRM Lead** + CRM side-panel/quick-entry layouts |
| Three pipelines with per-category status validation | CRM Lead Status records + `lead_events.validate` |
| Append-only stage history (previous/new status, user, time, comment) | **Meptor Stage History** |
| Employer requirements (many per employer) | **Meptor Job Requirement** |
| Campaign tracking (spend, cost/lead) | **Meptor Campaign** |
| Income: proposed / expected / invoiced / collected kept separate, per currency; consultant budget & feedback | **Meptor Income Entry** (+ payments) |
| Monthly targets with shortfall reasons & suggestions | **Meptor Income Target** |
| Weekly / Monthly MIS snapshot + narrative, PDF & Excel | **Meptor MIS Review** + print format |
| Google Ads lead-form webhook, Meta (CRM beta sync) routing, integration log | `api/google_ads.py`, **Meptor Integration Log** |
| Reports | Weekly MIS, Monthly MIS, Follow-up Monitor, Campaign Performance, MIS Recruiter/Consultant Performance, Income vs Target |
| Metabase | read-only SQL views `mis_v_*` |

Demo data (synthetic, `is_demo = 1`, "DEMO" prefix):
`bench --site mis.localhost execute meptor_mis.demo.create_demo` / `... meptor_mis.demo.remove_demo`

Tests: `bench --site mis.localhost run-tests --app meptor_mis`

See `D:\works\IT\meptor\frappe-hr\docs\MIS-*.md` for architecture, reporting logic, integrations and operations.

License: MIT
