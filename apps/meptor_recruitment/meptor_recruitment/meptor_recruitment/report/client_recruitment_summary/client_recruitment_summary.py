from collections import defaultdict

import frappe
from frappe import _
from frappe.utils import date_diff, flt

from meptor_recruitment.meptor_recruitment.report.funnel import FUNNEL_COLUMNS, funnel, load, pct


def execute(filters=None):
	filters = frappe._dict(filters or {})
	applicants, interviews, placements = load(filters)

	op_filters = {"client": filters.client or ["is", "set"]}
	if filters.get("recruiter"):
		op_filters["recruiter"] = filters.recruiter
	openings = frappe.get_list(
		"Job Opening",
		filters=op_filters,
		fields=["name", "client", "status", "planned_vacancies", "posted_on"],
		limit_page_length=0,
	)
	op_by_client = defaultdict(list)
	for o in openings:
		op_by_client[o.client].append(o)
	posted = {o.name: o.posted_on for o in openings}

	by_client = defaultdict(list)
	for a in applicants:
		by_client[a.client].append(a)

	data = []
	for client in sorted(set(by_client) | set(op_by_client)):
		apps = by_client.get(client, [])
		ids = {a.name for a in apps}
		pls = [p for p in placements if p.job_applicant in ids]
		row = funnel(apps, interviews, pls)
		ops = op_by_client.get(client, [])
		vacancies = sum(int(o.planned_vacancies or 1) for o in ops)
		days = [
			date_diff(p.joining_date, posted[p.job_opening])
			for p in pls
			if p.status == "Joined" and p.joining_date and posted.get(p.job_opening)
		]
		row.update(
			{
				"client": client,
				"openings": len(ops),
				"open_openings": sum(1 for o in ops if o.status == "Open"),
				"vacancies": vacancies,
				"fill_rate": pct(row["joined"], vacancies),
				"avg_days_to_join": round(sum(days) / len(days), 1) if days else None,
			}
		)
		data.append(row)
	data.sort(key=lambda r: -flt(r["revenue"]))

	columns = [
		{"fieldname": "client", "label": _("Client"), "fieldtype": "Link", "options": "Customer", "width": 230},
		{"fieldname": "openings", "label": _("Openings"), "fieldtype": "Int", "width": 85},
		{"fieldname": "open_openings", "label": _("Still Open"), "fieldtype": "Int", "width": 85},
		{"fieldname": "vacancies", "label": _("Positions"), "fieldtype": "Int", "width": 85},
		*FUNNEL_COLUMNS,
		{"fieldname": "fill_rate", "label": _("Fill Rate %"), "fieldtype": "Percent", "width": 100},
		{"fieldname": "avg_days_to_join", "label": _("Avg Days Opening→Join"), "fieldtype": "Float", "width": 150},
	]

	chart = {
		"data": {
			"labels": [r["client"] for r in data],
			"datasets": [{"name": _("Placement Revenue"), "values": [r["revenue"] for r in data]}],
		},
		"type": "bar",
		"fieldtype": "Currency",
		"colors": ["#2f9e44"],
	}
	return columns, data, None, chart
