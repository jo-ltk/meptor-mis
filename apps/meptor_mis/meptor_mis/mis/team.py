"""Shared logic for the Recruiter and Consultant performance reports."""

from frappe import _
from frappe.utils import getdate

from meptor_mis import pipeline as P
from meptor_mis.mis import engine

PREFIX = {P.CANDIDATE: "Cand", P.EMPLOYER: "Emp", P.HR_SERVICE: "HR"}


def _key(category, status):
	return f"{PREFIX[category].lower()}_{status.lower().replace(' ', '_').replace('-', '_')}"


def execute(filters, categories, team_label):
	f = filters or {}
	frm, to = getdate(f.get("from_date")), getdate(f.get("to_date"))
	m = engine.MISData(f.get("data_set"))
	fu = m.followups(frm, to)
	streams = ("HR Services",) if P.HR_SERVICE in categories else ("Candidate", "Employer")
	in_team = lambda l: l.lead_category in categories
	data = []
	for u in m.owners(categories):
		mine = lambda l, u=u: l.lead_owner == u and in_team(l)
		row = {
			"user": u,
			"name": engine.full_name(u),
			"new_leads": len(m.enquiries(frm, to, pred=mine)),
			"contacted": sum(len(m.reached(frm, to, c, "Contacted", pred=mine)) for c in categories),
		}
		for c in categories:
			for _label, status in P.SHEET_ROWS[c][1:]:
				row[_key(c, status)] = len(m.reached(frm, to, c, status, pred=mine))
		row["lost"] = len(m.entered(frm, to, engine.LOST, pred=mine))
		row["open"] = len(m.open_leads(pred=mine))
		row["overdue"] = len([l for l in fu["overdue"] if mine(l)])
		row["no_contact"] = len([l for l in fu["no_contact"] if mine(l)])
		income = []
		for cur in m.currencies():
			v = sum(m.collected(frm, to, s, cur, lambda i, u=u: i.owner_user == u) for s in streams)
			if v:
				income.append(f"{cur} {v:,.0f}")
		row["income"] = ", ".join(income)
		data.append(row)

	columns = [
		{"fieldname": "user", "label": _(team_label), "fieldtype": "Link", "options": "User", "width": 190},
		{"fieldname": "name", "label": _("Name"), "fieldtype": "Data", "width": 140},
		{"fieldname": "new_leads", "label": _("New Leads"), "fieldtype": "Int", "width": 90},
		{"fieldname": "contacted", "label": _("Contacted"), "fieldtype": "Int", "width": 90},
	]
	for c in categories:
		for _label, status in P.SHEET_ROWS[c][1:]:
			columns.append({"fieldname": _key(c, status), "label": f"{PREFIX[c]}: {status}", "fieldtype": "Int", "width": 115})
	columns += [
		{"fieldname": "lost", "label": _("Lost"), "fieldtype": "Int", "width": 70},
		{"fieldname": "open", "label": _("Open Workload"), "fieldtype": "Int", "width": 110},
		{"fieldname": "overdue", "label": _("Overdue Follow-ups"), "fieldtype": "Int", "width": 120},
		{"fieldname": "no_contact", "label": _("Without Contact"), "fieldtype": "Int", "width": 110},
		{"fieldname": "income", "label": _("Income Collected"), "fieldtype": "Data", "width": 180},
	]
	won_keys = [_key(c, P.WON[c]) for c in categories]
	chart = {
		"data": {
			"labels": [d["name"] for d in data],
			"datasets": [
				{"name": _("New Leads"), "values": [d["new_leads"] for d in data]},
				{"name": _("Conversions"), "values": [sum(d.get(k, 0) for k in won_keys) for d in data]},
				{"name": _("Open Workload"), "values": [d["open"] for d in data]},
			],
		},
		"type": "bar",
	}
	return columns, data, None, chart
