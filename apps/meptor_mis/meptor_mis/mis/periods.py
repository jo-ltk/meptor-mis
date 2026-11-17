"""Reporting periods. All dates are in the site time zone (System Settings, default Asia/Kolkata)."""

from datetime import date, timedelta

import frappe
from frappe.utils import add_months, get_first_day, get_last_day, getdate, nowdate

DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


def settings():
	return frappe.get_cached_doc("Meptor MIS Settings")


def week_range(d=None, start_day=None):
	"""7-day reporting week containing d (week start configurable, default Monday)."""
	d = getdate(d or nowdate())
	start_idx = DAYS.index(start_day or settings().week_start_day or "Monday")
	start = d - timedelta(days=(d.weekday() - start_idx) % 7)
	return start, start + timedelta(days=6)


def previous_week(d=None):
	start, _ = week_range(d)
	return week_range(start - timedelta(days=1))


def month_range(d=None):
	d = getdate(d or nowdate())
	return get_first_day(d), get_last_day(d)


def previous_month(d=None):
	return month_range(add_months(get_first_day(getdate(d or nowdate())), -1))


def fiscal_year_start(d=None):
	d = getdate(d or nowdate())
	m = 4 if (settings().fiscal_year_start_month or "April") == "April" else 1
	return date(d.year if d.month >= m else d.year - 1, m, 1)


def quarter_range(d=None):
	"""Quarter of the financial year containing d (Apr-Jun, Jul-Sep, ... for an April FY)."""
	d = getdate(d or nowdate())
	fy = fiscal_year_start(d)
	months = (d.year - fy.year) * 12 + d.month - fy.month
	start = add_months(fy, (months // 3) * 3)
	return getdate(start), get_last_day(add_months(start, 2))


def label(frm, to):
	frm, to = getdate(frm), getdate(to)
	return f"{frm.strftime('%d %b %Y')} – {to.strftime('%d %b %Y')}"
