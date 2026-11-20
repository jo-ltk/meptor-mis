# Business Development demo walkthrough

The Business Development demo should use only fabricated company names, `example.com` email
addresses, and synthetic payment references. The local demo database is separate from development;
the public demo requires its own PostgreSQL database and host/deployment.

## Walkthrough

1. Sign in as a manager and create a company. The duplicate-contact hint should flag a similar
   normalized phone or email while allowing a manager to review the possible match.
2. Create an enquiry, assign it to an employee, and record follow-ups. Callback requests require a
   next action; the third no-response attempt closes the enquiry. Admin can reopen it with an audited
   reason.
3. Create and send a quotation. Rejection records history. Acceptance creates one work order in the
   same transaction; it does not create an invoice or payment.
4. Move work through its statuses, issue an invoice, record partial and full receipts, and allocate
   each receipt to invoices. Unapplied receipt amounts stay unallocated. Exercise a reversal and
   confirm it is represented by new records.
5. Inspect weekly/monthly MIS and exports. Currency totals remain separate; period-end outstanding
   excludes allocations and corrections first recorded after the report cutoff.
6. Sign in as Employee: only assigned enquiries and related authorized records are visible/writable.
   Sign in as Viewer: read access only, including server actions and API requests.

All demo users and values are synthetic. `pnpm demo:seed` is restricted to the isolated demo profile.
