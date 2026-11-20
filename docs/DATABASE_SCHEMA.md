# Business Development database schema

Business Development lives in the same PostgreSQL database as the MIS for each environment. Its
application tables have the `bd_` prefix and are owned by Drizzle in the current implementation.
Recruitment tables and migration history remain unchanged except for the shared Better Auth role
constraint and shared weekly/monthly report integration.

## Tables

| Table | Purpose |
|---|---|
| `bd_companies` | Company identity, contact details, and notes. |
| `bd_service_types`, `bd_lead_sources` | Configurable service and enquiry source lookups. |
| `bd_enquiries` | Enquiry status, company, service, source, and assigned employee. |
| `bd_follow_ups`, `bd_followup_tasks` | Attempt/outcome history and scheduled next actions. |
| `bd_quotations`, `bd_quotation_history` | Commercial offer and append-only decision history. |
| `bd_work_orders`, `bd_work_history` | Accepted work and append-only status history. |
| `bd_invoices` | Issued invoices tied to work orders. |
| `bd_payments`, `bd_payment_allocations` | Receipts and invoice allocations, including reversal records. |

Amounts are integer minor units and currencies are kept separate. Payments store payment date;
allocations store effective and recorded timestamps. Financial corrections are compensating records,
so an as-of report can reconstruct outstanding balances as known at period end. Unapplied payments
remain visible separately from invoice balances.

## Migration ownership

`drizzle/0002_business_development.sql` through later `bd_` migrations are applied by the single
Drizzle migration stream. If a future isolated Payload evaluation passes, Drizzle continues to own
existing MIS tables and Payload may own only its approved BD collections in its isolated schema.
Each migration system must modify only its own tables; never let both systems modify the same table.
Document both migration procedures before adopting that arrangement. Payload's PostgreSQL/schema
isolation test was blocked; see `PAYLOAD_INTEGRATION_REPORT.md`.

All production migrations must be reviewed and applied to the matching environment before promoting
the application. Never target experiments at development, demo, or production databases.

## PostgreSQL RLS and application role

Migration `0005_bd_enable_rls.sql` enables RLS on all Business Development tables and creates no
client-facing policies. This blocks direct access through Supabase Data API roles. The application
connects through the PostgreSQL URL in `DATABASE_URL`, not the Data API. As documented in
`0001_enable_rls.sql`, the intended application connection is the table owner; PostgreSQL table
owners, superusers, and roles with `BYPASSRLS` bypass RLS unless `FORCE ROW LEVEL SECURITY` is set.
The server therefore enforces end-user authorization in its DAL, services, actions, and routes.
The configured production connection role must be confirmed by the operator before release; a
least-privilege role with explicit grants is preferable to a superuser. No live PostgreSQL server
was available here to inspect `current_user`, `rolbypassrls`, table ownership, or policy behavior.
