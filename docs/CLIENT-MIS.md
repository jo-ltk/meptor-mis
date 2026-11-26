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

Dashboard · Candidate Leads · Employer Leads · HR Services · Income Generation · Weekly MIS · Monthly MIS ·
Excel Imports / Exports (+ import history, reports, Administration).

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
