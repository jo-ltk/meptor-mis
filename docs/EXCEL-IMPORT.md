# Excel import

> "Upload your Excel file. We will check the data before saving it."

## For users – step by step

1. **Data Management → Excel Imports.** (MIS Managers and Administrators.)
2. Choose what the file contains: *Candidate Leads, Employer Leads, Other HR Services, Income & Payments* or
   *Targets*.
3. Enter the **date of the export** (usually today). It is used to work out which stage changes happened
   between two uploads.
4. Choose or drop the file (`.xlsx` or `.csv`). It is uploaded privately.
5. **Match columns.** Columns we recognise are pre-selected; a saved matching is applied automatically when
   the file has the same columns. Pick the worksheet if the workbook has several, and the date format
   (dd/mm vs mm/dd is never guessed). Columns you do not match are kept as extra information.
6. **Check the data.** Every row is checked. Nothing is saved yet.
7. **Review**: counts of *New, Updates, Unchanged, Needs decision, Duplicates, Errors*; plain-language
   problems; a preview per group showing old → new values for updates.
   - Unknown stage or source names: choose what they mean, then **Save and check again** (remembered for
     next time).
   - Possible duplicates (no record ID but same phone/email): tick **Import as new** only if they really are
     different people/companies; otherwise they are skipped.
   - Untick **Apply updates** to import only new records.
   - **Download rows with errors** gives an Excel file with the reason next to each row – fix and re-upload.
8. **Save to MIS…** → confirmation dialog → everything is saved in one transaction (all or nothing).
9. Dashboards and reports include the data immediately. **Import History** lists every upload.

## Template

**Reports and Exports → Import template** (or the link on the import page) downloads
`Meptor-MIS-import-template.xlsx`: one worksheet per data type, drop-down lists for stages, sources,
currencies and statuses, and an *Instructions* sheet explaining every column. Only these are required:

| Data | Required columns |
|---|---|
| Candidate | enquiry_date, candidate_name, source, current_stage |
| Employer | enquiry_date, employer_name, source, current_stage |
| HR service | enquiry_date, employer_name, source, current_stage |
| Income | external_id, income_date, income_type, status, amount, currency (or a default currency for the file) |
| Targets | period_start, income_type, target_amount, currency (or default) |

`external_id` (the CRM record ID) is optional for leads but **strongly recommended** – without it next
week's file cannot update the same record automatically.

Optional extra fields that can be mapped (not in the template): `stage_date` (date the current stage was
reached → confirmed history), `next_follow_up_date`, `last_contacted_date`, `non_conversion_reason`.

## Validation

| Check | Result |
|---|---|
| Missing required value | error |
| Invalid date / impossible date | error for required dates, warning (left empty) for optional dates |
| Enquiry date in the future | error |
| Unknown stage (incl. a stage of another lead type) | error until mapped |
| Unknown source | error until mapped (never silently "Other") |
| Unknown service type / reason / payment model | warning, saved as written |
| Invalid email / short phone | warning |
| Not a number, negative amount | error (warning for optional whole numbers) |
| Currency not enabled | error |
| Payment amount without date (or vice versa), payment in the future | error |
| Paid status without payment, amount paid > amount | warning |
| Lost stage without a reason, stage date before enquiry date | warning |
| Missing record ID / missing phone and email | warning |

File-level: `.xlsx` / `.csv` only (`.xls`, `.xlsm` refused), size limit (default 10 MB), row limit (default
20,000), header row detected automatically, hidden worksheets ignored, **formulas never evaluated** (only the
value saved in the file is read).

## Duplicates and safe updates

| Situation | Handling |
|---|---|
| Same file uploaded again | SHA-256 match → warning; saving requires an explicit tick |
| Same record ID twice in the file | second row = *Duplicate in file* (not imported) |
| Record ID already in the MIS | *Will update* (shows each changed field) or *Unchanged* |
| No record ID, same phone or email as an existing record or earlier row | *Needs decision* – skipped unless ticked |
| Column not in this file | never overwrites existing data |
| Income record seen again | payments de-duplicated by date + amount + reference; currency changes refused |
| Target for the same period / type / currency | updated (shown as an update) |

Imports are **idempotent**: a batch can be saved only once (status check inside the transaction), and
re-importing the same data produces only *Unchanged* rows. Every record keeps the batch that created and
last updated it; every row keeps its result.

## Historical stage tracking

- **Confirmed history** – when the file has stage dates (`cv_shared_date`, `interview_date`, `selection_date`,
  `joining_date`, `proposal_date`, `agreement_date`, `consultation_date`, `commercial_discussion_date`,
  or `stage_date`), they are stored as confirmed events. The link between a date column and a stage is
  `stage_definitions.date_field`.
- **Observed between imports** – each import is a snapshot. When a lead's stage differs from its previous
  snapshot, an observed event is stored, dated at the later import with the earlier import date kept.
- **Baseline snapshot** – the first time a lead is seen its current stage is a baseline: proof that the stage
  was reached *on or before* that date, but the real date is unknown, so it is **never** counted as reached
  in a period. Leads that first appear after an earlier import of the same type (enquiry date after that
  import) are treated as new: their stage is observed between the enquiry date and the import date.

Accuracy therefore depends on the export rhythm: a weekly export on a fixed day gives week-accurate
figures; a daily export gives near-exact dates; exports with stage dates are exact.

## Storage

Files are stored privately (`STORAGE_DRIVER=local` → `.data/uploads`, or Supabase Storage). The browser
uploads with a short-lived signed URL issued after a permission check; the server then reads the file to
parse it. The original file can be downloaded from the import details page by import managers.
