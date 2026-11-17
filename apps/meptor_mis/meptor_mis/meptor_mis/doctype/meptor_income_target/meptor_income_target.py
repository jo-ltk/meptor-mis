import frappe
from frappe import _
from frappe.model.document import Document
from frappe.utils import get_first_day


class MeptorIncomeTarget(Document):
	def validate(self):
		self.target_month = get_first_day(self.target_month)
		dup = frappe.db.exists(
			"Meptor Income Target",
			{
				"target_month": self.target_month,
				"income_stream": self.income_stream,
				"currency": self.currency,
				"assigned_to": self.assigned_to or ("is", "not set"),
				"is_demo": self.is_demo or 0,
				"name": ("!=", self.name),
			},
		)
		if dup:
			frappe.throw(_("A target for this month, stream, currency and owner already exists: {0}").format(dup))
