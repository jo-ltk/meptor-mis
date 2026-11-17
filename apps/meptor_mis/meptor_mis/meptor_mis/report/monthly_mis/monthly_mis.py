from frappe import _
from frappe.utils import nowdate

from meptor_mis.mis import engine, periods


def execute(filters=None):
	filters = filters or {}
	month = filters.get("month") or nowdate()
	rows, P4 = engine.monthly_rows(month, filters.get("data_set"), filters.get("lead_owner"), filters.get("campaign"))
	lab = lambda k: periods.label(*P4[k])
	columns = [
		{"fieldname": "metric", "label": _("Metric"), "fieldtype": "Data", "width": 420},
		{"fieldname": "current", "label": _("Current Month"), "fieldtype": "Float", "precision": 2, "width": 130},
		{"fieldname": "previous", "label": _("Previous Month"), "fieldtype": "Float", "precision": 2, "width": 130},
		{"fieldname": "change", "label": _("MoM Change"), "fieldtype": "Float", "precision": 2, "width": 110},
		{"fieldname": "change_pct", "label": _("MoM %"), "fieldtype": "Percent", "width": 90},
		{"fieldname": "qtd", "label": _("Quarter to Date"), "fieldtype": "Float", "precision": 2, "width": 130},
		{"fieldname": "ytd", "label": _("FY Year to Date"), "fieldtype": "Float", "precision": 2, "width": 130},
		{"fieldname": "details", "label": _("Notes"), "fieldtype": "Data", "width": 500},
	]
	ds = filters.get("data_set") or engine.default_data_set()
	msg = _("Current: {0} · Previous: {1} · Quarter: {2} · FY YTD: {3} · Data set: {4}").format(
		lab("current"), lab("previous"), lab("qtd"), lab("ytd"), ds)
	return columns, rows, msg
