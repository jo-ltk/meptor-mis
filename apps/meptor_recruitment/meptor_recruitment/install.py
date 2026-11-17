"""Idempotent setup for the Meptor Recruitment layer (runs after install and after every migrate)."""

import json

import frappe
from frappe.custom.doctype.custom_field.custom_field import create_custom_fields
from frappe.permissions import add_permission, update_permission_property

MODULE = "Meptor Recruitment"
ROLES = {
	"Recruiter": "Sources candidates and manages the pipeline for assigned clients only.",
	"Recruitment Lead": "Owns client requirements, job openings, offers and placements for all clients.",
	"Management": "Read-only access to recruitment pipeline, placements and reports.",
}
CLIENT_STAGES = "\n".join(
	[
		"Sourced",
		"Screened",
		"Submitted to Client",
		"Client Interview",
		"Offered",
		"Offer Accepted",
		"Joined",
		"Backed Out",
		"Rejected by Client",
		"On Hold",
	]
)


def before_install():
	create_roles()


def after_install():
	after_migrate()


def after_migrate():
	create_roles()
	create_custom_fields(get_custom_fields(), update=True)
	setup_permissions()
	frappe.db.set_single_value("System Settings", "apply_strict_user_permissions", 1)
	create_fee_item()
	create_dashboard_elements()
	create_workspace()
	frappe.clear_cache()


# ---------------------------------------------------------------- roles & fields
def create_roles():
	for role, desc in ROLES.items():
		if not frappe.db.exists("Role", role):
			frappe.get_doc({"doctype": "Role", "role_name": role, "desk_access": 1, "description": desc}).insert(
				ignore_permissions=True
			)


def _client(insert_after, read_only=0):
	return {
		"fieldname": "client",
		"label": "Client",
		"fieldtype": "Link",
		"options": "Customer",
		"insert_after": insert_after,
		"in_standard_filter": 1,
		"in_list_view": 1,
		"read_only": read_only,
		"search_index": 1,
	}


def _recruiter(insert_after, read_only=0):
	return {
		"fieldname": "recruiter",
		"label": "Recruiter",
		"fieldtype": "Link",
		"options": "User",
		"insert_after": insert_after,
		"in_standard_filter": 1,
		"read_only": read_only,
	}


def get_custom_fields():
	return {
		"Job Requisition": [_client("company")],
		"Job Opening": [
			_client("company"),
			_recruiter("client"),
			{
				"fieldname": "placement_fee_percent",
				"label": "Placement Fee % (of annual CTC)",
				"fieldtype": "Percent",
				"insert_after": "recruiter",
				"default": "8.33",
			},
			{"fieldname": "work_country", "label": "Work Country", "fieldtype": "Link", "options": "Country", "insert_after": "location"},
		],
		"Job Applicant": [
			_client("job_title", read_only=1),
			_recruiter("client"),
			{
				"fieldname": "client_stage",
				"label": "Client Pipeline Stage",
				"fieldtype": "Select",
				"options": CLIENT_STAGES,
				"default": "Sourced",
				"insert_after": "status",
				"in_list_view": 1,
				"in_standard_filter": 1,
			},
			{"fieldname": "candidate_profile_section", "label": "Candidate Profile", "fieldtype": "Section Break", "insert_after": "upper_range"},
			{"fieldname": "total_experience", "label": "Total Experience (years)", "fieldtype": "Float", "insert_after": "candidate_profile_section"},
			{"fieldname": "current_employer", "label": "Current Employer", "fieldtype": "Data", "insert_after": "total_experience"},
			{"fieldname": "current_ctc", "label": "Current CTC (annual)", "fieldtype": "Currency", "options": "currency", "insert_after": "current_employer"},
			{"fieldname": "candidate_profile_cb", "fieldtype": "Column Break", "insert_after": "current_ctc"},
			{"fieldname": "notice_period_days", "label": "Notice Period (days)", "fieldtype": "Int", "insert_after": "candidate_profile_cb"},
			{"fieldname": "current_location", "label": "Current Location", "fieldtype": "Data", "insert_after": "notice_period_days"},
			{"fieldname": "key_skills", "label": "Key Skills", "fieldtype": "Small Text", "insert_after": "current_location"},
		],
		"Interview": [_client("job_opening", read_only=1), _recruiter("client", read_only=1)],
		"Job Offer": [_client("company", read_only=1), _recruiter("client", read_only=1)],
	}


# ---------------------------------------------------------------- permissions
R, W, C, D, S, X, REP, EXP, PRN, EML = "read", "write", "create", "delete", "submit", "cancel", "report", "export", "print", "email"

PERMISSIONS = {
	"Recruiter": {
		"Job Requisition": [R, REP],
		"Job Opening": [R, W, REP],
		"Job Applicant": [R, W, C, REP, PRN, EML],
		"Interview": [R, W, C, S, REP, PRN],
		"Interview Feedback": [R, REP],
		"Interview Type": [R],
		"Skill": [R],
		"Job Offer": [R, REP, PRN],
		"Job Applicant Source": [R],
		"Designation": [R],
		"Customer": [R],
		"Country": [R],
		"Currency": [R],
	},
	"Recruitment Lead": {
		"Job Requisition": [R, W, C, D, REP, EXP, PRN],
		"Job Opening": [R, W, C, D, REP, EXP, PRN],
		"Job Applicant": [R, W, C, D, REP, EXP, PRN, EML],
		"Interview": [R, W, C, D, S, X, REP, EXP, PRN],
		"Interview Feedback": [R, W, C, S, REP, EXP],
		"Interview Type": [R, W, C],
		"Skill": [R, W, C],
		"Job Offer": [R, W, C, S, X, REP, EXP, PRN, EML],
		"Job Applicant Source": [R, W, C],
		"Designation": [R, W, C],
		"Customer": [R, W, C, REP, EXP],
		"Sales Invoice": [R, W, C, REP, PRN],
		"Item": [R],
		"Country": [R],
		"Currency": [R],
	},
	"Management": {
		"Job Requisition": [R, REP, EXP],
		"Job Opening": [R, REP, EXP],
		"Job Applicant": [R, REP, EXP],
		"Interview": [R, REP, EXP],
		"Interview Feedback": [R, REP],
		"Job Offer": [R, REP, EXP, PRN],
		"Customer": [R, REP],
		"Sales Invoice": [R, REP, PRN],
	},
}


def setup_permissions():
	for role, doctypes in PERMISSIONS.items():
		for doctype, ptypes in doctypes.items():
			if not frappe.db.exists("DocType", doctype):
				continue
			add_permission(doctype, role, 0)
			for ptype in ptypes:
				update_permission_property(doctype, role, 0, ptype, 1, validate=False)


# ---------------------------------------------------------------- billing item
def create_fee_item():
	if frappe.db.exists("Item", "RECRUITMENT-FEE"):
		return
	group = "Services" if frappe.db.exists("Item Group", "Services") else "All Item Groups"
	frappe.get_doc(
		{
			"doctype": "Item",
			"item_code": "RECRUITMENT-FEE",
			"item_name": "Recruitment / Placement Fee",
			"item_group": group,
			"stock_uom": "Nos",
			"is_stock_item": 0,
			"is_sales_item": 1,
			"is_purchase_item": 0,
			"include_item_in_manufacturing": 0,
			"description": "Professional fee for successful candidate placement",
		}
	).insert(ignore_permissions=True)


# ---------------------------------------------------------------- dashboard
NUMBER_CARDS = [
	{"name": "Open Client Openings", "document_type": "Job Opening", "function": "Count",
	 "filters": [["Job Opening", "status", "=", "Open"], ["Job Opening", "client", "is", "set"]], "color": "#228be6"},
	{"name": "Active Candidates", "document_type": "Job Applicant", "function": "Count",
	 "filters": [["Job Applicant", "client", "is", "set"],
	             ["Job Applicant", "client_stage", "not in", ["Joined", "Backed Out", "Rejected by Client"]]], "color": "#7048e8"},
	{"name": "Placements Joined", "document_type": "Placement", "function": "Count",
	 "filters": [["Placement", "status", "=", "Joined"]], "color": "#2f9e44"},
	{"name": "Placement Revenue", "document_type": "Placement", "function": "Sum", "based_on": "fee_amount",
	 "filters": [["Placement", "status", "=", "Joined"]], "color": "#e8590c"},
]
CHARTS = [
	{"name": "Candidate Pipeline by Stage", "document_type": "Job Applicant", "group_by": "client_stage", "type": "Bar",
	 "filters": [["Job Applicant", "client", "is", "set"]]},
	{"name": "Candidates by Client", "document_type": "Job Applicant", "group_by": "client", "type": "Bar",
	 "filters": [["Job Applicant", "client", "is", "set"]]},
	{"name": "Placements by Recruiter", "document_type": "Placement", "group_by": "recruiter", "type": "Donut",
	 "filters": [["Placement", "status", "=", "Joined"]]},
]


def _upsert(doctype, name, values):
	doc = frappe.get_doc(doctype, name) if frappe.db.exists(doctype, name) else frappe.new_doc(doctype)
	doc.update(values)
	doc.flags.ignore_permissions = True
	doc.save() if not doc.is_new() else doc.insert()
	return doc


def create_dashboard_elements():
	for c in NUMBER_CARDS:
		values = {
			"label": c["name"],
			"type": "Document Type",
			"document_type": c["document_type"],
			"function": c["function"],
			"filters_json": json.dumps(c["filters"]),
			"is_public": 1,
			"show_percentage_stats": 0,
			"color": c["color"],
			"module": MODULE,
		}
		if c.get("based_on"):
			values["aggregate_function_based_on"] = c["based_on"]
		_upsert("Number Card", c["name"], values)
	for c in CHARTS:
		_upsert(
			"Dashboard Chart",
			c["name"],
			{
				"chart_name": c["name"],
				"chart_type": "Group By",
				"document_type": c["document_type"],
				"group_by_type": "Count",
				"group_by_based_on": c["group_by"],
				"type": c["type"],
				"filters_json": json.dumps(c["filters"]),
				"is_public": 1,
				"timeseries": 0,
				"number_of_groups": 0,
				"module": MODULE,
			},
		)


# ---------------------------------------------------------------- workspace, sidebar, desktop icon
SHORTCUTS = [
	("Clients", "DocType", "Customer", "#228be6"),
	("Job Openings", "DocType", "Job Opening", "#228be6"),
	("Candidates", "DocType", "Job Applicant", "#7048e8"),
	("Interviews", "DocType", "Interview", "#7048e8"),
	("Job Offers", "DocType", "Job Offer", "#e8590c"),
	("Placements", "DocType", "Placement", "#2f9e44"),
	("Recruiter Performance", "Report", "Recruiter Performance", "#2f9e44"),
	("Client Recruitment Summary", "Report", "Client Recruitment Summary", "#2f9e44"),
]


def _block(i, btype, data):
	return {"id": f"meptor{i:04d}", "type": btype, "data": data}


def create_workspace():
	blocks, i = [], 0

	def add(btype, data):
		nonlocal i
		i += 1
		blocks.append(_block(i, btype, data))

	add("header", {"text": '<span class="h4"><b>Meptor Recruitment – multi-client pipeline</b></span>', "col": 12})
	for c in NUMBER_CARDS:
		add("number_card", {"number_card_name": c["name"], "col": 3})
	add("header", {"text": '<span class="h4"><b>Quick access</b></span>', "col": 12})
	for s in SHORTCUTS:
		add("shortcut", {"shortcut_name": s[0], "col": 3})
	add("chart", {"chart_name": "Candidate Pipeline by Stage", "col": 12})
	add("chart", {"chart_name": "Candidates by Client", "col": 6})
	add("chart", {"chart_name": "Placements by Recruiter", "col": 6})

	values = {
		"label": "Meptor Recruitment",
		"title": "Meptor Recruitment",
		"module": MODULE,
		"public": 1,
		"icon": "briefcase",
		"type": "Workspace",
		"content": json.dumps(blocks),
		"number_cards": [{"number_card_name": c["name"], "label": c["name"]} for c in NUMBER_CARDS],
		"charts": [{"chart_name": c["name"], "label": c["name"]} for c in CHARTS],
		"shortcuts": [
			{"label": s[0], "type": s[1], "link_to": s[2], "color": s[3], "doc_view": "List" if s[1] == "DocType" else ""}
			for s in SHORTCUTS
		],
	}
	_upsert("Workspace", "Meptor Recruitment", values)

	# The module sidebar ships as a standard file: meptor_recruitment/sidebar/meptor_recruitment/meptor_recruitment.json
