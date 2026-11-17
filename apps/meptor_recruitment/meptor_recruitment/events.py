"""Keeps `client` / `recruiter` consistent along the chain
Job Requisition -> Job Opening -> Job Applicant -> Interview / Job Offer.
The Job Opening is the source of truth; downstream documents copy from it."""

import frappe


def _opening_values(job_opening: str | None) -> dict:
	if not job_opening:
		return {}
	return frappe.db.get_value("Job Opening", job_opening, ["client", "recruiter"], as_dict=True) or {}


def job_opening_validate(doc, method=None):
	if not doc.get("client") and doc.get("job_requisition"):
		doc.client = frappe.db.get_value("Job Requisition", doc.job_requisition, "client")


def job_applicant_validate(doc, method=None):
	vals = _opening_values(doc.get("job_title"))
	if vals.get("client"):
		doc.client = vals.client
	if not doc.get("recruiter") and vals.get("recruiter"):
		doc.recruiter = vals.recruiter
	if not doc.get("client_stage"):
		doc.client_stage = "Sourced"


def _from_applicant(doc):
	if not doc.get("job_applicant"):
		return
	client, recruiter = frappe.db.get_value("Job Applicant", doc.job_applicant, ["client", "recruiter"]) or (None, None)
	doc.client = client
	doc.recruiter = recruiter


def interview_validate(doc, method=None):
	_from_applicant(doc)


def job_offer_validate(doc, method=None):
	_from_applicant(doc)
