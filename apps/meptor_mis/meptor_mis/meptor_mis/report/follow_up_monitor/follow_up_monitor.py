from frappe import _
from frappe.utils import date_diff, getdate, nowdate

from meptor_mis.mis import engine

ISSUES = {
	"overdue": "Overdue follow-up",
	"due": "Follow-up due",
	"no_contact": "Without contact",
	"pending_proposals": "Pending proposal",
	"pending_agreements": "Pending agreement",
	"interviews_awaiting": "Interview awaiting feedback",
	"stale_assignments": "Assignment without update",
}


def execute(filters=None):
	f = filters or {}
	frm, to = f.get("from_date") or nowdate(), f.get("to_date") or nowdate()
	m = engine.MISData(f.get("data_set"), f.get("lead_owner"))
	res = m.followups(frm, to)
	today = getdate(nowdate())
	data = []
	for key, label in ISSUES.items():
		if f.get("issue") and f["issue"] != label:
			continue
		for l in res[key]:
			data.append(
				{
					"issue": label,
					"lead": l.name,
					"lead_name": l.lead_name,
					"lead_category": l.lead_category,
					"platform": l.platform,
					"status": l.status,
					"owner_name": engine.full_name(l.lead_owner),
					"next_follow_up": l.next_follow_up,
					"last_contacted_on": l.last_contacted_on,
					"days": date_diff(today, l.next_follow_up) if key == "overdue" else date_diff(today, l.status_changed_on or l.creation),
					"remarks": l.remarks,
				}
			)
	columns = [
		{"fieldname": "issue", "label": _("Issue"), "fieldtype": "Data", "width": 190},
		{"fieldname": "lead", "label": _("Lead"), "fieldtype": "Link", "options": "CRM Lead", "width": 140},
		{"fieldname": "lead_name", "label": _("Name"), "fieldtype": "Data", "width": 170},
		{"fieldname": "lead_category", "label": _("Category"), "fieldtype": "Data", "width": 100},
		{"fieldname": "platform", "label": _("Source"), "fieldtype": "Data", "width": 100},
		{"fieldname": "status", "label": _("Status"), "fieldtype": "Data", "width": 140},
		{"fieldname": "owner_name", "label": _("Assigned To"), "fieldtype": "Data", "width": 140},
		{"fieldname": "next_follow_up", "label": _("Next Follow-up"), "fieldtype": "Date", "width": 110},
		{"fieldname": "last_contacted_on", "label": _("Last Contacted"), "fieldtype": "Datetime", "width": 150},
		{"fieldname": "days", "label": _("Days Overdue / In Status"), "fieldtype": "Int", "width": 120},
		{"fieldname": "remarks", "label": _("Remarks"), "fieldtype": "Data", "width": 250},
	]
	return columns, data
