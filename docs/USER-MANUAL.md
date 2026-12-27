# Meptor MIS: beginner's user manual

Welcome! This guide explains the app in plain language and walks through the main screens. You do not
need to know anything about databases or spreadsheets to get started.

## 1. What this app does

Think of Meptor MIS as a set of organized notebooks that turn business activity into useful reports.
It has two separate work areas:

1. **Recruitment MIS** tracks candidate leads, employer leads and other HR-service enquiries. You can
   enter a record by hand or upload an Excel/CSV export from the CRM.
2. **Business Development (BD)** tracks companies, their enquiries, quotations, work orders, invoices
   and payments. These records are entered in the app and are separate from recruitment records.

The app does not automatically connect to or replace the CRM. Recruitment data appears after it is
entered or imported. Reports are only as accurate as the dates, stages and other information supplied.
The production site is [meptor-mis.vercel.app](https://meptor-mis.vercel.app).

## 2. First things to know

- **Sign-in name:** your email address. An administrator gives you an account; there is no public
  sign-up.
- **Your role controls what you can see and change.** If a menu item is missing, ask an administrator
  whether your role should have access.
- **Use the left-hand menu** to move between pages. On a small screen, open the menu button first.
- **New here?** Press **Show me around** in your account menu (top right). It points at the main
  buttons one by one. You can skip it, and open it again any time.
- **The date filter matters.** A page may be empty simply because the selected dates do not include
  your records.
- **Do not practice with sample records in the live production system** unless your administrator
  wants those records saved there. Use a training/demo environment when one is available.
- **Passwords:** administrators create or reset passwords. Use a unique password of at least 12
  characters and never share it in a message.

## 3. The menu, in simple words

The menu has seven lines: Dashboard, Candidates, Employers, Follow-ups, Business Development, Income
and targets, and **More**. The arrow next to Employers opens Vacancies, and the arrow next to Business
Development opens its pages. Select **More** for everything else, under three headings: **Services
and ads**, **Reports and Excel** and **Admin**.

A red number means something needs you now: follow-ups and unpaid invoices that are due, or overdue invoices to collect.
**Follow-ups** also lists the unpaid Business Development invoices under **Money to collect**, for people who may see money.

On a phone the daily pages are the buttons along the bottom. The menu button at the top left opens
the full menu.

Where there is room under the menu you see the time and a button for the next job. You can drag the sun: sideways changes the
light, down brings rain. It is only for fun, and it goes back after three seconds.

| Menu section         | Page                | What it is for                                                             |
| -------------------- | ------------------- | -------------------------------------------------------------------------- |
| Daily                | Dashboard           | The money goal, what to do next, and the figures behind them.              |
| Dashboard, Week tab  | Weekly MIS          | The weekly report for recruitment and Business Development.                |
| Dashboard, Month tab | Monthly MIS         | The monthly, quarter-to-date and financial-year-to-date report.            |
| Daily                | Candidates          | Find candidates, move their stage, plan follow-ups and share CVs.          |
| Daily                | Employers           | See who is hiring, whom to call, open roles and the next follow-up.        |
| Services and ads     | Other HR services   | Enquiries for payroll, HR consultancy, compliance and other services.      |
| Business Development | BD dashboard        | Board of open deals, with counts, charts and money by currency below it.   |
| Business Development | Companies           | Company directory and company records.                                     |
| Business Development | Enquiries           | Company enquiries, filters and follow-up queues.                           |
| Business Development | Quotations          | Draft, sent, accepted, rejected and expired quotations.                    |
| Business Development | Work orders         | Work created from accepted quotations.                                     |
| Business Development | Invoices            | Invoice totals, allocated payments and balances.                           |
| Business Development | Payments            | Receipts, invoice allocations and payment reversals.                       |
| Daily                | Income and targets  | Recruitment income records, collections, currencies and targets.           |
| Reports and Excel    | Excel imports       | Upload and carefully review CRM spreadsheets before saving.                |
| Reports and Excel    | Import history      | A list of previous uploads and their results.                              |
| Reports and Excel    | Reports and exports | Download reports and the Excel import template.                            |
| Admin                | User management     | Add users, change roles, reset passwords or deactivate users.              |
| Admin                | Settings            | Manage recruitment stages, sources, currencies and reporting rules.        |
| Admin                | Audit logs          | Review recorded changes and exports.                                       |
| Account menu         | Account security    | Set up authenticator-based two-factor sign-in and recovery codes.          |

Some pages and buttons are only available to certain roles. This is normal.

On signed-in pages, the round button at the bottom-right opens the **Meptor AI Assistant**. You can
ask questions such as "How do I import Excel?", "Show this month's collected income" or "Find
candidate Asha Sample". It may show links or record cards. Check important numbers in the actual
report, and never enter passwords, recovery codes or service secrets in the assistant.

The AI assistant is off until an organisation owner or administrator turns it on in
**Settings → AI assistant**. When it is on, staff questions and the small part of the MIS data
needed to answer them are sent to OpenRouter free AI models; when it is off, nothing is sent and
the assistant answers from the built-in help guide and keyword search only.

## 4. Learn with the small sample spreadsheet

The practice file is [Meptor-MIS-simple-candidates.xlsx](./samples/Meptor-MIS-simple-candidates.xlsx).
It has **one worksheet and only three made-up candidate rows**. The names, phone numbers and
`example.com` email addresses are synthetic; do not treat them as real people.

The worksheet uses these columns:

| Column           | Meaning                                                              | Required?   |
| ---------------- | -------------------------------------------------------------------- | ----------- |
| `external_id`    | A unique reference from the source system. The sample uses fake IDs. | Recommended |
| `enquiry_date`   | The date the candidate first enquired.                               | Yes         |
| `candidate_name` | The candidate's name.                                                | Yes         |
| `phone`          | A contact phone number.                                              | No          |
| `email`          | A contact email.                                                     | No          |
| `source`         | Where the lead came from, such as Google Ads or Referral.            | Yes         |
| `current_stage`  | The candidate's current progress in the pipeline.                    | Yes         |
| `job_role`       | The type of job the candidate is looking for.                        | No          |
| `location`       | The candidate's location.                                            | No          |
| `assigned_to`    | The person/CRM owner shown in team reports.                          | No          |
| `notes`          | A short note.                                                        | No          |

### Try your first import

Ask your administrator which training environment to use. Then:

1. Open **Data -> Excel imports**.
2. Choose the sample `.xlsx` file.
3. Look at the result: three new candidates. Nothing is saved yet.
4. Press **Add 3 candidates**.
5. Open **Candidates**. You should find the three sample records in the list.

If you upload the same sample again, the app recognises the three people and adds nobody twice.

**Important:** importing saves records to the selected database. The sample file is for practice; do
not save it in production unless your administrator wants training records there. The app's separate
DEMO data generator creates a much larger dataset; you do not need it for this three-row exercise.

## 5. Excel imports, step by step

### What "Data as of" means

It means the date that the exported file describes, not necessarily the date you happen to upload it.
Use a consistent export schedule (for example, once every Monday) so the app can compare snapshots.
Never choose a date in the future.

### The import steps

1. **Choose** your Excel (`.xlsx`) or CSV file. Old `.xls` files must first be saved as `.xlsx`.
2. **Look.** The app finds the lists in the file and puts each one in the right place. Check the numbers and the first few names.
   If it is unsure it asks one simple question. Nothing is saved at this step.
3. Press **Add**. Done.

People with the same phone or email and the same position are already in the MIS, so they are skipped. The same phone or email
with another name or position is skipped too: open **Seen before, but different** and press **Add** for each one you want. Rows that need fixing can be downloaded, corrected and uploaded again.

An administrator can undo a candidate, employer or HR service import for 30 days. Records somebody has worked on since are kept.
Business Development, income and target imports cannot be undone.

### What the important import columns do

- **Record ID / `external_id`:** use the stable ID from the source CRM. It is strongly recommended
  for leads and required for income. It lets later exports update the same record.
- **Enquiry date:** when a lead first came in. It cannot be a future date.
- **Source:** for example Google Ads, Meta Ads, Website, Referral or Walk-in. Unknown names are saved as
  "Other" until somebody teaches the app what they mean.
- **Current stage:** the lead's current point in its pipeline.
- **Stage date:** optional. If the CRM can supply the date a stage was reached, include it. This makes
  historical stage reporting more accurate.
- **Assigned to:** a text value from the CRM. Recruitment team reports group by this text; it is not
  automatically connected to a MIS login account.
- **Payment date and amount paid:** actual receipts. Collected income is counted by payment date, not
  by the date the income was expected.

### Errors, warnings and duplicates

- A row that **needs fixing** is left out, for example when the name is missing or an amount is negative.
- An unusual phone number, email, stage or date does not stop a person from being added; the app says what it filled in.
- If the same record ID is already in MIS, the app may update it. Fields missing from the new file do
  not erase existing values.
- The same row twice in one file is added once. The result shows the repeated row as skipped.
- Formulas are not calculated during import. Use ordinary values in the spreadsheet.
- Default limits are 10 MB per file and 20,000 rows. An administrator can change the limits.

### Import history

Open **Data -> Import history** to see earlier uploads, who uploaded them, the data-as-of date and
the results. Open a batch for row-level outcomes. Depending on the result, you can download the
original file or rows that need fixing, and resume an interrupted import.

## 6. Recruitment pages

### Candidates

The page lists every candidate with phone number, applied position, current stage, assigned person and
**next step**: the one thing to do now. Select it to do it.

- **Find someone:** type a name, part of a phone number, a position or a place. Use **Follow-up due**,
  **Active**, **Joined** and **Closed**, or **Filter** for stage, assigned person and order.
- **Move the stage:** choose the new stage in the list, check the date and save.
- **Follow up:** when a follow-up is due it is the next step. To plan or move one, use the **...** menu.
- **See everything:** select the name. **Overview** has the details, **Jobs** the CVs shared and
  the vacancies that suit them, and **History** every stage change.
- **Change details:** open the candidate and select **Edit**. An administrator can archive from the
  **...** menu there.

**Add candidate** needs only a name, source and stage. The rest is under **More details** and
**Important dates**. A CV can fill in the form: choose it there, or drop
it anywhere on the Candidates page. The CV file itself is not kept. If a possible match is
found by phone or email, check it before confirming a separate record.

**More -> Statistics** has the enquiry totals, source comparison, charts and stage table for a period.
**More** also has the Excel import and export.

### Employers

The page lists every employer with its contact person, what it is hiring for, current stage, assigned
person and **next step**.

- **Find an employer:** type a company, contact, part of a phone number, a role or a place. Use
  **Follow-up due**, **Hiring now**, **Active**, **Placed** and **Closed**, or **Filter**.
- **Move the stage:** select the stage in the list, choose the new one and save.
- **Follow up:** select **Plan follow-up** in the **...** menu, or the next step when one is due. Write down what you talked
  about; it is kept in the employer's history with the date and your name.
- **Add a role:** select **Add vacancy** in the list, or open the employer and use **Vacancies**.
- **Share a CV:** open the employer, choose **Vacancies** and select the job. Its hiring board opens (see below).
- **See everything:** select the name. **Overview** has the details, **Vacancies** the roles and shared
  CVs, and **History** conversations, stage changes, vacancies and shared CVs.
- **Change details:** open the employer and select **Edit**. An administrator can archive from the
  **...** menu there.

**Add employer** needs only a company name and a lead source. **Role needed** is saved as an open vacancy.
Stage, follow-up, fees and notes are under **More details**; proposal, agreement and joining dates are
under **Important dates**.

**More -> Statistics** has the totals, charts and stage table for a period. **More** also has the Excel
import and export.

### Other HR services

The page lists every company that asked for payroll, compliance or other HR help. It works like the
candidate and employer pages, and each row has one button with the next step.

- **Do the next step:** select the button in the row, for example **Contact them** or **Send the
  proposal**. Check the follow-up date, write what was said if you want, and save. The stage, its date,
  the note and the follow-up are saved together.
- **It went another way:** select the stage in the list, or **Choose another stage** in the popup.
- **Find an enquiry:** type a company, contact, phone number or service. Use **Follow-up due**, **Active**,
  **Converted** and **Closed**, or filter by stage and person.
- **See everything:** select the company. **History** has the conversations and stage changes. **Edit**
  changes the details. An administrator can archive from the **...** menu there.

**Add enquiry:** paste the WhatsApp message, e-mail or ad form and the fields fill in. Check them, choose the
lead source and save. What you typed yourself is never replaced. You can also type everything by hand.

**More -> Statistics** has the totals, charts and stage table for a period. **More** also has the Excel
import and export.

### Meta Ads and Google Ads

Both pages work the same way. At the top is what you spent and what came back in the chosen period. Below it
is the list of enquiries from those ads, under **Candidates**, **Employers** and **HR Services**.

- **Enter the spend by report:** download the report by month from the ads account (Excel or CSV) and drop it
  on the page. Every month is shown next to what is there now. Nothing is saved until you confirm.
- **Enter it by hand:** select the month, type the amount and press Enter. Use **Another month** for an older
  one. Select a month again to change or delete it.
- **Money back** counts only payments that are linked to an enquiry from those ads.

### Vacancies and CV sharing

**Recruitment -> Vacancies** lists the jobs your employers want to fill. Each line shows the status, how
many positions are filled and the **next step**; select the next step to do it.

- **Add a vacancy:** select **Add vacancy** and paste the employer's message. The employer, job title, positions
  and location are filled in where the message names them; check them and save. Typing them works too.
- **Find a vacancy:** type a job, employer or place, or use **Filter** for one employer. Use **Open**,
  **Needs candidates** (nobody in progress), **Closed** and **All**.
- **Share a CV:** open the vacancy. Its hiring board shows **Good matches**, found by job role, skills and
  location. Select **Share CV** on a card or drag it to **CV shared**. Use **Find a candidate** for anyone else.
  This only records it: nothing is sent automatically.
- **Follow a candidate:** use the button on the card, or drag it: **CV shared -> Interview -> Selected -> Joined**.
  **Joined** comes after **Selected**, so the employer is always on record. The candidate's own stage and their job move
  together, wherever you change one. With several jobs in progress, move the right one under **Jobs**.
  The card's **...** menu has the interview date, a note, **Not selected** and **Candidate withdrew**.
- **Close or reopen:** use the button in the vacancy or the **...** menu in the list. When every position is
  filled, closing is the next step. An administrator can delete a closed vacancy with **Delete vacancy**;
  one that CVs were shared for is kept.

The positions an employer needs are the sum of their vacancies. **Positions required** on the employer only counts until the
first vacancy is added.

The same can be done from a candidate (**Jobs**) or an employer (**Vacancies**). The same
candidate can have a different result with each employer.

### Recruitment stage names

Default candidate stages are **New Enquiry -> Contacted -> Screening -> Registered -> Suitable for
Vacancy -> CV Shared -> Interview -> Selected -> Joined**.

Default employer stages are **New Enquiry -> Contacted -> Requirement Received -> Fee Discussion ->
Payment Model Agreed -> Proposal Sent -> Agreement Signed -> Recruitment Active -> Placement ->
Joining Confirmed**.

Default HR-service stages are **New Enquiry -> Contacted -> Consultation -> Commercial Discussion ->
Proposal Sent -> Agreement Signed -> Follow-up -> Converted**.

Each type can also have side statuses such as **On Hold**, **Rejected**, **Not Interested** and
**Lost**. HR services also use **Not Converted**. An administrator can adjust the configured labels
and order.

### Stage history in plain language

The first time a lead appears in an import, the app knows it had reached its current stage by the
export date, but may not know the exact day it reached that stage. Later imports can show that a stage
changed between two export dates. If the CRM provides a real stage date, include it for the most
accurate reports. Regular, consistently dated exports improve the history over time.

## 7. Dashboard and reports

### Dashboard

The dashboard has three tabs: **Now**, **Week** (Weekly MIS) and **Month** (Monthly MIS). All three start with the same two cards:

- **Money goal**: how much recruitment and HR income came in, out of the goal for the period, and whether that is on
  track. The small mark on the bar shows where the money should be today. Business Development payments are shown beside
  it and do not count towards the goal.
- **Do this next**: the most urgent work first, such as late follow-up calls, today's calls, overdue invoices and unpaid
  money. Click the button to open that list. It always shows what is waiting today, whichever period you look at.

The Now tab opens on **This month**. Use the period picker for another period. Everything else is under **More figures**:
click a line to open it. It includes:

- candidate, employer and HR-service enquiries;
- overall conversion rate;
- candidates joined and employer placements;
- recruitment and HR income collected, and target achievement;
- **All income collected**: recruitment and HR services, Business Development payments and the two together, for people who may see
  Business Development;
- charts and the latest-import freshness indicator.

Recruiters and employees start on **My day** instead: late calls, today's calls, interviews or their own enquiries, and the
most urgent thing to do next. It shows only what their role may see.

Some cards link to the matching lead or income page. If the dashboard says there is no data, first
check the date filter and whether an import has been saved.

### Weekly MIS

The Weekly MIS summarizes recruitment and Business Development activity for one week. Use the week
arrows to move backward or forward and **Export** to download the report. It includes lead stages,
HR-service details, non-conversion reasons, team performance and a BD summary when data exists.

**Conversion rate** in the Weekly MIS is the share of that week's enquiries that also converted in the same
week, so it is always between 0% and 100%. **Converted** counts every lead that converted in the week,
including leads that enquired earlier.

Recruitment enquiries are counted by enquiry date. A stage is counted when the lead first reached it
in the period (or a later stage). Collected income is counted by payment date. Currencies are not
added together. **All income collected** is recruitment, HR services and Business Development payments received (reversals taken
off). The Dashboard, Income, Weekly MIS, Monthly MIS, exports and the assistant all use this one definition. Without Business
Development the total says that it is recruitment and HR services only. Archived records and companies are not counted. Team performance uses the imported **Assigned to** text.

If the page warns that the latest import is old, upload a newer CRM export before relying on the
week's stage-change figures.

### Monthly MIS

The Monthly MIS compares the selected month with the previous month and also shows quarter-to-date
and financial-year-to-date figures. The financial year starts in April by default. Some "current
snapshot" rows (such as open pipeline and outstanding items) use the latest imported data rather than
being added up across the quarter.

### Reports and exports

Open **Data -> Reports and exports** for **business performance analytics** (filter enquiries by
date range, lead source and stage, with Business Development quotations, invoices and payments for
the same dates) and to download:

- Weekly and monthly reports as Excel or CSV;
- candidate, employer and HR-service lead lists;
- recruitment income and payment details;
- recruitment outstanding balances;
- Business Development invoice balances; and
- the import template.

For PDF, open the Weekly or Monthly MIS, export the report, and use your browser's **Print -> Save
as PDF**. Downloaded spreadsheets protect values that could otherwise be interpreted as formulas.

## 8. Income and targets

This area is for **recruitment and HR services income**. It is separate from the Business Development invoice and
payment workflow. Below the income cards, **Business Development payments received** adds those payments to show the combined total, the
same on both tabs.

- Income can be imported from Excel/CSV or added/edited by a user with permission. **Add income record** needs only the
  amount; the date and record ID are filled in. Targets, consultants and charts have their own tab on the page.
- A record has an ID, income date, income type, status, amount and currency; it can also include an
  invoice date, related lead and notes.
- The statuses are **Proposed**, **Expected**, **Invoiced**, **Partly paid**, **Paid** and **Cancelled**.
- Payment dates and amounts describe actual receipts. More than one payment can be recorded for an
  income item through imports.
- Proposed, expected and invoiced values are shown separately. They do **not** count as collected.
- Collected income is counted on the date money was received.
- Targets can be entered for a month, quarter or financial year, for a specific income type and
  currency. Targets can also be imported.
- INR, AED, USD and SGD are enabled by default. The app keeps currencies separate. Combined totals
  are shown only when an administrator has entered and verified an exchange rate.

## 9. Business Development: from company to payment

The BD workflow is separate from the recruitment lead lists. A typical journey is:

**Enquiry -> Quotation -> Work order -> Invoice -> Payment**

Every record shows these five stops and one **Next step** button. What the button opens is already filled in: check it
and save. **Record payment** is at the top of every page.

### The board (BD dashboard)

Every open deal is a card in one of four columns: **To quote**, **Waiting for yes**, **Doing the work** and
**To collect**. Click the button on a card, or drag the card to the next column. **Figures** below the board has the
counts, charts and balances by currency, and the link to the BD lead sources and service types. These lists are
distinct from the recruitment settings.

### Companies

A company is added by itself when you save an enquiry with its name. You can also use **New company**; only the name is
needed. If the app shows a possible duplicate, open the existing company and check before confirming a new one.

Open a company to see everything about it on one page: its enquiries, the money it owes and paid, its last quotations, work,
invoices and payments, and the last calls. You can also change its details there.

### Enquiries and calls

Click **New enquiry**. Paste a WhatsApp message or an email and the form fills itself, or type the company and what they
need. The full message is kept in the notes. This works without AI; when AI is set up it also helps with the company,
the contact and a short summary.

**Call today**, **Overdue calls** and **Next 7 days** show whom to call. Use **Log call** to save what happened and when
to call again. A **Callback Requested** outcome needs a next action. Three **No Response** attempts close the enquiry as
**Closed - No Response**. An administrator can reopen a closed enquiry with a reason.

Common enquiry statuses are **New**, **Follow-up Required**, **Interested**, **Quoted**,
**Work Confirmed**, **Not Interested** and **Closed - No Response**.

### Quotations

Click **Make quotation** and type the price. Items, discount, tax, validity and terms can be added. After you sent it to
the client, click **Mark as sent**; the app does not email it. Then **Client said yes**, or **Client said no** on the
quotation's page (rejected or expired, with a reason).

A yes creates one work order automatically. It does not create an invoice or payment.

### Work orders

Click **Start work** and later **Work is done**. If you may handle invoices, the invoice opens next. On the work order's
page you can also put it on hold or cancel it (**Change status**), add a note, and set who does it and when.
**Completed** and **Cancelled** are final.

### Invoices

The invoice opens with the amount that is still to be invoiced, the next free number, today's date and the usual payment
term. Change the amount to invoice only a part. The work cannot be **Not Started** or **Cancelled**; an invoice made
from the board starts the work too. An invoice can be corrected until money is received for it. Statuses include
**Unpaid**, **Outstanding**, **Overdue**, **Partially paid** and **Paid**.

### Payments

Click **Record payment**. Paste the bank SMS or UPI message, or choose who paid. The money goes to the invoice you opened
it from and then to the oldest ones; click **Change** to split it yourself. Money left over is kept as an advance and can
be put on an invoice later with **Put on invoice**. Pasted payment messages are read on your own device and never sent
to AI.

Payments are financial records. If one is wrong, use **Correct** on the Payments page and give a reason. The payment
stays visible as reversed; it is not silently erased.

## 10. Administration and account security

### Roles

| Role          | Plain-language access                                                                |
| ------------- | ------------------------------------------------------------------------------------ |
| Administrator | Full access, including users, settings and audit logs.                               |
| MIS Manager   | Recruitment imports/reports/targets and most BD management/finance tasks.            |
| Employee      | Assigned BD enquiries and related permitted work; no recruitment reports by default. |
| Recruiter     | Candidates, employers, vacancies and their calls; no reports, imports or money.      |
| Viewer        | Read-only dashboards, reports and BD pages.                                          |

Access to specific data can still depend on assignment. Ask an administrator if you need a feature
that your current role does not show.

### User management

An administrator can add a user with a name, email and role, generate or enter a temporary password,
change roles, reset passwords or deactivate accounts. There is no public registration. Resetting a
password signs the user out of existing sessions. Share a temporary password securely, not in a
public channel.

The login page has a **Forgot password?** link. If no email arrives or email recovery is unavailable,
ask an administrator to reset the account in **Admin -> User management**. The user's
username is their email address.

### Account security

Open **Account security** from your account menu to set up an authenticator app. Save the recovery
codes somewhere safe. Each recovery code is one-time-use. Never send an authenticator code or
recovery code to another person.

### Settings

Administrators can manage:

- **Stages:** stage labels, order, active state and report labels;
- **Sources:** source names and aliases used by CRM exports;
- **Lists:** HR-service types, non-conversion reasons and payment models;
- **Currencies:** enabled currencies and exchange rates (only verified rates support conversion);
- **Reporting rules:** week start, financial-year start, time zone, currency and import limits; and
- **Column matching:** saved rules that help recognize the same spreadsheet headers next time.

Make settings changes carefully. Stage order and reporting labels affect how reports are read.
Recruitment settings do not automatically change the separate BD service/source lists.

### Audit logs

Audit logs show recorded actions, who performed them and when. Administrators can use them to review
important changes. The page shows the latest 2,000 entries.

## 11. Good habits

1. Keep a backup of the original CRM export.
2. Include a stable record ID in every recurring lead export.
3. Use the same date format and export schedule each time.
4. Do not mix candidates, employers, income and targets in one upload; select the matching data type.
5. Review every error, duplicate and update before saving.
6. Keep actual payments separate from expected income.
7. Never add amounts in different currencies as if they were the same currency.
8. Do not put passwords, authenticator codes or private credentials in spreadsheet notes.
9. Use the minimum personal data needed for the business task.
10. Ask an administrator before changing stages, currencies or reporting rules.

## 12. Common problems

| What you see                                 | What to try                                                                           |
| -------------------------------------------- | ------------------------------------------------------------------------------------- |
| A page says there is no data                 | Check the date range. Confirm the file was saved, not merely checked.                 |
| A stage or source is flagged as unknown      | Ask an authorized user to map it to the correct MIS value.                            |
| Rows appear as updates                       | Check the record IDs and compare old/new values before saving.                        |
| A possible duplicate appears                 | Open the existing lead/company and decide whether it is truly a different record.     |
| Dates look wrong                             | Re-upload and select the correct date format. Do not rely on the app to guess.        |
| A target does not show                       | Check its period, income type, currency and the selected date range.                  |
| A payment is not reducing an invoice balance | Check that it is allocated to that invoice in the same currency.                      |
| A menu item is missing                       | Your role may not have permission. Ask an administrator.                              |
| A password-reset email does not arrive       | Check the correct inbox and spam folder; otherwise ask an administrator to reset it.  |
| You are unsure whether a change is safe      | Do not confirm it yet. Ask an administrator to review the import or financial action. |

## 13. Small glossary

- **Lead / enquiry:** a possible candidate, employer or service opportunity.
- **Stage:** the current step in a lead's journey.
- **Source:** where the lead came from, such as Google Ads or Referral.
- **Record ID:** a stable ID from the source CRM that lets repeated exports refer to the same lead.
- **Import batch:** one uploaded file and its review/save history.
- **Snapshot:** a picture of the CRM data as of one export date.
- **Target:** the amount the team plans to collect in a period and currency.
- **Collected:** money actually received, based on the recorded payment date (and, for BD, invoice allocation).
- **Unapplied payment:** a company receipt not yet allocated to an invoice.
- **Reversal:** an auditable correction to a financial record, rather than deleting history.

## 14. Which environment should I use?

An **environment** is a separate copy of the app and its data. A record created in one environment
does not automatically appear in another.

| Environment       | Address                                                | What it is for                                                                                                             |
| ----------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Production        | [meptor-mis.vercel.app](https://meptor-mis.vercel.app) | The live system. Treat every saved import and financial record as real. Do not use it to practice.                         |
| Local development | `http://localhost:3000`                                | A developer's separate, usually empty copy.                                                                                |
| Local demo        | `http://localhost:3001`                                | A separate copy filled with a much larger set of synthetic examples. It is not needed for the three-row workbook exercise. |

The local addresses work only when a developer has started those local environments. Ask your
administrator which training environment is available before importing the practice file.

## 15. More help

- [Small candidate practice workbook](./samples/Meptor-MIS-simple-candidates.xlsx)
- [Excel import reference](./EXCEL-IMPORT.md)
- [Business Development walkthrough](./DEMO_WALKTHROUGH.md)
- [Local development guide](./LOCAL-DEVELOPMENT.md)
- [Architecture and technical overview](./ARCHITECTURE.md)
- [Deployment guide for administrators](./DEPLOYMENT.md)

For everyday use, start with the small practice workbook and the relevant page in this guide. For
production access, data corrections or role changes, contact the Meptor MIS administrator.
