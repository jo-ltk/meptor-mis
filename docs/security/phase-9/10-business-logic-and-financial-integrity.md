# Phase 9.10 — Business Logic & Financial Integrity

**Disposable records on `meptor_mis_test`; reversible; no production; no real money.** DB constraints + transaction atomicity verified; app `tests/bd-*`,`tests/billing/*`,`tests/pg/*`,`e2e`, my DB penetration (`04`). 

## Recruitment
- **Duplicate candidate registration:** `leads` unique constraints (`email`/identifiers per org), `onConflict`, `23505→friendlyError`, import duplicate handling + `lead_snapshots`. 
- **Unauthorized candidate edits:** `requirePermission`,`canOrg`,RLS `app_is_staff`, org-scoped; not employee. 
- **Cross-organisation candidate access:** RLS `app_current_org_id`; no. 
- **Incorrect stage transitions:** `stage_definitions`,`lead_stage_events`, stage allowlist + transition rules + `app_*`, `lead-milestones`, DB checks. 
- **Invalid employer references:** FK `23503→"A related record is no longer available"`; `bd_companies` org + `app_assigned_company`. 
- **Unauthorized CV exports:** `reports:export`+org; safe. 
## HR services (`hr_service_leads`)
Unauthorized employer data (RLS org); incorrect service status transitions (allowlist + `BusinessRuleError`); invalid commercial values (`CHECK` non-negative, `23514`,`BusinessRuleError`, zod); cross-tenant (RLS); improper deletion (`records:archive`, archive not delete, `app_is_staff`, no hard-delete policy). 
## Business Development (`bd_*`)
- **Duplicate lead handling:** unique + dedup. **No-response closure:** `no_response`/status rules + `bd-work-history`. 
- **Edit-history integrity:** `bd_*_history`,`bd_work_history`,`bd_company_history`,`bd_quotation_history`,`bd_enquiry_history`, append-only + `app_assigned_*`, no rewrite. 
- **Quotation calculations:** `subtotal`,`amount`,`tax`,`total`, `bd_quotation_items`, `app_*`, `CHECK` amount>=0, `BusinessRuleError`, `bd-money`, totals; `app_invoice_has_allocations`. 
- **Work-order relationships:** `bd_work_orders`→`bd_enquiries`/`bd_quotations`, FK, org, `app_assigned_work`. 
- **Invoice creation:** `bd_invoices`,`invoice_number`, `app_invoice_has_allocations`, totals. 
- **Partial payment / multiple payment allocation / outstanding balance:** `bd_payments`,`bd_payment_allocations`,`GET /api/business-development/invoices/[id]/balance`, `app_invoice_has_allocations`, allocated sum ≤ total, no double allocation, `app_assigned_payment`, `23514`. 
- **Unauthorized financial modifications:** `bd:finance`,`bd:manage`,`canOrg`,RLS, no viewer. 
## Finance
- **Unauthorized income updates:** `income`,`income_entries`,`income_payments`, `canOrg`,RLS,`app_is_staff`. 
- **Duplicate payment allocation:** unique + no over-allocation + `app_invoice_has_allocations`. 
- **Negative or invalid values:** `CHECK` non-negative, `23514`, zod, `BusinessRuleError`, no `NaN`. 
- **Amount mismatch / currency mismatch:** `CURRENCY ^[A-Z]{3}`, invoice match, `app_webhook_apply_payment_captured`, `bd_*_ck`. 
- **Incorrect invoice totals:** computed + `CHECK` + `app_*`. 
- **Cross-organisation invoice access:** RLS. 
- **Audit-history integrity:** `audit_logs`,`audit()`,`append`, `app_platform_set_organisation_status`, `app_webhook_*`,`billing_events`, history tables; **`billing_events` no RLS = P9-DB-001.** 
## Database constraints & transaction atomicity
PK/FK/`UNIQUE`/`CHECK`; `NOT NULL`; `ON CONFLICT`; `FOR UPDATE`; `app_*` `FOR UPDATE`; `withUserContext` single tx + `withScopedTransaction` + savepoints; `statement_timeout`,`idle_in_transaction`; `app_webhook_*` atomic; `app_platform_set_organisation_status` `FOR UPDATE`+audit; no partial. 
## Related confirmed findings
**P9-RBAC-BILLING-001**; **P9-DB-001/003/004**. No SQLi/IDOR/cross-tenant financial. 
