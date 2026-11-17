# Meptor MIS – architecture and operations

## 1. Architecture

```
Windows ── browser ── http://mis.localhost:8080/crm   (Frappe CRM UI: leads, kanban, tasks, notes, calls)
                     http://mis.localhost:8080/app/meptor-mis (desk: Weekly/Monthly MIS, income, settings)
                     http://localhost:8080          (existing Frappe HR site – unchanged)
                     http://localhost:3000          (Metabase OSS)
WSL "MeptorFrappe" (Ubuntu 24.04, Docker Engine, 8 GB cap)
└─ compose project meptor-hr  (stack/docker-compose.yml + stack/compose.mis.yml)
   ├─ frontend (nginx)   host → site map: mis.localhost → mis.localhost, everything else → meptor.localhost
   ├─ backend, websocket, queue-short, queue-long, scheduler   ← one image meptor-hrms:16
   │     bench apps: frappe 16.56 · erpnext · hrms · india_payroll · crm 1.92.0 · meptor_recruitment · meptor_mis
   ├─ db  MariaDB 11.8 ─ site DBs: meptor.localhost (HR, untouched) · mis.localhost (Frappe CRM + MIS)
   ├─ redis-cache, redis-queue
   ├─ metabase  (v0.64.6.2 OSS, heap 768 MB, mem_limit 1.75 GB) ─ reads mis_v_* views as metabase_ro
   └─ metabase-db  Postgres 16 (Metabase application DB: users, questions, dashboards; mem_limit 256 MB)
```

Decisions:

- **No second Frappe stack.** Frappe CRM was added to the existing bench image, and the MIS runs as a second *site* on the same containers, MariaDB and Redis. The only new containers are Metabase and its Postgres.
- **Separate site, `mis.localhost`.** MIS and DEMO records never enter the HR site's database. The site has only Frappe + CRM + meptor_mis installed (no ERPNext), so it stays light.
- **Frappe CRM is the working UI.** Leads, kanban boards, tasks, notes, call logs, assignment and the CRM statuses are all native CRM. The Meptor additions are custom fields, records and the `meptor_mis` app; no Frappe or CRM source was modified.
- **Single source of truth.** Every enquiry (candidate, employer or HR service) is one CRM Lead. Employer vacancies are *Meptor Job Requirement* records linked to the employer lead, so one employer can have many requirements. Income is *Meptor Income Entry* linked to the lead.
- **Frappe HR is not needed for the MIS.** Meptor's payroll service is for clients, so payroll is not built here. The existing HR evaluation site stays separate for Meptor's internal staff.

Memory measured after deployment (16 Nov 2026): Frappe containers about 0.45 GB in total, MariaDB 0.16 GB, Metabase about 1.35 GB, Metabase Postgres 0.06 GB. WSL used about 3.1 GB of 7.9 GB, with 4.8 GB available.

## 2. Navigation

- **Frappe CRM** (`/crm`): the sidebar has public pinned views for Candidate Leads, Employer Leads, Other HR Services, Follow-ups Due, Google Ads Leads, Meta Ads Leads and Candidate/Employer/HR Services Pipeline (kanban). Tasks, notes, call logs and organisations are CRM's own pages.
- **Desk** (`/app/meptor-mis`): a workspace with number cards and a sidebar containing:
  1. Overview
  2. Candidate Leads
  3. Employer Leads
  4. Other HR Services
  5. Recruitment (Job Requirements)
  6. Follow-ups
  7. Campaign Tracking
  8. Income Generation
  9. Weekly MIS
  10. Monthly MIS
  11. Recruiter Performance
  12. Consultant Performance
  13. Reports: MIS Reviews (PDF/Excel), Income vs Target, Income Targets, Campaigns, Stage History, Integration Log, Metabase, Frappe CRM
  14. Settings: MIS Settings, HR Service Categories, Non-conversion Reasons, Lead Sources, Lead Statuses, Meta Lead Sync, Data Import

## 3. Day-to-day use

| Task | Where |
|---|---|
| Work leads | CRM → a view (for example *Candidate Pipeline*), then drag cards between statuses. Before changing status, type the reason in the side panel's **Comment for this status change** so it is saved in the stage history. Lost-type statuses ask for a non-conversion reason. |
| Follow-ups | Set **Next Follow-up Date** on the lead. A CRM Task "Follow-up: …" is created for the lead owner automatically. *Follow-ups Due* lists Overdue and Due Today leads. |
| Employer requirements | Desk → Recruitment → new Job Requirement linked to the employer lead. Link candidates through the lead's *Matched Job Requirement* field. |
| Income | Desk → Income Generation → Income Entry: stream, client, currency, proposed / expected / invoiced amounts, and one payment row per receipt. HR services entries also hold the consultant budget estimate, feedback and suggestions. |
| Targets | Desk → Reports → Income Targets: one row per month, stream and currency. Add shortfall reasons and suggestions here. |
| Weekly MIS | Desk → Weekly MIS (pick the week). **Save as Weekly MIS Review** freezes the figures; add the narrative, then use **Download PDF / Download Excel**. Reports also export natively through ⋯ → Export (Excel/CSV) and Print/PDF. |
| Monthly MIS | Desk → Monthly MIS (pick any date in the month) → **Save as Monthly MIS Review**. |
| Automatic | Every day at 07:00 IST: follow-up statuses refresh. On the week-start day the previous week's Weekly MIS Review is created, and on the 1st the previous month's Monthly MIS Review is created. |

## 4. Operations

All commands run inside WSL as root (`wsl -d MeptorFrappe -u root`), from `/mnt/d/works/IT/meptor/frappe-hr`.

| Action | Command |
|---|---|
| Start / stop everything | `start-meptor-hr.ps1 [-Mis]` / `stop-meptor-hr.ps1` (Windows PowerShell) |
| Rebuild and deploy after code changes | `bash scripts/mis/02-deploy.sh` (set `SKIP_BUILD=1` to skip the image build) |
| Re-provision Metabase | `bash scripts/mis/03-metabase.sh` (rebuilds the questions and dashboards in the *Meptor MIS* collection) |
| Load / remove DEMO data | `docker exec meptor-hr-backend-1 bench --site mis.localhost execute meptor_mis.demo.create_demo` (or `.remove_demo`) |
| Run tests | `docker exec meptor-hr-backend-1 bench --site mis.localhost run-tests --app meptor_mis` |
| Back up the MIS site | `docker exec meptor-hr-backend-1 bench --site mis.localhost backup --with-files` (files land in `sites/mis.localhost/private/backups`) |
| Logs | `docker compose -p meptor-hr -f stack/docker-compose.yml -f stack/compose.mis.yml logs -f backend metabase` |

Credentials are in `stack/LOCAL-CREDENTIALS.txt`, and the generated secrets (Metabase passwords) are in `stack/.env`. Both are local only: do not commit or share them.

### Going to production (outline)

1. Run one server: 4 vCPU and 8 GB RAM. Use frappe_docker with Traefik and Let's Encrypt, and set the site name to the real domain.
2. Change the nginx map, or use `FRAPPE_SITE_NAME_HEADER=$host`, so that each domain maps to its site.
3. Put Metabase behind HTTPS on a sub-domain. Change its admin password and add Meptor users with *View* access to the *Meptor MIS* collection.
4. Schedule nightly backups of both MariaDB and Metabase's Postgres to off-site storage.
5. Remove the DEMO data (`remove_demo`) and set MIS Settings → Default Report Data Set = Live (done automatically by `remove_demo`).
