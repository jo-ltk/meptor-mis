from frappe import _
from frappe.utils import flt

from meptor_mis import pipeline as P
from meptor_mis.mis import engine


def execute(filters=None):
	f = filters or {}
	frm, to = f.get("from_date"), f.get("to_date")
	m = engine.MISData(f.get("data_set"))
	camp = {c.name: c for c in m.campaigns}
	cats = [f["lead_category"]] if f.get("lead_category") else list(P.CATEGORIES)
	data = []
	for k in sorted({l.campaign or "" for l in m.leads}):
		c = camp.get(k)
		pred = lambda l, k=k: (l.campaign or "") == k and l.lead_category in cats
		leads = m.leads_of(pred=pred)
		if not leads:
			continue
		plat = c.platform if c else leads[0].platform
		if f.get("platform") and plat != f["platform"]:
			continue
		enq = len(m.enquiries(frm, to, pred=pred))
		contacted = sum(len(m.reached(frm, to, cat, "Contacted", pred=pred)) for cat in cats)
		data.append(
			{
				"campaign": k or _("(No campaign)"),
				"platform": plat,
				"lead_category": (c and c.lead_category) or "",
				"status": c.status if c else "",
				"enquiries": enq,
				"contacted": contacted,
				"contact_rate": engine.pct(contacted, enq),
				"conversions": sum(len(m.reached(frm, to, cat, P.WON[cat], pred=pred)) for cat in cats),
				"lost": len(m.entered(frm, to, engine.LOST, pred=pred)),
				"open_pipeline": len(m.open_leads(pred=pred)),
				"currency": c.currency if c else "",
				"spend": flt(c.spend) if c else None,
				"cost_per_lead": (flt(c.spend) / len(leads)) if c and c.spend else None,
			}
		)
	columns = [
		{"fieldname": "campaign", "label": _("Campaign"), "fieldtype": "Data", "width": 230},
		{"fieldname": "platform", "label": _("Platform"), "fieldtype": "Data", "width": 100},
		{"fieldname": "lead_category", "label": _("Category"), "fieldtype": "Data", "width": 100},
		{"fieldname": "status", "label": _("Status"), "fieldtype": "Data", "width": 80},
		{"fieldname": "enquiries", "label": _("Enquiries"), "fieldtype": "Int", "width": 90},
		{"fieldname": "contacted", "label": _("Contacted"), "fieldtype": "Int", "width": 90},
		{"fieldname": "contact_rate", "label": _("Contacted / Enquiries %"), "fieldtype": "Percent", "width": 120},
		{"fieldname": "conversions", "label": _("Conversions"), "fieldtype": "Int", "width": 100},
		{"fieldname": "lost", "label": _("Lost"), "fieldtype": "Int", "width": 70},
		{"fieldname": "open_pipeline", "label": _("Open Now"), "fieldtype": "Int", "width": 90},
		{"fieldname": "currency", "label": _("Currency"), "fieldtype": "Data", "width": 70},
		{"fieldname": "spend", "label": _("Spend to Date"), "fieldtype": "Float", "precision": 0, "width": 110},
		{"fieldname": "cost_per_lead", "label": _("Cost / Lead (to date)"), "fieldtype": "Float", "precision": 0, "width": 120},
	]
	chart = {
		"data": {
			"labels": [d["campaign"] for d in data],
			"datasets": [
				{"name": _("Enquiries"), "values": [d["enquiries"] for d in data]},
				{"name": _("Conversions"), "values": [d["conversions"] for d in data]},
			],
		},
		"type": "bar",
	}
	return columns, data, None, chart
