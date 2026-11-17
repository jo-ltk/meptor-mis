"""Shared funnel logic for Meptor recruitment reports.
Uses frappe.get_list so every number respects the viewer's permissions / client restrictions."""

import frappe
from frappe.utils import add_days, flt, getdate

SUBMITTED = {"Submitted to Client", "Client Interview", "Offered", "Offer Accepted", "Joined", "Backed Out", "Rejected by Client"}
OFFERED = {"Offered", "Offer Accepted", "Joined", "Backed Out"}


def applicant_filters(filters):
	f = {}
	if filters.get("from_date") and filters.get("to_date"):
		f["creation"] = ["between", [getdate(filters.from_date), add_days(getdate(filters.to_date), 1)]]
	if filters.get("client"):
		f["client"] = filters.client
	if filters.get("recruiter"):
		f["recruiter"] = filters.recruiter
	f["client"] = f.get("client") or ["is", "set"]
	return f


def load(filters):
	applicants = frappe.get_list(
		"Job Applicant",
		filters=applicant_filters(filters),
		fields=["name", "recruiter", "client", "client_stage", "job_title"],
		limit_page_length=0,
	)
	names = [a.name for a in applicants] or ["__none__"]
	interviews = frappe.get_list(
		"Interview",
		filters={"job_applicant": ["in", names], "docstatus": ["<", 2]},
		fields=["job_applicant", "status"],
		limit_page_length=0,
	)
	placements = frappe.get_list(
		"Placement",
		filters={"job_applicant": ["in", names]},
		fields=["job_applicant", "status", "fee_amount", "joining_date", "job_opening"],
		limit_page_length=0,
	)
	return applicants, interviews, placements


def funnel(applicants, interviews, placements):
	ids = {a.name for a in applicants}
	interviewed = {i.job_applicant for i in interviews if i.job_applicant in ids}
	cleared = {i.job_applicant for i in interviews if i.job_applicant in ids and i.status == "Cleared"}
	joined_pl = [p for p in placements if p.job_applicant in ids and p.status == "Joined"]
	row = {
		"sourced": len(applicants),
		"submitted": sum(1 for a in applicants if a.client_stage in SUBMITTED),
		"interviewed": len(interviewed),
		"cleared": len(cleared),
		"offered": sum(1 for a in applicants if a.client_stage in OFFERED),
		"joined": sum(1 for a in applicants if a.client_stage == "Joined"),
		"backed_out": sum(1 for a in applicants if a.client_stage == "Backed Out"),
		"revenue": sum(flt(p.fee_amount) for p in joined_pl),
	}
	row["submission_rate"] = pct(row["submitted"], row["sourced"])
	row["interview_rate"] = pct(row["interviewed"], row["submitted"])
	row["offer_rate"] = pct(row["offered"], row["interviewed"])
	row["join_rate"] = pct(row["joined"], row["offered"])
	return row


def pct(a, b):
	return round(100.0 * a / b, 1) if b else 0.0


FUNNEL_COLUMNS = [
	{"fieldname": "sourced", "label": "Sourced", "fieldtype": "Int", "width": 90},
	{"fieldname": "submitted", "label": "Submitted to Client", "fieldtype": "Int", "width": 120},
	{"fieldname": "interviewed", "label": "Interviewed", "fieldtype": "Int", "width": 100},
	{"fieldname": "cleared", "label": "Interview Cleared", "fieldtype": "Int", "width": 110},
	{"fieldname": "offered", "label": "Offered", "fieldtype": "Int", "width": 90},
	{"fieldname": "joined", "label": "Joined", "fieldtype": "Int", "width": 80},
	{"fieldname": "backed_out", "label": "Backed Out", "fieldtype": "Int", "width": 95},
	{"fieldname": "submission_rate", "label": "Sourced→Submitted %", "fieldtype": "Percent", "width": 140},
	{"fieldname": "interview_rate", "label": "Submitted→Interview %", "fieldtype": "Percent", "width": 150},
	{"fieldname": "offer_rate", "label": "Interview→Offer %", "fieldtype": "Percent", "width": 130},
	{"fieldname": "join_rate", "label": "Offer→Join %", "fieldtype": "Percent", "width": 110},
	{"fieldname": "revenue", "label": "Placement Revenue", "fieldtype": "Currency", "options": "INR", "width": 140},
]
