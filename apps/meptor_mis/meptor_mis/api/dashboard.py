"""Data for the Meptor MIS home dashboard (workspace Custom HTML Block "Meptor Dashboard").

Every figure comes from the existing MIS engine (meptor_mis.mis.engine.MISData), so the dashboard
always agrees with the Weekly / Monthly MIS reports. Nothing here changes business calculations.
"""

import frappe
from frappe import _
from frappe.utils import add_days, getdate, now_datetime, nowdate

from meptor_mis import pipeline as P
from meptor_mis.mis import engine, periods

PERIODS = {
	"week": lambda: periods.week_range(),
	"month": lambda: periods.month_range(),
}


def _lead_row(l, today):
	d = getdate(l.next_follow_up) if l.next_follow_up else None
	return {
		"name": l.name,
		"title": l.organization if l.lead_category != P.CANDIDATE and l.organization else l.lead_name,
		"person": l.lead_name,
		"category": l.lead_category,
		"status": l.status,
		"owner": engine.full_name(l.lead_owner) if l.lead_owner else None,
		"next_follow_up": str(d) if d else None,
		"days_overdue": (today - d).days if d and d < today else 0,
		"last_contacted_on": str(l.last_contacted_on) if l.last_contacted_on else None,
		"remarks": l.remarks,
	}


@frappe.whitelist()
def get_summary(period: str = "month", data_set: str | None = None):
	frappe.has_permission("CRM Lead", "read", throw=True)
	frm, to = PERIODS.get(period, PERIODS["month"])()
	m = engine.MISData(data_set or None)
	today = getdate(nowdate())

	cats = {c: len(m.enquiries(frm, to, c)) for c in P.CATEGORIES}
	platforms = {p: len(m.enquiries(frm, to, None, p)) for p in ("Google Ads", "Meta Ads", "Other")}
	joined = len(m.reached(frm, to, P.CANDIDATE, P.WON[P.CANDIDATE]))

	open_ = [l for l in m.followable_leads() if l.next_follow_up]  # same rule as the reports: not Won/Lost
	due_today = [l for l in open_ if getdate(l.next_follow_up) == today]
	overdue = sorted((l for l in open_ if getdate(l.next_follow_up) < today), key=lambda l: getdate(l.next_follow_up))
	upcoming = [l for l in open_ if today < getdate(l.next_follow_up) <= add_days(today, 7)]

	income = []
	base = m.s.base_currency or "INR"
	for cur in sorted(m.currencies(), key=lambda c: (c != base, c)):  # reporting currency first
		collected = m.collected(frm, to, None, cur)
		month = periods.month_range()
		target = m.target(month[0], month[1], None, cur)
		mtd = m.collected(month[0], min(month[1], today), None, cur)
		income.append({"currency": cur, "collected": collected, "month_target": target, "month_collected": mtd,
		               "achievement": engine.pct(mtd, target)})

	funnel = [{"stage": s, "count": len(m.reached(frm, to, P.CANDIDATE, s))} for s in P.PIPELINES[P.CANDIDATE]]

	demo = engine.demo_flag(m.data_set)
	hist_filters = {} if demo is None else {"is_demo": demo}
	recent = frappe.get_all(
		"Meptor Stage History", filters=hist_filters, order_by="changed_on desc", limit_page_length=8,
		fields=["lead", "lead_name", "lead_category", "from_status", "to_status", "changed_by", "changed_on"],
	)
	for r in recent:
		r.changed_by = engine.full_name(r.changed_by)
		r.changed_on = str(r.changed_on)

	fu_list = [_lead_row(l, today) for l in (due_today + overdue)[:10]]
	if fu_list and frappe.has_permission("CRM Lead", "read"):
		phones = dict(frappe.get_all("CRM Lead", filters={"name": ["in", [r["name"] for r in fu_list]]},
		                             fields=["name", "mobile_no"], as_list=True))
		for r in fu_list:
			r["mobile_no"] = phones.get(r["name"])

	live_count = frappe.db.count("CRM Lead", {"is_demo": 0})
	return {
		"period": period, "from_date": str(frm), "to_date": str(to), "period_label": periods.label(frm, to),
		"data_set": m.data_set, "live_lead_count": live_count,
		"enquiries": {"total": sum(cats.values()), "candidate": cats[P.CANDIDATE], "employer": cats[P.EMPLOYER],
		              "hr_service": cats[P.HR_SERVICE]},
		"platforms": platforms,
		"joined": joined,
		"follow_ups": {
			"due_today": len(due_today), "overdue": len(overdue), "upcoming": len(upcoming),
			"list": fu_list,
		},
		"income": income,
		"funnel": funnel,
		"recent": recent,
	}


def _writable_lead(lead):
	doc = frappe.get_doc("CRM Lead", lead)
	doc.check_permission("write")
	return doc


def _close_follow_up_tasks(lead):
	for name in frappe.get_all("CRM Task", pluck="name", filters={
		"reference_doctype": "CRM Lead", "reference_docname": lead,
		"status": ["not in", ["Done", "Canceled"]], "title": ["like", "Follow-up:%"]}):
		frappe.db.set_value("CRM Task", name, "status", "Done")


def _note(doc, text):
	if text:
		doc.add_comment("Comment", text=frappe.utils.escape_html(text))


@frappe.whitelist(methods=["POST"])
def complete_follow_up(lead: str, note: str | None = None, next_follow_up: str | None = None):
	"""Mark today's follow-up as done: records the contact time, optional note, and the next date (if any)."""
	doc = _writable_lead(lead)
	_close_follow_up_tasks(lead)
	doc.last_contacted_on = now_datetime()
	doc.next_follow_up = getdate(next_follow_up) if next_follow_up else None
	doc.save()
	_note(doc, note and _("Follow-up completed: {0}").format(note))
	return {"follow_up_status": doc.follow_up_status, "next_follow_up": str(doc.next_follow_up or "")}


@frappe.whitelist(methods=["POST"])
def reschedule_follow_up(lead: str, next_follow_up: str, note: str | None = None):
	if not next_follow_up:
		frappe.throw(_("Please choose the new follow-up date."))
	if getdate(next_follow_up) < getdate(nowdate()):
		frappe.throw(_("The new follow-up date cannot be in the past."))
	doc = _writable_lead(lead)
	doc.next_follow_up = getdate(next_follow_up)
	doc.save()
	_note(doc, note and _("Follow-up rescheduled: {0}").format(note))
	return {"follow_up_status": doc.follow_up_status, "next_follow_up": str(doc.next_follow_up)}
