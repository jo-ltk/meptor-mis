import frappe
from frappe import _
from frappe.model.document import Document


class MeptorJobRequirement(Document):
	def validate(self):
		cat = frappe.db.get_value("CRM Lead", self.employer_lead, "lead_category")
		if cat and cat != "Employer":
			frappe.throw(_("Job requirements can only be linked to Employer leads."))
		if not self.recruiter:
			self.recruiter = frappe.db.get_value("CRM Lead", self.employer_lead, "lead_owner")
		if self.positions_filled and self.positions_filled >= (self.no_of_positions or 0) and self.status == "Open":
			self.status = "Filled"
