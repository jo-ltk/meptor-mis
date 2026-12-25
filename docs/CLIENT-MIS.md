# Recruitment-client MIS

The focused MIS for the recruitment client is **the same application** with a deployment profile switch. Nothing was
rebuilt: it reuses the shared `leads` table (candidate / employer / HR service), stage history, Google/Meta platform
mapping, income entries, payments, targets, the import engine and Better Auth with the existing roles and RLS.

## Turning it on

Set `MEPTOR_CLIENT_PROFILE=recruitment` in the deployment environment. Unset (or any other value) keeps the full
application. The profile only changes what is offered:

- navigation, "+ New" shortcuts and search (`src/lib/nav.ts`: `RECRUITMENT_NAV`)
- the Dashboard (`src/app/(app)/client-dashboard.tsx`)
- Weekly / Monthly MIS: Business Development blocks are dropped, the client blocks are added
- exports: no BD sheets, `bd-balances` returns 404
- `src/proxy.ts` redirects the hidden modules (BD, companies, enquiries, quotations, work orders, invoices, payments) and
  `/api/business-development` is refused. The AI assistant (floating chat widget, `/api/assistant`) stays available

No data, table, permission or RLS policy is touched, and no source is deleted.

## Navigation

Dashboard · Weekly MIS · Monthly MIS · Candidate Leads · Employer Leads · Other HR Services · Income Generation ·
Meta Ads · Google Ads · Excel Imports · Import history · Reports and exports · Administration (User management,
Settings, Audit logs, Archived records).

BD dashboard, Companies, Enquiries, Follow-ups, Quotations, Work orders, Invoices and Payments are left out of this menu
only. Their code, routes (the proxy still refuses the BD ones in this profile) and records are untouched.

## Income Generation: two sections (`?section=recruitment|hr`)

- **Recruitment Income**: candidate and employer income, income / invoice / payment dates, targets, shortfall reasons and suggestions.
- **HR Service Income**: company income, payment details, consultant budgets, feedback and suggestions.

`incomeSummary(m, range, types)` scopes every figure of a section to its own income types; the Excel export takes `&section=`.

## Meta Ads and Google Ads (`/meta-ads`, `/google-ads`)

One shared page (`ads-module.tsx`): spend and return on top, then the same lists as the Candidate, Employer and HR Services
pages (`leads/lead-desk.tsx` with `platform=…`) under `LinkTabs`. The charts are on `/statistics` (`LeadModule platform=…`).
Spend is typed per month or read from the platform's own report (`src/lib/ads/report.ts`, no connection to the ads account). Separation is structural: `loadEngine({ platform })` hands the
reporting engine only that platform's leads and stage history (no income), so counts, conversion rates, stages,
follow-ups, charts and filters cannot include the other platform or Other. Exports take `&platform=`; imports opened from
a module (`/imports?platform=meta|google`) refuse rows whose source belongs to another platform (`wrong_platform`).
**Other** (Website, Referral, Walk-in, Other…) stays its own category, visible next to Google and Meta in the Candidate /
Employer / HR lead pages and Weekly / Monthly MIS, and is part of neither Ads module.

## Notes / Remarks

The workbook's "Other" column maps to the editable Notes field (`leads.notes`); the import
also accepts "Other" / "Other notes" as a header for it.

## What was added (migration `0016_client_mis`, additive)

| Where | New |
|---|---|
| `hr_service_leads` | `consultation_status`, `commercial_details`, `proposal_agreement_status`, `follow_up_status` (remarks = `leads.notes`) |
| `targets` | `shortfall_reason`, `improvement_suggestion` |
| `income_entries` | `consultant_id` → `user` (HR-service income only) |
| `consultant_budgets` | consultant (user), month, currency, optional hand-entered budget, feedback, suggestions. RLS like `targets` |

Status vocabularies live in `src/lib/domain.ts` (`HR_*_STATUSES`).

## Dates

- **Enquiry date**: `leads.enquiry_date`. **Stage / milestone dates**: confirmed stage events (`lead_stage_events`),
  entered by hand (Milestone dates in the lead forms) or imported. **Payment dates**: `income_payments.payment_date`.
- A blank milestone field never clears a recorded date; a typed date replaces it and the change is audited. Dates before
  the enquiry or in the future are refused. Nothing is guessed.

## Money rules

Collected income is the sum of payment rows by payment date. Candidate, employer and HR-service income are separate types;
currencies are never mixed. Consultant budgets are typed in and never calculated; "income vs budget" appears only where a
budget exists. Manual payments cannot be future-dated or exceed the amount still due.

## Excel

The field registry (`src/lib/imports/fields.ts`) drives the template, column matching, validation and preview. New fields:
HR statuses, income `consultant_email` (must be an existing user), target reason/suggestion. Exports: leads (all
structured fields and milestone dates), income (consultant), targets, Weekly/Monthly with the client sheets.

## Tests

`tests/client-profile.test.ts`, `tests/client-mis.test.ts`, `tests/client-import.integration.test.ts`.
