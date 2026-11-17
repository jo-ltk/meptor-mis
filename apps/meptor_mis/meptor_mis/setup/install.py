"""Idempotent configuration of Frappe CRM for the Meptor MIS (runs after install and every migrate).

Nothing in Frappe/CRM source is modified: everything is Custom Fields, records (statuses, sources,
views, layouts) and Meptor-owned doctypes/reports.
"""

import json

import frappe
from frappe.custom.doctype.custom_field.custom_field import create_custom_fields
from frappe.permissions import add_permission, update_permission_property

from meptor_mis import pipeline as P
from meptor_mis.setup import views as sql_views

MODULE = "Meptor MIS"
CATEGORY_OPTIONS = "\n".join(P.CATEGORIES)
STATUS_SELECT = {
	"proposal": "\nNot Started\nDraft\nSent\nAccepted\nRejected",
	"agreement": "\nNot Started\nSent\nSigned\nDeclined",
	"consultation": "\nNot Scheduled\nScheduled\nCompleted\nNo Show",
}
FEE_MODELS = "\nPercentage of annual CTC\nFixed fee per position\nRetainer\nMilestone-based\nCandidate-paid\nOther"
HR_CATEGORIES = [
	"HR Consultancy", "Payroll Management", "Employee Onboarding", "Training & Development",
	"Performance Management", "HR Compliance", "Other HR Services",
]
LOST_REASONS = [
	"No response", "Not interested", "Fee / price not acceptable", "Budget constraints", "Chose another provider",
	"Candidate not suitable", "Salary expectation mismatch", "Location mismatch", "No suitable vacancy",
	"Requirement cancelled / on hold", "Duplicate enquiry", "Other",
]


def after_install():
	after_migrate()


def after_migrate():
	create_roles()
	create_custom_fields(get_custom_fields(), update=True)
	setup_statuses()
	setup_masters()
	setup_settings()
	setup_layouts()
	setup_views()
	setup_quick_filters()
	setup_permissions()
	harden_permissions()
	create_dashboard_elements()
	create_workspace()
	setup_branding()
	sql_views.create_views()
	frappe.clear_cache()


# ------------------------------------------------------------------------------ roles
def create_roles():
	if not frappe.db.exists("Role", "Meptor Management"):
		frappe.get_doc({"doctype": "Role", "role_name": "Meptor Management", "desk_access": 1,
		                "description": "Read-only access to MIS reports, leads and income."}).insert(ignore_permissions=True)


# ------------------------------------------------------------------------------ custom fields
def _f(fieldname, fieldtype, label, insert_after, **kw):
	d = {"fieldname": fieldname, "fieldtype": fieldtype, "label": label, "insert_after": insert_after, "module": MODULE}
	d.update(kw)
	return d


def get_custom_fields():
	cand = 'eval:doc.lead_category=="Candidate"'
	emp = 'eval:doc.lead_category=="Employer"'
	hr = 'eval:doc.lead_category=="HR Service"'
	emp_hr = 'eval:["Employer","HR Service"].includes(doc.lead_category)'
	return {
		"CRM Lead": [
			_f("meptor_tab", "Tab Break", "Meptor MIS", "facebook"),
			_f("lead_category", "Select", "Enquiry Type", "meptor_tab", options=CATEGORY_OPTIONS, in_list_view=1,
			   in_standard_filter=1, search_index=1, description="Candidate (job seeker), Employer (needs staff) or HR Service (other HR help)."),
			_f("category_needs_review", "Check", "Category set automatically – please review", "lead_category", read_only=1),
			_f("enquiry_date", "Date", "Enquiry Date", "category_needs_review", search_index=1, default="Today"),
			_f("stage_comment", "Small Text", "Reason for status change (optional)", "enquiry_date",
			   description="Saved into the stage history together with the next status change."),
			_f("status_changed_on", "Datetime", "Current Status Since", "stage_comment", read_only=1),
			_f("is_demo", "Check", "DEMO Record", "status_changed_on", read_only=1, in_standard_filter=1,
			   description="Synthetic demonstration data. Excluded from Live reports."),
			# --- source & campaign
			_f("meptor_source_section", "Section Break", "Advertising Source & Campaign", "is_demo"),
			_f("ad_platform", "Select", "Ad Platform", "meptor_source_section", options="\n" + "\n".join(P.PLATFORMS),
			   read_only=1, in_standard_filter=1, search_index=1, description="Derived from Source."),
			_f("campaign", "Link", "Campaign", "ad_platform", options="Meptor Campaign", in_standard_filter=1),
			_f("campaign_id", "Data", "Campaign ID", "campaign"),
			_f("ad_group", "Data", "Ad Group / Ad Set", "campaign_id"),
			_f("ad_name", "Data", "Ad Name", "ad_group"),
			_f("ad_id", "Data", "Ad ID", "ad_name"),
			_f("meptor_source_cb", "Column Break", None, "ad_id"),
			_f("form_id", "Data", "Lead Form ID", "meptor_source_cb"),
			_f("external_lead_id", "Data", "External Lead ID", "form_id", unique=1, no_copy=1,
			   description="Google/Meta lead ID – prevents duplicate imports."),
			_f("utm_source", "Data", "UTM Source", "external_lead_id"),
			_f("utm_medium", "Data", "UTM Medium", "utm_source"),
			_f("utm_campaign", "Data", "UTM Campaign", "utm_medium"),
			_f("utm_content", "Data", "UTM Content", "utm_campaign"),
			# --- candidate
			_f("meptor_candidate_section", "Section Break", "Candidate Details", "utm_content", depends_on=cand),
			_f("candidate_location", "Data", "Candidate Location", "meptor_candidate_section", depends_on=cand),
			_f("preferred_location", "Data", "Preferred Work Location", "candidate_location"),
			_f("experience_years", "Float", "Experience (years)", "preferred_location"),
			_f("current_designation", "Data", "Current Designation", "experience_years"),
			_f("meptor_candidate_cb", "Column Break", None, "current_designation"),
			_f("skills", "Small Text", "Skills", "meptor_candidate_cb"),
			_f("job_requirement", "Link", "Matched Job Requirement", "skills", options="Meptor Job Requirement"),
			_f("cv_attachment", "Attach", "CV", "job_requirement"),
			# --- employer
			_f("meptor_employer_section", "Section Break", "Employer Requirement & Commercials", "cv_attachment", depends_on=emp),
			_f("company_location", "Data", "Company Location", "meptor_employer_section", depends_on=emp_hr),
			_f("positions_required", "Int", "Number of Positions", "company_location", depends_on=emp),
			_f("job_requirements_summary", "Small Text", "Job Requirements (summary)", "positions_required",
			   description="Detailed vacancies: Meptor Job Requirement records linked to this lead."),
			_f("fee_discussion", "Small Text", "Recruitment Fee Discussion", "job_requirements_summary"),
			_f("payment_model", "Select", "Payment Model", "fee_discussion", options=FEE_MODELS),
			_f("meptor_employer_cb", "Column Break", None, "payment_model"),
			_f("recruitment_progress", "Small Text", "Recruitment Progress", "meptor_employer_cb"),
			_f("placement_progress", "Small Text", "Placement Progress", "recruitment_progress"),
			_f("joining_confirmed_on", "Date", "Joining Confirmed On", "placement_progress"),
			# --- HR services
			_f("meptor_hr_section", "Section Break", "Other HR Service", "joining_confirmed_on", depends_on=hr),
			_f("hr_service_category", "Link", "HR Service Required", "meptor_hr_section", options="Meptor HR Service Category",
			   in_standard_filter=1, depends_on=hr),
			_f("consultation_status", "Select", "Consultation Status", "hr_service_category", options=STATUS_SELECT["consultation"]),
			_f("commercial_discussion", "Small Text", "Commercial Discussion", "consultation_status"),
			_f("meptor_hr_cb", "Column Break", None, "commercial_discussion"),
			_f("conversion_status", "Select", "Conversion Status", "meptor_hr_cb", options="\nIn Progress\nConverted\nNot Converted",
			   read_only=1, in_standard_filter=1),
			# --- proposal / agreement (employer + HR)
			_f("meptor_proposal_section", "Section Break", "Proposal / Agreement", "conversion_status", depends_on=emp_hr),
			_f("proposal_status", "Select", "Proposal Status", "meptor_proposal_section", options=STATUS_SELECT["proposal"]),
			_f("meptor_proposal_cb", "Column Break", None, "proposal_status"),
			_f("agreement_status", "Select", "Agreement Status", "meptor_proposal_cb", options=STATUS_SELECT["agreement"]),
			# --- follow-up
			_f("meptor_followup_section", "Section Break", "Follow-up", "agreement_status"),
			_f("last_contacted_on", "Datetime", "Last Contacted On", "meptor_followup_section"),
			_f("next_follow_up", "Date", "Next Follow-up Date", "last_contacted_on", in_standard_filter=1, search_index=1,
			   description="A reminder appears on the dashboard on this date."),
			_f("follow_up_status", "Select", "Follow-up Status", "next_follow_up",
			   options="\nNot Scheduled\nScheduled\nDue Today\nOverdue\nClosed", read_only=1, in_standard_filter=1),
			_f("meptor_followup_cb", "Column Break", None, "follow_up_status"),
			_f("remarks", "Small Text", "Notes", "meptor_followup_cb"),
		],
	}


# ------------------------------------------------------------------------------ statuses
def setup_statuses():
	wanted = P.all_statuses()
	names = {s for s, _t in wanted}
	for pos, (status, stype) in enumerate(wanted, start=1):
		values = {"color": P.COLORS.get(status, "gray"), "type": stype, "position": pos}
		if frappe.db.exists("CRM Lead Status", status):
			frappe.db.set_value("CRM Lead Status", status, values)
		else:
			frappe.get_doc({"doctype": "CRM Lead Status", "lead_status": status, **values}).insert(ignore_permissions=True)
	# remove CRM's generic default statuses that the Meptor pipelines don't use (only if unused)
	for status in frappe.get_all("CRM Lead Status", pluck="name"):
		if status not in names and not frappe.db.exists("CRM Lead", {"status": status}):
			frappe.delete_doc("CRM Lead Status", status, ignore_permissions=True, force=True)


def setup_masters():
	for src, desc in (("Google Ads", "Google Ads lead forms, search and display campaigns"),
	                  ("Meta Ads", "Facebook and Instagram lead ads (Meta)")):
		if not frappe.db.exists("CRM Lead Source", src):
			frappe.get_doc({"doctype": "CRM Lead Source", "source_name": src, "details": desc}).insert(ignore_permissions=True)
	for c in HR_CATEGORIES:
		if not frappe.db.exists("Meptor HR Service Category", c):
			frappe.get_doc({"doctype": "Meptor HR Service Category", "category_name": c, "enabled": 1}).insert(ignore_permissions=True)
	for r in LOST_REASONS:
		if not frappe.db.exists("CRM Lost Reason", r):
			frappe.get_doc({"doctype": "CRM Lost Reason", "lost_reason": r}).insert(ignore_permissions=True)
	for cur in ("INR", "AED"):
		if frappe.db.exists("Currency", cur) and not frappe.db.get_value("Currency", cur, "enabled"):
			frappe.db.set_value("Currency", cur, "enabled", 1)


def setup_settings():
	s = frappe.get_single("Meptor MIS Settings")
	defaults = {"week_start_day": "Monday", "default_data_set": "Live", "fiscal_year_start_month": "April",
	            "uncontacted_after_hours": 24, "stale_after_days": 7, "interview_feedback_days": 3, "proposal_pending_days": 7,
	            "base_currency": "INR", "consultant_budget_basis": "Not confirmed - manual entry"}
	for k, v in defaults.items():
		if not s.get(k):
			s.set(k, v)
	s.flags.ignore_permissions = True
	s.save()


# ------------------------------------------------------------------------------ CRM UI layouts
def _section(label, name, fields, opened=True):
	return {"label": label, "name": name, "opened": opened, "columns": [{"name": f"column_{name}", "fields": fields}]}


SIDE_PANEL = [
	_section("Enquiry", "meptor_v2_enquiry", ["lead_category", "status", "stage_comment", "lead_owner", "enquiry_date", "source", "campaign"]),
	_section("Follow-up", "meptor_v2_followup", ["next_follow_up", "follow_up_status", "last_contacted_on", "remarks"]),
	_section("Contact", "person_section", ["salutation", "first_name", "last_name", "mobile_no", "email"]),
	_section("Candidate details", "meptor_candidate", ["candidate_location", "preferred_location", "experience_years",
	                                                   "current_designation", "skills", "job_requirement", "cv_attachment"]),
	_section("Company and requirement", "meptor_employer", ["organization", "company_location", "industry", "job_title",
	                                                        "positions_required", "job_requirements_summary", "recruitment_progress",
	                                                        "placement_progress", "joining_confirmed_on"]),
	_section("Fees, proposal and agreement", "meptor_proposal", ["fee_discussion", "payment_model", "proposal_status",
	                                                             "agreement_status"]),
	_section("HR service", "meptor_hr", ["hr_service_category", "consultation_status", "commercial_discussion", "conversion_status"]),
	_section("Advertising details (advanced)", "meptor_source", ["ad_platform", "campaign_id", "ad_group", "ad_name", "ad_id",
	                                                              "form_id", "external_lead_id", "utm_source", "utm_medium",
	                                                              "utm_campaign", "utm_content"], opened=False),
]


def _qe(label, name, *columns):
	return {"label": label, "name": name, "columns": [{"name": f"{name}_c{i}", "fields": f} for i, f in enumerate(columns)]}


QUICK_ENTRY = [
	_qe("1. Type of enquiry", "meptor_v2_qe_type", ["lead_category"], ["source"], ["enquiry_date"]),
	_qe("2. Company", "meptor_v2_qe_company", ["organization"], ["company_location"], ["positions_required"]),
	_qe("3. Person and contact details", "meptor_v2_qe_person", ["first_name", "mobile_no"], ["last_name", "email"],
	    ["candidate_location"]),
	_qe("4. Service required", "meptor_v2_qe_service", ["hr_service_category"], ["campaign"], []),
	_qe("5. Assignment and follow-up", "meptor_v2_qe_follow", ["lead_owner"], ["next_follow_up"], ["remarks"]),
]
LAYOUT_VERSION = "meptor_v2"


def setup_layouts():
	for ltype, layout in (("Side Panel", SIDE_PANEL), ("Quick Entry", QUICK_ENTRY), ("Data Fields", SIDE_PANEL)):
		name = f"CRM Lead-{ltype}"
		doc = frappe.get_doc("CRM Fields Layout", name) if frappe.db.exists("CRM Fields Layout", name) else frappe.new_doc("CRM Fields Layout")
		if doc.get("layout") and LAYOUT_VERSION in doc.layout and not frappe.flags.meptor_force_layout:
			continue  # keep any later edits made by the admin in CRM Settings
		doc.dt, doc.type, doc.layout = "CRM Lead", ltype, json.dumps(layout)
		doc.flags.ignore_permissions = True
		doc.save()


# ------------------------------------------------------------------------------ CRM views (navigation)
LIST_COLUMNS = [
	{"label": "Name", "type": "Data", "key": "lead_name", "width": "13rem"},
	{"label": "Status", "type": "Link", "options": "CRM Lead Status", "key": "status", "width": "10rem"},
	{"label": "Source", "type": "Link", "options": "CRM Lead Source", "key": "source", "width": "8rem"},
	{"label": "Mobile", "type": "Data", "key": "mobile_no", "width": "9rem"},
	{"label": "Next Follow-up", "type": "Date", "key": "next_follow_up", "width": "8rem"},
	{"label": "Follow-up", "type": "Select", "key": "follow_up_status", "width": "7rem"},
	{"label": "Assigned To", "type": "Text", "key": "_assign", "width": "8rem"},
]
ROWS = ["name", "lead_name", "status", "source", "campaign", "mobile_no", "email", "next_follow_up", "follow_up_status",
        "_assign", "enquiry_date", "lead_owner", "organization", "lead_category", "modified", "image", "first_name",
        "candidate_location", "positions_required", "hr_service_category"]


def _cols(extra):
	cols = list(LIST_COLUMNS)
	for e in reversed(extra):
		cols.insert(1, e)
	return cols


TYPE_COL = {"label": "Type", "type": "Select", "key": "lead_category", "width": "7rem"}
COMPANY_COL = {"label": "Company", "type": "Data", "key": "organization", "width": "11rem"}
# (label, type, filters, icon, columns or pipeline, earlier labels to rename, order_by)
VIEWS = [
	("Candidate Enquiries", "list", {"lead_category": "Candidate"}, "user",
	 _cols([{"label": "Location", "type": "Data", "key": "candidate_location", "width": "8rem"}]), ["Candidate Leads"], None),
	("Employer Enquiries", "list", {"lead_category": "Employer"}, "building-2",
	 _cols([COMPANY_COL, {"label": "Positions", "type": "Int", "key": "positions_required", "width": "5rem"}]), ["Employer Leads"], None),
	("Other HR Services", "list", {"lead_category": "HR Service"}, "briefcase",
	 _cols([COMPANY_COL, {"label": "Service", "type": "Link", "options": "Meptor HR Service Category",
	                      "key": "hr_service_category", "width": "10rem"}]), [], None),
	("Follow-ups Due", "list", {"follow_up_status": ["in", ["Overdue", "Due Today"]]}, "bell", _cols([TYPE_COL]), [],
	 "next_follow_up asc"),
	("Upcoming Follow-ups", "list", {"follow_up_status": "Scheduled"}, "calendar", _cols([TYPE_COL]), [], "next_follow_up asc"),
	("Placements", "list", {"lead_category": "Candidate", "status": "Joined"}, "check-circle",
	 _cols([{"label": "Location", "type": "Data", "key": "candidate_location", "width": "8rem"}]), [], None),
	("Google Ads Enquiries", "list", {"ad_platform": "Google Ads"}, "megaphone", _cols([TYPE_COL]), ["Google Ads Leads"], None),
	("Meta Ads Enquiries", "list", {"ad_platform": "Meta Ads"}, "megaphone", _cols([TYPE_COL]), ["Meta Ads Leads"], None),
	("Candidate Pipeline", "kanban", {"lead_category": "Candidate"}, "kanban", P.CANDIDATE, [], None),
	("Employer Pipeline", "kanban", {"lead_category": "Employer"}, "kanban", P.EMPLOYER, [], None),
	("HR Services Pipeline", "kanban", {"lead_category": "HR Service"}, "kanban", P.HR_SERVICE, [], None),
]


def setup_views():
	for label, vtype, filters, icon, extra, old_labels, order_by in VIEWS:
		name = None
		for lab in (label, *old_labels):
			name = frappe.db.get_value("CRM View Settings", {"label": lab, "dt": "CRM Lead", "public": 1})
			if name:
				break
		doc = frappe.get_doc("CRM View Settings", name) if name else frappe.new_doc("CRM View Settings")
		doc.update({"label": label, "dt": "CRM Lead", "type": vtype, "route_name": "Leads", "public": 1, "pinned": 1,
		            "icon": icon, "filters": json.dumps(filters), "order_by": order_by or "modified desc", "user": "",
		            "load_default_columns": 0, "rows": json.dumps(ROWS)})
		if vtype == "kanban":
			doc.column_field = "status"
			doc.title_field = "lead_name"
			doc.kanban_columns = json.dumps([{"name": s} for s in P.allowed_statuses(extra)])
			doc.kanban_fields = json.dumps(["organization", "next_follow_up", "_assign"])
			doc.columns = json.dumps(LIST_COLUMNS)
		else:
			doc.columns = json.dumps(extra)
		doc.flags.ignore_permissions = True
		doc.save()


def setup_quick_filters():
	name = frappe.db.get_value("CRM Global Settings", {"dt": "CRM Lead"})
	if not name:
		return
	current = json.loads(frappe.db.get_value("CRM Global Settings", name, "json") or "[]")
	for f in ("lead_category", "ad_platform", "campaign", "follow_up_status"):
		if f not in current:
			current.append(f)
	frappe.db.set_value("CRM Global Settings", name, "json", json.dumps(current))


# ------------------------------------------------------------------------------ permissions
def setup_permissions():
	for dt in ("CRM Lead", "CRM Organization", "CRM Task", "Contact", "FCRM Note", "CRM Call Log", "Meptor Job Requirement",
	           "Meptor Campaign", "Meptor Income Entry", "Meptor Income Target", "Meptor MIS Review", "Meptor Stage History"):
		if frappe.db.exists("DocType", dt):
			add_permission(dt, "Meptor Management", 0)
			for p in ("read", "report", "export", "print"):
				update_permission_property(dt, "Meptor Management", 0, p, 1, validate=False)


def harden_permissions():
	"""Least privilege for production (applied on every migrate, idempotent). Sales Users (recruiters / BD) work on leads but
	must not set targets, edit other people's income records or read the integration log (it holds raw lead payloads)."""
	if frappe.db.exists("DocType", "Meptor Income Target"):
		for p in ("write", "create", "delete"):
			update_permission_property("Meptor Income Target", "Sales User", 0, p, 0, validate=False)
	if frappe.db.exists("DocType", "Meptor Income Entry"):
		update_permission_property("Meptor Income Entry", "Sales User", 0, "if_owner", 1, validate=False)
		update_permission_property("Meptor Income Entry", "Sales User", 0, "delete", 0, validate=False)
	if frappe.db.exists("DocType", "Meptor Integration Log"):
		for p in ("read", "write", "create", "delete", "export", "report", "print", "email", "share"):
			update_permission_property("Meptor Integration Log", "Sales User", 0, p, 0, validate=False)


# ------------------------------------------------------------------------------ desk workspace
NUMBER_CARDS = [
	("MIS: Enquiries This Week", "CRM Lead", "Count", None, [["CRM Lead", "enquiry_date", "Timespan", "this week"], ["CRM Lead", "is_demo", "=", 0]], "#228be6"),
	("MIS: Google Ads Enquiries (Month)", "CRM Lead", "Count", None, [["CRM Lead", "enquiry_date", "Timespan", "this month"], ["CRM Lead", "ad_platform", "=", "Google Ads"], ["CRM Lead", "is_demo", "=", 0]], "#2f9e44"),
	("MIS: Meta Ads Enquiries (Month)", "CRM Lead", "Count", None, [["CRM Lead", "enquiry_date", "Timespan", "this month"], ["CRM Lead", "ad_platform", "=", "Meta Ads"], ["CRM Lead", "is_demo", "=", 0]], "#1c7ed6"),
	("MIS: Overdue Follow-ups", "CRM Lead", "Count", None, [["CRM Lead", "follow_up_status", "=", "Overdue"], ["CRM Lead", "is_demo", "=", 0]], "#e03131"),
]


def _upsert(doctype, name, values):
	doc = frappe.get_doc(doctype, name) if frappe.db.exists(doctype, name) else frappe.new_doc(doctype)
	doc.update(values)
	doc.flags.ignore_permissions = True
	doc.save() if not doc.is_new() else doc.insert()
	return doc


def create_dashboard_elements():
	for name, dt, fn, based_on, filters, color in NUMBER_CARDS:
		values = {"label": name, "type": "Document Type", "document_type": dt, "function": fn, "filters_json": json.dumps(filters),
		          "is_public": 1, "show_percentage_stats": 0, "color": color, "module": MODULE}
		_upsert("Number Card", name, values)


DASHBOARD_BLOCK = "Meptor Dashboard"
BRAND = {
	"logo": "/assets/meptor_mis/images/meptor-mark-cropped.png",
	"icon": "/assets/meptor_mis/images/meptor-mark.png",
}
CRM_ONBOARDING_STEPS = ["create_first_lead", "connect_your_email", "invite_your_team", "convert_lead_to_deal", "create_first_task"]


def _block_source(ext):
	import os
	path = os.path.join(os.path.dirname(__file__), "dashboard_block", f"block.{ext}")
	with open(path, encoding="utf-8") as f:
		return f.read()


def create_workspace():
	"""Home page = one Custom HTML Block (supported Frappe feature) with the Meptor dashboard."""
	_upsert("Custom HTML Block", DASHBOARD_BLOCK, {
		"name": DASHBOARD_BLOCK, "html": _block_source("html"), "style": _block_source("css"), "script": _block_source("js"),
		"private": 0,
	})
	blocks = [{"id": "meptormis-dashboard", "type": "custom_block", "data": {"custom_block_name": DASHBOARD_BLOCK, "col": 12}}]
	values = {"label": "Meptor MIS", "title": "Meptor MIS", "module": MODULE, "public": 1, "icon": "table", "type": "Workspace",
	          "content": json.dumps(blocks), "number_cards": [], "shortcuts": [],
	          "custom_blocks": [{"custom_block_name": DASHBOARD_BLOCK, "label": DASHBOARD_BLOCK}]}
	_upsert("Workspace", "Meptor MIS", values)


def setup_branding():
	"""Meptor logo and name in Desk, the login page and Frappe CRM (all via standard settings)."""
	ws = frappe.get_single("Website Settings")
	ws.update({"app_name": "Meptor MIS", "app_logo": BRAND["logo"], "favicon": BRAND["icon"], "splash_image": BRAND["logo"]})
	ws.flags.ignore_permissions = True
	ws.save()
	frappe.db.set_single_value("Navbar Settings", "app_logo", BRAND["logo"])
	if frappe.db.exists("DocType", "FCRM Settings"):
		meta = frappe.get_meta("FCRM Settings")
		for field, value in (("brand_name", "Meptor"), ("brand_logo", BRAND["logo"]), ("favicon", BRAND["icon"])):
			if meta.has_field(field):
				frappe.db.set_single_value("FCRM Settings", field, value)
	for user in frappe.get_all("User", filters={"user_type": "System User", "enabled": 1}, pluck="name"):
		skip_crm_onboarding(user)


def skip_crm_onboarding(user):
	"""The CRM 'Getting started' checklist (email, deals, invite team) does not apply to the MIS: mark it done so
	it no longer covers the lead list for every new user."""
	if not frappe.get_meta("User").has_field("onboarding_status"):
		return
	status = frappe.parse_json(frappe.db.get_value("User", user, "onboarding_status") or "{}") or {}
	steps = status.get("frappecrm_onboarding_status") or []
	if steps and all(s.get("completed") for s in steps):
		return
	status["frappecrm_onboarding_status"] = [{"name": n, "completed": True} for n in CRM_ONBOARDING_STEPS]
	frappe.db.set_value("User", user, "onboarding_status", json.dumps(status), update_modified=False)


def on_user_insert(doc, method=None):
	if doc.user_type == "System User":
		skip_crm_onboarding(doc.name)
