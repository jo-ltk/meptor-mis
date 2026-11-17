"""Weekly / Monthly MIS Review documents: frozen snapshot of the figures + management narrative,
printable to PDF (print format "Meptor MIS Review") and downloadable as Excel."""

import json

import frappe
from frappe import _
from frappe.utils import escape_html, flt, getdate, now_datetime

from meptor_mis.mis import engine, periods

WEEKLY_COLS = [("metric", "Metric"), ("google", "Google Ads"), ("meta", "Meta Ads"), ("other", "Other"), ("total", "Total"), ("details", "Details")]
MONTHLY_COLS = [("metric", "Metric"), ("current", "Current Month"), ("previous", "Previous Month"), ("change", "MoM Change"),
                ("change_pct", "MoM %"), ("qtd", "Quarter to Date"), ("ytd", "FY YTD"), ("details", "Notes")]


def build_snapshot(report_type, from_date, to_date, data_set):
	if report_type == "Weekly":
		rows = engine.weekly_rows(from_date, to_date, data_set)
		cols = WEEKLY_COLS
		subtitle = periods.label(from_date, to_date)
	else:
		rows, P4 = engine.monthly_rows(from_date, data_set)
		cols = MONTHLY_COLS
		subtitle = getdate(from_date).strftime("%B %Y")
	return {"report_type": report_type, "subtitle": subtitle, "data_set": data_set, "columns": cols,
	        "rows": rows, "generated_on": str(now_datetime())}


@frappe.whitelist()
def create_review(report_type, from_date, to_date=None, data_set=None):
	frappe.has_permission("Meptor MIS Review", "create", throw=True)
	data_set = data_set or engine.default_data_set()
	if report_type == "Weekly":
		frm, to = periods.week_range(from_date) if not to_date else (getdate(from_date), getdate(to_date))
	else:
		frm, to = periods.month_range(from_date)
	name = frappe.db.get_value("Meptor MIS Review", {"report_type": report_type, "from_date": frm, "data_set": data_set})
	doc = frappe.get_doc("Meptor MIS Review", name) if name else frappe.new_doc("Meptor MIS Review")
	doc.update({"report_type": report_type, "from_date": frm, "to_date": to, "data_set": data_set})
	refresh(doc)
	doc.save()
	return doc.name


def refresh(doc):
	snap = build_snapshot(doc.report_type, doc.from_date, doc.to_date, doc.data_set)
	doc.snapshot_json = json.dumps(snap, default=str)
	doc.generated_on = now_datetime()
	tag = "" if doc.data_set == "Live" else f" [{doc.data_set.upper()}]"
	doc.title = f"{doc.report_type} MIS – {snap['subtitle']}{tag}"


@frappe.whitelist()
def refresh_review(name):
	doc = frappe.get_doc("Meptor MIS Review", name)
	doc.check_permission("write")
	if doc.status == "Final":
		frappe.throw(_("Final reviews are frozen. Change the status to Draft to refresh the figures."))
	refresh(doc)
	doc.save()
	return doc.name


def _fmt(v, fmt):
	if v is None or v == "":
		return ""
	if isinstance(v, (int, float)):
		if fmt == "Percent":
			return f"{v:,.1f}%"
		if fmt == "Currency" or (isinstance(v, float) and v != int(v)):
			return f"{v:,.2f}"
		return f"{int(v):,}"
	return escape_html(str(v))


def snapshot_html(snapshot_json):
	"""Render a snapshot as an HTML table (used by the form view and the print format)."""
	if not snapshot_json:
		return "<p>No figures generated yet.</p>"
	snap = json.loads(snapshot_json) if isinstance(snapshot_json, str) else snapshot_json
	cols = snap["columns"]
	out = [
		'<div class="mis-snapshot">',
		f"<p><b>{escape_html(snap['report_type'])} MIS – {escape_html(snap['subtitle'])}</b> · Data set: "
		f"<b>{escape_html(snap['data_set'])}</b> · generated {escape_html(snap['generated_on'][:16])}</p>",
	]
	if snap["data_set"] != "Live":
		out.append('<p style="color:#c92a2a"><b>DEMO / TEST DATA – synthetic records, not Meptor business figures.</b></p>')
	out.append('<table class="table table-bordered table-condensed" style="font-size:11px;width:100%">')
	out.append("<thead><tr>" + "".join(f"<th>{escape_html(label)}</th>" for _k, label in cols) + "</tr></thead><tbody>")
	for r in snap["rows"]:
		if r.get("is_header"):
			out.append(f'<tr style="background:#f1f3f5"><td colspan="{len(cols)}"><b>{escape_html(r["metric"])}</b></td></tr>')
			continue
		cells = []
		for k, _label in cols:
			v = r.get(k)
			style = ""
			if k == "metric":
				style = f' style="padding-left:{6 + 12 * (r.get("indent") or 0)}px"'
			elif k != "details":
				style = ' style="text-align:right"'
			cells.append(f"<td{style}>{_fmt(v, r.get('fmt') if k not in ('change_pct',) else 'Percent')}</td>")
		out.append("<tr>" + "".join(cells) + "</tr>")
	out.append("</tbody></table></div>")
	return "".join(out)


@frappe.whitelist()
def get_snapshot_html(name):
	doc = frappe.get_doc("Meptor MIS Review", name)
	doc.check_permission("read")
	return snapshot_html(doc.snapshot_json)


@frappe.whitelist()
def download_xlsx(name):
	from frappe.utils.xlsxutils import make_xlsx

	doc = frappe.get_doc("Meptor MIS Review", name)
	doc.check_permission("read")
	snap = json.loads(doc.snapshot_json or "{}")
	if not snap:
		frappe.throw(_("Generate the figures first."))
	data = [[doc.title], [f"Data set: {doc.data_set}", f"Generated: {snap['generated_on'][:16]}"], []]
	data.append([label for _k, label in snap["columns"]])
	for r in snap["rows"]:
		if r.get("is_header"):
			data.append([r["metric"]])
			continue
		row = []
		for k, _label in snap["columns"]:
			v = r.get(k)
			row.append(("    " * (r.get("indent") or 0)) + str(v) if k == "metric" else (flt(v, 2) if isinstance(v, (int, float)) else (v or "")))
		data.append(row)
	data.append([])
	for field, label in (
		("recruitment_shortfall_reasons", "Recruitment – reasons for not achieving the target"),
		("recruitment_suggestions", "Recruitment – suggestions for facing the barrier"),
		("consultant_feedback", "Other HR Services – feedback from the consultants"),
		("hr_improvement_suggestions", "Other HR Services – anything to improve, suggestions"),
		("improvements_needed", "Improvements needed"),
		("recommendations", "Recommendations and improvement actions"),
	):
		if doc.get(field):
			data.append([label, doc.get(field)])
	xlsx = make_xlsx(data, doc.report_type + " MIS")
	frappe.response["filename"] = f"{doc.name}.xlsx"
	frappe.response["filecontent"] = xlsx.getvalue()
	frappe.response["type"] = "binary"


def meptor_snapshot_html(snapshot_json):
	"""Jinja helper for the print format."""
	return snapshot_html(snapshot_json)
