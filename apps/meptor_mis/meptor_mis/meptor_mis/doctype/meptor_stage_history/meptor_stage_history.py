import frappe
from frappe import _
from frappe.model.document import Document


class MeptorStageHistory(Document):
	"""Append-only: rows are created by meptor_mis.lead_events and can never be edited."""

	def validate(self):
		if not self.is_new():
			frappe.throw(_("Stage history is append-only and cannot be modified."), frappe.PermissionError)
