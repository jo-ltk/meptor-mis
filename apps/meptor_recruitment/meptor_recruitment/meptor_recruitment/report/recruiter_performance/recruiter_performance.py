from collections import defaultdict

import frappe
from frappe import _

from meptor_recruitment.meptor_recruitment.report.funnel import FUNNEL_COLUMNS, funnel, load


def execute(filters=None):
	filters = frappe._dict(filters or {})
	applicants, interviews, placements = load(filters)

	by_rec = defaultdict(list)
	for a in applicants:
		by_rec[a.recruiter or ""].append(a)

	data = []
	for rec, apps in by_rec.items():
		ids = {a.name for a in apps}
		row = funnel(apps, interviews, [p for p in placements if p.job_applicant in ids])
		row["recruiter"] = rec
		row["recruiter_name"] = frappe.db.get_value("User", rec, "full_name") if rec else _("(Unassigned)")
		row["clients"] = len({a.client for a in apps})
		row["openings"] = len({a.job_title for a in apps if a.job_title})
		data.append(row)
	data.sort(key=lambda r: (-r["joined"], -r["sourced"]))

	columns = [
		{"fieldname": "recruiter", "label": _("Recruiter"), "fieldtype": "Link", "options": "User", "width": 200},
		{"fieldname": "recruiter_name", "label": _("Name"), "fieldtype": "Data", "width": 150},
		{"fieldname": "clients", "label": _("Clients"), "fieldtype": "Int", "width": 75},
		{"fieldname": "openings", "label": _("Openings Worked"), "fieldtype": "Int", "width": 115},
		*FUNNEL_COLUMNS,
	]

	chart = {
		"data": {
			"labels": [r["recruiter_name"] for r in data],
			"datasets": [
				{"name": _("Sourced"), "values": [r["sourced"] for r in data]},
				{"name": _("Submitted"), "values": [r["submitted"] for r in data]},
				{"name": _("Interviewed"), "values": [r["interviewed"] for r in data]},
				{"name": _("Offered"), "values": [r["offered"] for r in data]},
				{"name": _("Joined"), "values": [r["joined"] for r in data]},
			],
		},
		"type": "bar",
	}

	total = funnel(applicants, interviews, placements)
	summary = [
		{"label": _("Candidates Sourced"), "value": total["sourced"], "datatype": "Int", "indicator": "blue"},
		{"label": _("Submitted to Clients"), "value": total["submitted"], "datatype": "Int", "indicator": "blue"},
		{"label": _("Placements (Joined)"), "value": total["joined"], "datatype": "Int", "indicator": "green"},
		{"label": _("Offer→Join %"), "value": total["join_rate"], "datatype": "Percent", "indicator": "orange"},
		{"label": _("Placement Revenue"), "value": total["revenue"], "datatype": "Currency", "currency": "INR", "indicator": "green"},
	]
	return columns, data, None, chart, summary
