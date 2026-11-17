# Meptor MIS – lead source integrations

No access tokens or secrets are stored in code or in git. Secrets live in Frappe **Password** fields (stored encrypted in the site database) or in `stack/.env`, which is local only.

Current status is shown in **MIS Settings → Google Ads Status / Meta Status**.

## Google Ads – lead form webhook

**What Google offers.** Lead form assets can push each lead to a webhook in real time. Google POSTs JSON to an HTTPS URL that you set; the payload includes:

- `lead_id`, `form_id`, `campaign_id`, `adgroup_id`, `creative_id` and `gcl_id`;
- `user_column_data` (the form answers);
- `is_test`;
- `google_key`, the shared secret you type into Google Ads.

No Google API credentials are needed for this path. The **Google Ads API** (developer token, OAuth client, customer ID) is only needed to *pull* campaign spend or reports. It is **not** connected, so campaign spend is entered on the **Meptor Campaign** record.

**Built here:** `POST /api/method/meptor_mis.api.google_ads.lead_webhook`

- Rejects calls whose `google_key` does not match *MIS Settings → Webhook Key* (constant-time compare) and logs them as *Rejected*.
- Prevents duplicates by `lead_id` (*External Lead ID* is a unique field), logged as *Duplicate*.
- Logs Google's test leads (`is_test`) as *Test* and does not create a lead.
- Maps the full name, email, phone, city, company and job title. Every other answer, and the GCLID, goes into *Remarks*.
- Routes by **form ID** (*MIS Settings → Lead Form Routing*) to the lead category, campaign and default owner.
- Rate-limited to 120 calls per minute. Every call is written to **Meptor Integration Log** with `google_key` removed.

**Tested:** with simulated payloads by the automated test `test_google_webhook` (success, duplicate, wrong key and test lead). It has **not** been tested against Google itself: Google only calls public HTTPS URLs, and this demo runs on localhost.

**To go live:**
1. Host the site on HTTPS.
2. Generate a long random key and enter it in MIS Settings → Webhook Key. Tick *Enable Google Ads webhook*.
3. Go to Google Ads → Assets → Lead forms → open the form → *Lead delivery option* → Webhook. Paste the *Webhook URL* shown in MIS Settings and the key, then click **Send test data**. A *Test* row should appear in the Integration Log.
4. Add a Lead Form Routing row: Google Ads, the form ID, the category, the campaign and the default owner.

## Meta (Facebook / Instagram) – Frappe CRM lead syncing (beta)

**Verified in CRM 1.92.0 (commit `638bf3d`):**

- The **Lead Sync Source** doctype (type Facebook) holds an access token (Password field), the Facebook Page, the lead form and a sync frequency (every 5, 10 or 15 minutes, hourly, daily or monthly).
- Leads are pulled from Graph API v23.0 at `/{form_id}/leads`.
- Each form question can be mapped to any CRM Lead field, including the Meptor fields.
- Duplicates are skipped by `facebook_lead_id` and by matching field values.
- Failures and duplicates are recorded in **Failed Lead Sync Log**.
- Instagram lead ads use the same Page lead forms.

**The meptor_mis app adds:**
- the Facebook source is normalised to **Meta Ads**;
- `facebook_lead_id` is copied to *External Lead ID*;
- form-based routing sets the category, campaign and owner (Lead Form Routing, platform Meta Ads).

**Status: pending setup.** No Meta credentials were supplied, so live syncing was not tested. CRM's own unit tests for the sync exist upstream. Treat the feature as **beta**: watch the Failed Lead Sync Log for the first weeks.

**To go live:**
1. Meta Business → System User with the `leads_retrieval`, `pages_show_list`, `pages_read_engagement` and `pages_manage_metadata` permissions. Generate a long-lived token.
2. CRM → Settings → Lead Syncing → add the source, paste the token, choose the Page and form, and map the questions.
3. Add Lead Form Routing rows for the form IDs.

## Safe manual fallback – CSV import

Use **Data Import** (desk → Meptor MIS → Settings → Data Import), doctype **CRM Lead**, *Insert New Records*. Best practice: click **Download Template** and fill that file, so the headings are exactly right.

The column headings must match the **field labels** below. (An earlier version of this page listed four wrong headings. With wrong headings Frappe still reports "success" but ignores those columns, so every row silently became a *Candidate* with no phone number. Always check the preview's list of unmapped columns before importing.)

```
First Name,Last Name,Mobile No.,Email,Enquiry Type,Source,Campaign,Campaign ID,Ad Group / Ad Set,Ad Name,Lead Form ID,External Lead ID,Enquiry Date,UTM Source,UTM Medium,UTM Campaign,UTM Content,Candidate Location,Experience (years),Skills,Organization,Company Location,Number of Positions,HR Service Required,Lead Owner,Notes
```

| In the old text | Correct heading |
|---|---|
| Mobile No | **Mobile No.** (with the full stop) |
| Lead Category | **Enquiry Type** |
| No. of Positions Required | **Number of Positions** |
| Remarks | **Notes** |

- *Enquiry Type* must be `Candidate`, `Employer` or `HR Service`.
- *Source* must be `Google Ads` or `Meta Ads` for ad leads.
- *External Lead ID* is unique: re-importing the same Google or Meta export fails on those rows ("already exists") instead of creating duplicates.
- Each imported lead starts at **New Enquiry** with a stage-history row dated at import time. Set *Enquiry Date* to the original enquiry date so weekly counts land in the right week.
- Imported leads are **Live** records (not DEMO). Test with a small file first.

Google Ads lead downloads (CSV from the form) and Meta lead downloads (CSV from Ads Manager or the Page) can be mapped to these columns.

**Tested 17 Nov 2026** on a separate throw-away site with 3 synthetic rows (one per enquiry type): all 3 were created with the right category, source, platform, enquiry date, phone number and one stage-history row; re-importing the same file created 0 rows and reported 3 duplicates. This was a test with made-up data, not a test with real Google or Meta exports.
