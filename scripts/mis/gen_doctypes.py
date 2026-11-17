"""Generates the standard DocType JSON + controller stubs for the meptor_mis app.

Run locally:  python -I gen_doctypes.py <path-to>/apps/meptor_mis/meptor_mis/meptor_mis/doctype
Controllers are only written when missing (hand-written logic is never overwritten).
"""
import json
import os
import sys

TS = "2026-11-16 12:00:00.000000"
MODULE = "Meptor MIS"

ALL = ["read", "write", "create", "delete", "report", "export", "print", "email", "share"]
RO = ["read", "report", "export", "print"]


def perm(role, rights):
    d = {"role": role}
    for r in ALL:
        d[r] = 1 if r in rights else 0
    return d


STD_PERMS = [
    perm("System Manager", ALL),
    perm("Sales Manager", ALL),
    perm("Sales User", ["read", "write", "create", "report", "export", "print", "email"]),
    perm("Meptor Management", RO),
]
MASTER_PERMS = [
    perm("System Manager", ALL),
    perm("Sales Manager", ALL),
    perm("Sales User", ["read", "report"]),
    perm("Meptor Management", RO),
]
LOG_PERMS = [  # append-only: created by code only
    perm("System Manager", ["read", "report", "export", "print", "delete"]),
    perm("Sales Manager", RO),
    perm("Sales User", ["read", "report"]),
    perm("Meptor Management", RO),
]
SETTINGS_PERMS = [
    {"role": "System Manager", "read": 1, "write": 1, "create": 1, "print": 1, "email": 1, "share": 1},
    {"role": "Sales Manager", "read": 1, "write": 1, "create": 1, "print": 1},
]

CATEGORY = "Candidate\nEmployer\nHR Service"
PLATFORM = "Google Ads\nMeta Ads\nOther"
STREAM = "Candidate\nEmployer\nHR Services"
DATASET_NOTE = "Synthetic demonstration record. Excluded from Live reports."


def F(fieldname, fieldtype, label=None, options=None, **kw):
    d = {"fieldname": fieldname, "fieldtype": fieldtype}
    if label:
        d["label"] = label
    if options is not None:
        d["options"] = options
    d.update(kw)
    return d


def SB(n, label=None, **kw):
    return F(f"section_{n}", "Section Break", label, **kw)


def CB(n):
    return F(f"column_{n}", "Column Break")


DEMO = F("is_demo", "Check", "DEMO Record", default="0", read_only=1, in_standard_filter=1, description=DATASET_NOTE)

DOCTYPES = {
    # ------------------------------------------------------------------ settings
    "Meptor MIS Settings": dict(
        issingle=1,
        permissions=SETTINGS_PERMS,
        fields=[
            SB("period", "Reporting Period"),
            F("week_start_day", "Select", "Week Starts On", "Monday\nTuesday\nWednesday\nThursday\nFriday\nSaturday\nSunday", default="Monday",
              description="Weekly MIS covers 7 days from this day. Default Monday–Sunday, to be confirmed by Meptor."),
            F("reporting_timezone", "Data", "Reporting Time Zone", default="Asia/Kolkata", read_only=1,
              description="Follows System Settings → Time Zone."),
            F("default_data_set", "Select", "Default Report Data Set", "Live\nDemo\nAll", default="Live",
              description="DEMO records are never mixed into Live figures. 'All' is for testing only."),
            CB("period"),
            F("fiscal_year_start_month", "Select", "Financial Year Starts In", "January\nApril", default="April",
              description="Used for quarter and year-to-date figures (India FY: April–March)."),
            F("auto_generate_weekly", "Check", "Auto-create Weekly MIS Review every week", default="1"),
            F("auto_generate_monthly", "Check", "Auto-create Monthly MIS Review on the 1st", default="1"),
            SB("followup", "Follow-up Monitoring Thresholds"),
            F("uncontacted_after_hours", "Int", "Lead is 'without contact' after (hours)", default="24"),
            F("stale_after_days", "Int", "Record is 'without update' after (days)", default="7"),
            CB("followup"),
            F("interview_feedback_days", "Int", "Interview awaiting feedback after (days)", default="3"),
            F("proposal_pending_days", "Int", "Proposal/agreement pending after (days)", default="7"),
            SB("currency", "Currency"),
            F("base_currency", "Link", "Reporting Currency", "Currency", default="INR",
              description="Different currencies are only combined into one total when every currency has an exchange rate below."),
            F("exchange_rates", "Table", "Exchange Rates", "Meptor Exchange Rate"),
            SB("budget", "Consultant Budget Estimation (to be confirmed by Meptor)"),
            F("consultant_budget_basis", "Select", "Budget Estimation Basis",
              "Not confirmed - manual entry\nPercentage of income generated\nFixed amount per engagement", default="Not confirmed - manual entry",
              description="The Weekly Update Sheet asks for 'Total budget estimation for the assigned consultants from the income generated'. Its calculation is not defined yet; until Meptor confirms, the value is entered manually on each Income Entry."),
            CB("budget"),
            F("consultant_budget_percent", "Percent", "Budget % of income", depends_on="eval:doc.consultant_budget_basis=='Percentage of income generated'"),
            F("consultant_budget_fixed", "Currency", "Fixed budget per engagement", depends_on="eval:doc.consultant_budget_basis=='Fixed amount per engagement'"),
            SB("routing", "Lead Form Routing (Google & Meta lead forms)"),
            F("lead_form_routes", "Table", "Lead Form Routes", "Meptor Lead Form Route",
              description="Maps an ad platform form ID to the lead category, campaign and default owner. Used by the Google Ads webhook and CRM's Facebook/Instagram lead sync."),
            SB("google", "Google Ads Lead Form Webhook"),
            F("google_ads_enabled", "Check", "Enable Google Ads webhook", default="0"),
            F("google_webhook_key", "Password", "Webhook Key",
              description="Secret 'Key' entered in Google Ads → Lead form → Webhook integration. Never commit it."),
            F("google_ads_customer_id", "Data", "Google Ads Customer ID (optional)"),
            CB("google"),
            F("google_webhook_url", "Data", "Webhook URL", read_only=1),
            F("google_ads_status", "Data", "Google Ads Status", read_only=1),
            F("meta_status", "Data", "Meta (Facebook/Instagram) Status", read_only=1),
        ],
    ),
    "Meptor Exchange Rate": dict(
        istable=1, permissions=[],
        fields=[
            F("from_currency", "Link", "From Currency", "Currency", reqd=1, in_list_view=1),
            F("to_currency", "Link", "To Currency", "Currency", reqd=1, in_list_view=1),
            F("rate", "Float", "Rate", reqd=1, in_list_view=1, precision="6"),
            F("effective_from", "Date", "Effective From", reqd=1, in_list_view=1),
        ],
    ),
    "Meptor Lead Form Route": dict(
        istable=1, permissions=[],
        fields=[
            F("platform", "Select", "Platform", "Google Ads\nMeta Ads", reqd=1, in_list_view=1),
            F("form_id", "Data", "Form ID", reqd=1, in_list_view=1),
            F("lead_category", "Select", "Lead Category", CATEGORY, reqd=1, in_list_view=1),
            F("campaign", "Link", "Campaign", "Meptor Campaign", in_list_view=1),
            F("default_owner", "Link", "Default Owner", "User", in_list_view=1),
        ],
    ),
    # ------------------------------------------------------------------ masters
    "Meptor Campaign": dict(
        autoname="field:campaign_name", title_field="campaign_name", permissions=MASTER_PERMS,
        search_fields="platform,campaign_id",
        fields=[
            F("campaign_name", "Data", "Campaign Name", reqd=1, unique=1, in_list_view=1),
            F("platform", "Select", "Platform", PLATFORM, reqd=1, in_list_view=1, in_standard_filter=1),
            F("lead_category", "Select", "Lead Category", "\n" + CATEGORY, in_list_view=1, in_standard_filter=1),
            F("status", "Select", "Status", "Active\nPaused\nEnded", default="Active", in_list_view=1, in_standard_filter=1),
            CB("a"),
            F("campaign_id", "Data", "Platform Campaign ID", search_index=1),
            F("start_date", "Date", "Start Date"),
            F("end_date", "Date", "End Date"),
            SB("budget", "Budget & Spend"),
            F("currency", "Link", "Currency", "Currency", default="INR"),
            F("budget", "Currency", "Budget", "currency"),
            CB("b"),
            F("spend", "Currency", "Spend to date", "currency",
              description="Entered manually or from an ads export until an ads reporting API is connected."),
            SB("notes"),
            F("objective", "Small Text", "Objective / Notes"),
            DEMO,
        ],
    ),
    "Meptor HR Service Category": dict(
        autoname="field:category_name", title_field="category_name", permissions=MASTER_PERMS,
        fields=[
            F("category_name", "Data", "Category", reqd=1, unique=1, in_list_view=1),
            F("enabled", "Check", "Enabled", default="1", in_list_view=1),
            F("description", "Small Text", "Description"),
        ],
    ),
    "Meptor Job Requirement": dict(
        autoname="format:REQ-{YYYY}-{####}", title_field="position", permissions=STD_PERMS,
        search_fields="position,organization,employer_lead", sort_field="received_on",
        fields=[
            F("position", "Data", "Position / Role", reqd=1, in_list_view=1),
            F("employer_lead", "Link", "Employer Lead", "CRM Lead", reqd=1, in_standard_filter=1),
            F("employer_name", "Data", "Employer", fetch_from="employer_lead.organization", read_only=1, in_list_view=1),
            F("organization", "Link", "Organisation", "CRM Organization", in_standard_filter=1),
            F("status", "Select", "Status", "Open\nOn Hold\nFilled\nClosed\nCancelled", default="Open", in_list_view=1, in_standard_filter=1),
            CB("a"),
            F("received_on", "Date", "Requirement Received On", reqd=1, default="Today"),
            F("no_of_positions", "Int", "No. of Positions", reqd=1, default="1", in_list_view=1),
            F("positions_filled", "Int", "Positions Joined", read_only=1,
              description="Count of candidate leads linked to this requirement with status Joined."),
            F("recruiter", "Link", "Assigned Recruiter", "User", in_standard_filter=1),
            SB("job", "Job Requirements"),
            F("work_location", "Data", "Work Location"),
            F("work_country", "Link", "Work Country", "Country"),
            F("experience_required", "Data", "Experience Required"),
            CB("job"),
            F("salary_currency", "Link", "Salary Currency", "Currency", default="INR"),
            F("salary_budget", "Data", "Salary Budget / Range"),
            F("skills_required", "Small Text", "Skills Required"),
            F("job_description", "Text", "Job Description"),
            SB("fee", "Commercials"),
            F("fee_model", "Select", "Fee / Payment Model",
              "\nPercentage of annual CTC\nFixed fee per position\nRetainer\nMilestone-based\nCandidate-paid\nOther"),
            F("fee_value", "Data", "Fee Terms", description="e.g. 8.33% of CTC, INR 25,000 per hire"),
            CB("fee"),
            F("remarks", "Small Text", "Remarks"),
            DEMO,
        ],
    ),
    # ------------------------------------------------------------------ history / logs
    "Meptor Stage History": dict(
        autoname="hash", permissions=LOG_PERMS, in_create=1, sort_field="changed_on", title_field="lead",
        fields=[
            F("lead", "Link", "Lead", "CRM Lead", reqd=1, in_list_view=1, in_standard_filter=1, search_index=1),
            F("lead_name", "Data", "Lead Name", read_only=1),
            F("lead_category", "Data", "Lead Category", read_only=1, in_list_view=1, in_standard_filter=1),
            F("source", "Data", "Source", read_only=1, in_standard_filter=1),
            CB("a"),
            F("from_status", "Data", "Previous Status", read_only=1, in_list_view=1),
            F("to_status", "Data", "New Status", read_only=1, in_list_view=1, in_standard_filter=1),
            F("to_rank", "Int", "Pipeline Rank of New Status", read_only=1,
              description="Position of the new status in this category's pipeline (0 = side status such as On Hold/Lost)."),
            F("changed_by", "Link", "Updated By", "User", read_only=1, in_standard_filter=1),
            F("changed_on", "Datetime", "Date and Time", read_only=1, in_list_view=1, search_index=1),
            SB("c"),
            F("comments", "Small Text", "Comments", read_only=1),
            DEMO,
        ],
    ),
    "Meptor Integration Log": dict(
        autoname="hash", permissions=LOG_PERMS, in_create=1, sort_field="creation", title_field="integration",
        fields=[
            F("integration", "Select", "Integration", "Google Ads\nMeta Ads\nCSV Import", in_list_view=1, in_standard_filter=1),
            F("status", "Select", "Status", "Success\nDuplicate\nRejected\nFailed\nTest", in_list_view=1, in_standard_filter=1),
            F("external_lead_id", "Data", "External Lead ID", in_list_view=1, search_index=1),
            CB("a"),
            F("form_id", "Data", "Form ID"),
            F("lead", "Link", "CRM Lead", "CRM Lead"),
            F("message", "Small Text", "Message"),
            SB("p"),
            F("payload", "Code", "Payload (secrets removed)", "JSON"),
        ],
    ),
    # ------------------------------------------------------------------ income
    "Meptor Income Payment": dict(
        istable=1, permissions=[],
        fields=[
            F("payment_date", "Date", "Payment Date", reqd=1, in_list_view=1),
            F("amount", "Currency", "Amount Received", "currency", reqd=1, in_list_view=1),
            F("currency", "Link", "Currency", "Currency", hidden=1),
            F("mode", "Select", "Mode", "Bank Transfer\nUPI\nCheque\nCash\nCard\nOther", in_list_view=1),
            F("reference", "Data", "Reference / UTR", in_list_view=1),
        ],
    ),
    "Meptor Income Entry": dict(
        autoname="format:INC-{YYYY}-{#####}", title_field="client_name", permissions=STD_PERMS,
        search_fields="client_name,income_stream,invoice_no", sort_field="creation",
        fields=[
            F("income_stream", "Select", "Income Stream", STREAM, reqd=1, in_list_view=1, in_standard_filter=1),
            F("lead", "Link", "Related Lead", "CRM Lead", in_standard_filter=1),
            F("client_name", "Data", "Client / Candidate", reqd=1, in_list_view=1),
            F("organization", "Link", "Client Organisation", "CRM Organization", in_standard_filter=1),
            CB("a"),
            F("job_requirement", "Link", "Job Requirement", "Meptor Job Requirement",
              depends_on="eval:doc.income_stream!='HR Services'"),
            F("hr_service_category", "Link", "HR Service Category", "Meptor HR Service Category",
              depends_on="eval:doc.income_stream=='HR Services'", mandatory_depends_on="eval:doc.income_stream=='HR Services'"),
            F("owner_user", "Link", "Recruiter / Consultant", "User", in_standard_filter=1),
            F("description", "Small Text", "Description"),
            SB("rev", "Revenue Stages (kept separate – never added together)"),
            F("currency", "Link", "Currency", "Currency", reqd=1, default="INR", in_list_view=1),
            F("proposed_amount", "Currency", "Proposed Amount", "currency", description="Value quoted in the proposal."),
            F("proposal_date", "Date", "Proposal Date"),
            F("expected_amount", "Currency", "Expected Amount", "currency", description="Agreed / expected revenue not yet invoiced."),
            F("expected_date", "Date", "Expected Date"),
            CB("rev"),
            F("invoiced_amount", "Currency", "Invoiced Amount", "currency"),
            F("invoice_no", "Data", "Invoice No."),
            F("invoice_date", "Date", "Invoice Date"),
            F("due_date", "Date", "Payment Due Date"),
            SB("pay", "Payments Received"),
            F("payments", "Table", "Payments", "Meptor Income Payment"),
            F("amount_received", "Currency", "Total Received", "currency", read_only=1, in_list_view=1),
            CB("pay"),
            F("outstanding_amount", "Currency", "Outstanding (invoiced – received)", "currency", read_only=1),
            F("last_payment_date", "Date", "Last Payment Date", read_only=1),
            F("payment_status", "Select", "Payment Status", "Proposed\nExpected\nUnpaid\nPartly Paid\nPaid\nCancelled", read_only=1,
              in_list_view=1, in_standard_filter=1),
            F("cancelled", "Check", "Cancelled / Written off"),
            SB("consult", "Consultant Budget & Feedback (Weekly Update Sheet)"),
            F("consultant_budget_estimate", "Currency", "Consultant Budget Estimate", "currency",
              description="Budget estimated for the assigned consultant from this income. Calculation basis pending Meptor confirmation – see MIS Settings."),
            F("budget_basis_note", "Small Text", "How the budget was estimated"),
            CB("consult"),
            F("consultant_feedback", "Text", "Feedback from the Consultant"),
            F("improvement_suggestions", "Text", "Anything to Improve / Suggestions"),
            SB("r"),
            F("remarks", "Small Text", "Remarks"),
            DEMO,
        ],
    ),
    "Meptor Income Target": dict(
        autoname="format:TGT-{YYYY}-{####}", title_field="income_stream", permissions=STD_PERMS, sort_field="target_month",
        fields=[
            F("target_month", "Date", "Target Month", reqd=1, in_list_view=1, description="Any date in the month; stored as the 1st."),
            F("income_stream", "Select", "Income Stream", STREAM, reqd=1, in_list_view=1, in_standard_filter=1),
            F("currency", "Link", "Currency", "Currency", reqd=1, default="INR", in_list_view=1),
            F("target_amount", "Currency", "Target Amount", "currency", reqd=1, in_list_view=1),
            F("assigned_to", "Link", "Owner (optional)", "User", description="Leave empty for the company-level target."),
            CB("a"),
            F("reason_for_shortfall", "Text", "Reasons for not achieving the target"),
            F("suggestions", "Text", "Suggestions for facing the barrier to achieve the target"),
            DEMO,
        ],
    ),
    # ------------------------------------------------------------------ MIS review
    "Meptor MIS Review": dict(
        autoname="format:MIS-{report_type}-{from_date}", title_field="title", permissions=STD_PERMS, sort_field="from_date",
        fields=[
            F("title", "Data", "Title", read_only=1, in_list_view=1),
            F("report_type", "Select", "Report", "Weekly\nMonthly", reqd=1, in_list_view=1, in_standard_filter=1),
            F("data_set", "Select", "Data Set", "Live\nDemo\nAll", default="Live", reqd=1, in_standard_filter=1),
            CB("a"),
            F("from_date", "Date", "From", reqd=1, in_list_view=1),
            F("to_date", "Date", "To", reqd=1),
            F("status", "Select", "Status", "Draft\nReviewed\nFinal", default="Draft", in_list_view=1),
            F("generated_on", "Datetime", "Figures Generated On", read_only=1),
            SB("figures", "Figures (generated from the database)"),
            F("summary_html", "HTML", "Summary"),
            F("snapshot_json", "Code", "Snapshot", "JSON", read_only=1, hidden=1),
            SB("recruit", "Recruitment – targets"),
            F("recruitment_shortfall_reasons", "Text", "Reasons for not achieving the target"),
            CB("recruit"),
            F("recruitment_suggestions", "Text", "Suggestions for facing the barrier to achieve the target"),
            SB("hr", "Other HR Services – consultants"),
            F("consultant_feedback", "Text", "Feedback from the consultants"),
            CB("hr"),
            F("hr_improvement_suggestions", "Text", "Anything to improve, suggestions"),
            SB("actions", "Management"),
            F("improvements_needed", "Text", "Improvements needed (performance)"),
            CB("actions"),
            F("recommendations", "Text", "Recommendations and improvement actions"),
        ],
    ),
}


def build(name, spec):
    fields = spec["fields"]
    doc = {
        "actions": [],
        "creation": TS,
        "modified": TS,
        "modified_by": "Administrator",
        "owner": "Administrator",
        "docstatus": 0,
        "doctype": "DocType",
        "engine": "InnoDB",
        "module": MODULE,
        "name": name,
        "custom": 0,
        "field_order": [f["fieldname"] for f in fields],
        "fields": fields,
        "permissions": spec.get("permissions", STD_PERMS),
        "sort_field": spec.get("sort_field", "modified"),
        "sort_order": "DESC",
        "states": [],
        "track_changes": 0 if spec.get("istable") else 1,
        "index_web_pages_for_search": 0,
        "links": [],
        "row_format": "Dynamic",
        "rows_threshold_for_grid_search": 20,
    }
    for k in ("autoname", "title_field", "search_fields", "issingle", "istable", "in_create"):
        if k in spec:
            doc[k] = spec[k]
    return doc


def scrub(n):
    return n.lower().replace(" ", "_").replace("-", "_")


def main(root):
    for name, spec in DOCTYPES.items():
        folder = os.path.join(root, scrub(name))
        os.makedirs(folder, exist_ok=True)
        with open(os.path.join(folder, scrub(name) + ".json"), "w", encoding="utf-8", newline="\n") as f:
            json.dump(build(name, spec), f, indent=1, sort_keys=True, ensure_ascii=False)
            f.write("\n")
        open(os.path.join(folder, "__init__.py"), "a").close()
        ctrl = os.path.join(folder, scrub(name) + ".py")
        if not os.path.exists(ctrl):
            cls = name.replace(" ", "")
            with open(ctrl, "w", encoding="utf-8", newline="\n") as f:
                f.write(f"from frappe.model.document import Document\n\n\nclass {cls}(Document):\n\tpass\n")
    open(os.path.join(root, "__init__.py"), "a").close()
    print("generated", len(DOCTYPES), "doctypes in", root)


if __name__ == "__main__":
    main(sys.argv[1])
