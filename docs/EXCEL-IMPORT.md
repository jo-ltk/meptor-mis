# Excel import

> "Upload your Excel file. We will check the data before saving it."

## For users – step by step

1. **Choose.** Data Management → Excel Imports, then choose or drop the file (`.xlsx` or `.csv`).
2. **Look.** Every worksheet is recognised and put in its section (Candidates, Employers, HR services, Business Development,
   Income, Targets). You see how many are new, how many are already in the MIS and which rows need fixing. Nothing is saved yet.
   You are asked something only when the file does not tell: what the list is, or which column holds the name.
3. **Done.** Press **Add**. An administrator can undo a candidate, employer or HR service import for 30 days.

Everything else on the "Look" step is optional: open a group to leave someone out, add someone who was skipped, switch updates
off, teach an unknown stage or source name, or move a column (**Something in the wrong place?**).

## How a worksheet is understood

1. A saved matching ("Remember for next time") whose columns are all in the sheet.
2. Known headings (`src/lib/imports/fields.ts`, `detect.ts`). Titles above the headings, lists without headings, repeated
   headings and columns without a heading are handled in `parse.ts`.
3. The AI (`column-match.ts`, `/api/imports/match-columns`), only for what is still open. It receives the sheet name, headings,
   the kind of value per column and short repeated category words; never names, numbers or free text. Its answer is checked
   against the field list. Imports use the paid model `DEFAULT_IMPORT_MODEL` with a price cap; `OPENROUTER_IMPORT_MODEL` changes it.
4. One question to the user. Without an AI key, or when the AI is down, this is the only difference.

Business Development rows become a company (reused when the name is known) and an enquiry, never recruitment leads. They need the
`bd:manage` permission and the module switched on.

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
| Missing name / company (or a required money field) | error, row left out |
| No enquiry date, or an unreadable one | today is used for a new record |
| Unknown or missing stage / source | New Enquiry / Other for a new record; can be taught |
| Enquiry date in the future | error |
| Dates such as 03/04/2026 | order taken from the unambiguous dates of the sheet; day/month otherwise, and the screen says so |
| Invalid email or phone | left empty, the person is kept (the typed email stays in the extra details) |
| Words or other text in a number column ("five") | error, to fix; "-", "n/a" or "none" means empty |
| Income: bad amount, an amount above 100 crore, currency not enabled, incomplete or future payment, invalid consultant e-mail | error |
| Paid status without payment, amount paid > amount | warning |

File-level: `.xlsx` / `.csv` only (`.xls`, `.xlsm` refused), size limit (default 10 MB), row limit (default
20,000), header row detected automatically, hidden worksheets ignored, **formulas never evaluated** (only the
value saved in the file is read).

## Duplicates and safe updates

| Situation | Handling |
|---|---|
| Same file uploaded again | everyone in it is recognised and skipped |
| Same record ID twice in the file | second row = *Duplicate in file* (not imported) |
| Record ID already in the MIS | *Will change* (shows each changed field) or *Unchanged* |
| Same phone or email **and** same position (HR services: same service; companies: same name) | already here: skipped, can be added by hand |
| Same phone or email, other position or, without a position, other name | *Seen before, but different*: skipped, can be added by hand |
| Same company and same request in Business Development | already here: skipped |
| Empty or unusable cell for an existing record | never overwrites existing data |
| Record removed by "Undo import" and uploaded again | comes back; a record staff archived stays archived |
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
