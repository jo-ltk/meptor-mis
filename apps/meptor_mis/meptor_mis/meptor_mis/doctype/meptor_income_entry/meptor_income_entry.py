import frappe
from frappe import _
from frappe.model.document import Document
from frappe.utils import flt


class MeptorIncomeEntry(Document):
	def validate(self):
		for p in self.payments:
			p.currency = self.currency
			if flt(p.amount) <= 0:
				frappe.throw(_("Row {0}: payment amount must be positive.").format(p.idx))
		self.amount_received = sum(flt(p.amount) for p in self.payments)
		dates = [p.payment_date for p in self.payments if p.payment_date]
		self.last_payment_date = max(dates) if dates else None
		if self.invoiced_amount and self.amount_received > flt(self.invoiced_amount) + 0.005:
			frappe.throw(_("Total received ({0}) exceeds the invoiced amount ({1}).").format(self.amount_received, self.invoiced_amount))
		if self.amount_received and not self.invoiced_amount:
			# money received without a formal invoice (e.g. candidate registration fee)
			self.invoiced_amount = self.amount_received
		self.outstanding_amount = max(flt(self.invoiced_amount) - flt(self.amount_received), 0) if not self.cancelled else 0
		self.payment_status = self.get_status()
		if self.income_stream != "HR Services":
			self.hr_service_category = None
		self.apply_budget_rule()

	def get_status(self):
		if self.cancelled:
			return "Cancelled"
		if flt(self.invoiced_amount):
			if flt(self.amount_received) >= flt(self.invoiced_amount):
				return "Paid"
			return "Partly Paid" if flt(self.amount_received) else "Unpaid"
		if flt(self.expected_amount):
			return "Expected"
		return "Proposed"

	def apply_budget_rule(self):
		s = frappe.get_cached_doc("Meptor MIS Settings")
		if self.consultant_budget_estimate or self.income_stream != "HR Services":
			return
		basis = s.consultant_budget_basis or ""
		if basis.startswith("Percentage") and s.consultant_budget_percent:
			base = flt(self.amount_received) or flt(self.invoiced_amount) or flt(self.expected_amount)
			self.consultant_budget_estimate = base * flt(s.consultant_budget_percent) / 100
			self.budget_basis_note = _("{0}% of income (MIS Settings)").format(s.consultant_budget_percent)
		elif basis.startswith("Fixed") and s.consultant_budget_fixed:
			self.consultant_budget_estimate = s.consultant_budget_fixed
			self.budget_basis_note = _("Fixed amount per engagement (MIS Settings)")
