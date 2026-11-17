"""Scheduled jobs (site time zone)."""

import frappe
from frappe.utils import add_days, getdate, nowdate

from meptor_mis.lead_events import refresh_follow_up_statuses
from meptor_mis.mis import periods, review


def generate_scheduled_reviews():
	"""07:00 daily: refresh follow-up statuses; on the week-start day create last week's Weekly MIS
	Review, and on the 1st create last month's Monthly MIS Review (figures from the live database)."""
	refresh_follow_up_statuses()
	s = periods.settings()
	today = getdate(nowdate())
	data_set = s.default_data_set or "Live"
	if s.auto_generate_weekly and periods.DAYS[today.weekday()] == (s.week_start_day or "Monday"):
		frm, to = periods.week_range(add_days(today, -1))
		_create("Weekly", frm, to, data_set)
	if s.auto_generate_monthly and today.day == 1:
		frm, to = periods.month_range(add_days(today, -1))
		_create("Monthly", frm, to, data_set)


def _create(report_type, frm, to, data_set):
	if frappe.db.exists("Meptor MIS Review", {"report_type": report_type, "from_date": frm, "data_set": data_set}):
		return
	try:
		frappe.set_user("Administrator")
		review.create_review(report_type, frm, to, data_set)
		frappe.db.commit()
	except Exception:
		frappe.log_error(title=f"Meptor MIS: could not create {report_type} review for {frm}")
