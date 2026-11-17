from frappe import _

from meptor_mis.mis import engine, periods


def execute(filters=None):
	filters = filters or {}
	frm, to = filters.get("from_date"), filters.get("to_date")
	if not (frm and to):
		frm, to = periods.week_range()
	rows = engine.weekly_rows(frm, to, filters.get("data_set"), filters.get("lead_owner"), filters.get("campaign"))
	columns = [
		{"fieldname": "metric", "label": _("Metric"), "fieldtype": "Data", "width": 430},
		{"fieldname": "google", "label": _("Google Ads"), "fieldtype": "Float", "precision": 2, "width": 110},
		{"fieldname": "meta", "label": _("Meta Ads"), "fieldtype": "Float", "precision": 2, "width": 110},
		{"fieldname": "other", "label": _("Other Sources"), "fieldtype": "Float", "precision": 2, "width": 110},
		{"fieldname": "total", "label": _("Total"), "fieldtype": "Float", "precision": 2, "width": 120},
		{"fieldname": "details", "label": _("Details"), "fieldtype": "Data", "width": 600},
	]
	ds = filters.get("data_set") or engine.default_data_set()
	message = _("Week {0} · Data set: {1} · Milestones are counted in the week they were first reached.").format(periods.label(frm, to), ds)
	return columns, rows, message, chart(rows)


def chart(rows):
	pick = [r for r in rows if r.get("section", "").startswith(("A.", "B.", "C.")) and r.get("metric") in (_("Total enquiries"), "Contacted")]
	if not pick:
		return None
	group = {"A": _("Candidates"), "B": _("Employers"), "C": _("HR services")}
	labels = [f"{group[r['section'][:1]]}: {_('new') if r['metric'] == _('Total enquiries') else _('contacted')}" for r in pick]
	return {
		"data": {
			"labels": labels,
			"datasets": [
				{"name": "Google Ads", "values": [r.get("google") or 0 for r in pick]},
				{"name": "Meta Ads", "values": [r.get("meta") or 0 for r in pick]},
				{"name": "Other", "values": [r.get("other") or 0 for r in pick]},
			],
		},
		"type": "bar",
		"barOptions": {"stacked": 1},
	}
