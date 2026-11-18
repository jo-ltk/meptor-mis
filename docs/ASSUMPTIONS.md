# Assumptions, open questions and how to change things

No real Meptor export has been seen yet. Everything below is a configurable default.

## Assumptions made

| # | Topic | Assumption / default | Where to change |
|---|---|---|---|
| 1 | Source of data | Manual Excel/CSV exports from Meptor's CRM; no API | – |
| 2 | Columns | The template's column names; real exports are matched on the mapping screen | Import → Match columns (saved matchings) |
| 3 | Record ID | CRM exports contain a stable record ID; without it rows are imported but cannot be updated later | – |
| 4 | Candidate stages | New Enquiry → Contacted → Screening → Registered → **Suitable for Vacancy** (alias "Suitable") → CV Shared → Interview → Selected → Joined; side statuses On Hold, Rejected, Not Interested, Lost | Settings → Stages |
| 5 | Employer stages | Frappe baseline, 10 stages, none merged or removed | Settings → Stages |
| 6 | HR-service stages | New Enquiry → Contacted → Consultation → Commercial Discussion → Proposal Sent → Agreement Signed → Follow-up → Converted (+ Not Converted) | Settings → Stages |
| 7 | Google vs Meta | Facebook / Instagram / FB / IG → Meta; Google / AdWords → Google; others "Other" | Settings → Sources |
| 8 | Reporting week | Monday–Sunday, Asia/Kolkata; Weekly MIS defaults to the last complete week | Settings → Reporting rules |
| 9 | Financial year | April–March (quarters Apr–Jun …) | Settings → Reporting rules |
| 10 | Currencies | INR (reporting), AED, USD, SGD; never combined without a verified rate | Settings → Currencies |
| 11 | Income meaning | `amount` = value of the record in its current status; collected only from payment rows (`paid_date` + `paid_amount`); several rows with the same record ID add payments | Template / mapping |
| 12 | Targets | Monthly per income type and currency; quarter/year targets only where no monthly target exists | Income and Targets page or Targets import |
| 13 | Follow-ups | On Hold leads count as due/overdue (Frappe rule); won and lost never | Settings → Reporting rules |
| 14 | "Employer placements" KPI | Leads reaching the *Placement* stage | Dashboard code (`reports.ts`) |
| 15 | Team performance | Uses the export's "assigned to" text; not linked to MIS users | – |
| 16 | PDF | Browser "Print / PDF" with print styles (no server-side PDF engine) | – |

## Questions for Meptor (from the Frappe review, still open)

1. Real sample exports (3–10 rows of each type; two exports one week apart).
2. Does the CRM export stage-change dates or an activity log? (Decides exact vs observed history.)
3. Is there a stable record ID per lead / employer / enquiry?
4. Full list of stage names per lead type, and which mean "lost / not converted".
5. How Google and Meta leads are labelled in the source column.
6. Confirm week start, financial year, currencies and monthly targets.
7. Can exports be taken weekly on a fixed day (e.g. Monday 09:00 IST)?
8. Meaning of "income from candidates" and of the consultant budget estimate (not built yet).

## How to change things later

**Stage names / order / new stages** – Administration → Settings → Stages. Rename a stage (reports follow),
edit its row label in the Weekly/Monthly MIS, move it up/down, add a stage after any other, deactivate a
stage. History is stored by stage, and ranks are read at report time, so "reached this or a later stage"
always uses the current order.

**CRM stage names** – Settings → Stages → *Other names in CRM exports*, or during an import when unknown
values are listed. Unknown names are never accepted silently.

**Sources** – Settings → Sources: add sources, choose Google / Meta / Other, add export spellings.

**Service categories, non-conversion reasons, payment models** – Settings → Lists. Unknown values are
imported with a warning, so new categories can be added afterwards.

**Column matching** – on the import screen choose the columns and *Save matching*; it is applied
automatically to files with the same columns. Delete old ones in Settings → Column matching.

**Reporting rules** – Settings → Reporting rules: week start, FY start month, time zone, reporting
currency, enabled currencies, upload size and row limits, On Hold follow-up rule.

**Exchange rates** – Settings → Currencies: add a rate with a source and tick *Verified*; only then are
combined totals shown.

**New import fields** – add a field to `src/lib/imports/fields.ts` (and a column in `schema.ts` if it must
be reported on); unmapped columns are already kept in `extra` on each record.

**New stage date columns** – set `date_field` on the stage (database) to the import field key holding the
date, so it becomes confirmed history.

## Known limitations of this first version

- Funnel percentages can exceed 100 % between two stages when early stages are hidden by a baseline
  (their dates are unknown) – this is honest, not an error; it disappears as observed history builds up.
- A later import with an *older* as-of date than the latest snapshot is stored but does not create
  observed changes.
- Confirmed dates are kept as first imported; a corrected date in a later file does not replace them.
- No narrative fields yet (reasons for missing targets, consultant feedback, recommendations), no frozen
  report versions, no campaign spend / cost-per-lead, no consultant budget estimate.
- Users change passwords via an administrator reset (no self-service password page or e-mail flows).
- Reporting loads data into memory per request – fine for thousands of records; move to SQL views if
  volumes grow into hundreds of thousands.
- Rate limiting is only enabled in production (Better Auth in-memory limiter – per instance on Vercel).
