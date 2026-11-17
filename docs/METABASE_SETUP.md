# Metabase setup (as deployed)

> Status: **implemented and running** on the local stack. This replaces an earlier planning page that described a Next.js/Supabase design that was never built.

## What it is

Metabase Open Source (image `metabase/metabase:v0.64.6.2`) shows the Weekly MIS, Monthly MIS and Lead Sources dashboards. It reads the Frappe CRM site's MariaDB through **read-only SQL views**. Nothing is written back to the business database.

```
Frappe CRM site (mis.localhost)  ->  MariaDB  ->  views mis_v_*  ->  Metabase (read-only user metabase_ro)
                                                                       |
                                                    Metabase's own data (users, questions, dashboards)
                                                                       v
                                                              Postgres 16 (container metabase-db)
```

| Item | Value |
|---|---|
| URL (local) | http://localhost:3000 |
| Collection | *Meptor MIS* |
| Dashboards | Meptor Weekly MIS · Meptor Monthly MIS · Meptor Lead Sources & Campaigns |
| Business database account | `metabase_ro`: `SELECT` on the `mis_v_*` views only |
| Views | `mis_v_leads`, `mis_v_milestones`, `mis_v_stage_history`, `mis_v_payments`, `mis_v_income`, `mis_v_targets`, `mis_v_campaigns`, `mis_v_requirements`, `mis_v_tasks` |
| Time zone / week | Asia/Kolkata, week starts Monday |
| Passwords | generated into `stack/.env` (git-ignored); never stored in the repository |

## Filters on every dashboard

- **Period**: a relative date filter. Defaults: Weekly = *This week*, Monthly = *This month*, Lead Sources = *Previous 3 months*. No fixed dates are stored, so the defaults stay correct on live data.
- **Data set**: `DEMO` or `LIVE` (default `DEMO` while demo data exists). Every view has a `data_set` column.

**Remembered filter values.** Metabase remembers each user's last-used filter. If a dashboard opens on an unexpected period, click the reset (circular arrow) icon next to the filter to return to the default above. This is per user and does not change the dashboard.

## Rules that keep Metabase equal to the Frappe reports

- *Milestones* (stage reached) are counted once, in the period the lead first reached the stage or a later one (`mis_v_milestones`).
- *Overdue follow-ups* use the single rule in `MIS-REPORTING-LOGIC.md`: date passed and lead not closed (Won/Lost); On Hold leads are included. The card reads `follow_up_status = 'Overdue'`, the same field the CRM filter uses.
- Money is shown **per currency**. No exchange rate is applied in Metabase.
- Income is *collected* (payments by payment date). Proposed and invoiced amounts are separate.

## (Re)creating the dashboards

```bash
bash scripts/mis/03-metabase.sh        # creates/updates the database connection, questions, dashboards
bash scripts/mis/metabase-verify.sh    # queries every dashboard card (DEMO) and reports errors
```

The provisioning script is `scripts/mis/metabase_provision.py`. Edit the SQL there, not in the Metabase UI, so the repository stays the source of truth.

## Production notes

- Put Metabase behind HTTPS on its own host name and change the admin password; add Meptor users with *View* access to the *Meptor MIS* collection only.
- Metabase stores its own data in Postgres (`metabase-db`): include it in backups (`pg_dump`).
- Metabase needs about 1.4 GB of RAM with the settings used here (`-Xmx768m`).
