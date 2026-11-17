import frappe
from frappe import _
from frappe.model.document import Document


class MeptorIntegrationLog(Document):
	def validate(self):
		if not self.is_new():
			frappe.throw(_("Integration logs cannot be modified."), frappe.PermissionError)
