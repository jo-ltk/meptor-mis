from frappe import _
from frappe.utils import add_months, getdate

from meptor_mis.mis import engine, periods


def execute(filters=None):
	f = filters or {}
	m = engine.MISData(f.get("data_set"))
	start, end = periods.month_range(f.get("from_date"))[0], getdate(f.get("to_date"))
	data, d = [], start
	while d <= end:
		a, b = periods.month_range(d)
		for cur in m.currencies():
			if f.get("currency") and cur != f["currency"]:
				continue
			for s in engine.STREAMS:
				tgt, col = m.target(a, b, s, cur), m.collected(a, b, s, cur)
				vals = dict(
					target=tgt, collected=col, invoiced=m.invoiced(a, b, s, cur), expected=m.expected(a, b, s, cur),
					proposed=m.proposed(a, b, s, cur), outstanding=m.outstanding(b, s, cur),
				)
				if not any(vals.values()):
					continue
				notes = [t for t in m.targets if getdate(t.target_month) == a and t.income_stream == s and t.currency == cur]
				data.append(
					{
						"month": a.strftime("%b %Y"), "stream": s, "currency": cur, **vals,
						"shortfall": max(tgt - col, 0) if tgt else None,
						"achievement": engine.pct(col, tgt),
						"reason": "; ".join(t.reason_for_shortfall for t in notes if t.reason_for_shortfall),
						"suggestions": "; ".join(t.suggestions for t in notes if t.suggestions),
					}
				)
		d = getdate(add_months(a, 1))
	cols = [
		("month", "Month", "Data", 90), ("stream", "Income Stream", "Data", 120), ("currency", "Currency", "Data", 75),
		("target", "Target", "Float", 110), ("collected", "Collected", "Float", 110), ("achievement", "Achievement %", "Percent", 110),
		("shortfall", "Shortfall", "Float", 110), ("invoiced", "Invoiced", "Float", 110),
		("outstanding", "Pending (month end)", "Float", 130), ("expected", "Expected", "Float", 110),
		("proposed", "Proposed", "Float", 110), ("reason", "Reasons for not achieving target", "Data", 260),
		("suggestions", "Suggestions", "Data", 260),
	]
	columns = [
		{"fieldname": a, "label": _(b), "fieldtype": c, "width": w, **({"precision": 0} if c == "Float" else {})}
		for a, b, c, w in cols
	]
	return columns, data
