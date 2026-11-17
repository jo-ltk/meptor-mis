import frappe
from frappe import _
from frappe.model.document import Document
from frappe.utils import add_days, flt, getdate, nowdate

FEE_ITEM = "RECRUITMENT-FEE"
STAGE_FOR_STATUS = {
	"Offer Accepted": "Offer Accepted",
	"Joined": "Joined",
	"Backed Out": "Backed Out",
}


class Placement(Document):
	def validate(self):
		self.pull_from_applicant()
		self.fee_amount = flt(self.annual_ctc) * flt(self.fee_percent) / 100.0
		self.guarantee_end_date = (
			add_days(self.joining_date, int(self.guarantee_days or 0)) if self.joining_date else None
		)
		if self.status == "Joined" and not self.joining_date:
			frappe.throw(_("Joining Date is required when status is Joined"))

	def pull_from_applicant(self):
		app = frappe.db.get_value(
			"Job Applicant", self.job_applicant, ["job_title", "client", "recruiter"], as_dict=True
		)
		if not app:
			return
		self.job_opening = app.job_title
		self.client = app.client
		if not self.recruiter:
			self.recruiter = app.recruiter
		if not self.client:
			frappe.throw(_("Candidate {0} is not linked to a client opening").format(self.job_applicant))
		if self.job_opening:
			opening = frappe.db.get_value(
				"Job Opening", self.job_opening, ["designation", "company", "placement_fee_percent"], as_dict=True
			)
			self.designation = opening.designation
			if not self.company:
				self.company = opening.company
			if not self.fee_percent:
				self.fee_percent = opening.placement_fee_percent

	def on_update(self):
		stage = STAGE_FOR_STATUS.get(self.status)
		if stage:
			frappe.db.set_value("Job Applicant", self.job_applicant, "client_stage", stage)


@frappe.whitelist()
def make_sales_invoice(placement: str) -> str:
	doc = frappe.get_doc("Placement", placement)
	doc.check_permission("write")
	frappe.has_permission("Sales Invoice", "create", throw=True)
	if doc.sales_invoice:
		return doc.sales_invoice
	if doc.status != "Joined":
		frappe.throw(_("Invoice can be raised only after the candidate has joined"))
	if not flt(doc.fee_amount):
		frappe.throw(_("Fee Amount is zero"))

	today = getdate(nowdate())
	posting = min(getdate(doc.joining_date), today) if doc.joining_date else today
	si = frappe.new_doc("Sales Invoice")
	si.customer = doc.client
	si.company = doc.company
	si.currency = doc.currency or "INR"
	si.set_posting_time = 1
	si.posting_date = posting
	si.due_date = add_days(posting, 30)
	si.append(
		"items",
		{
			"item_code": FEE_ITEM,
			"qty": 1,
			"rate": doc.fee_amount,
			"description": _("Placement fee: {0} as {1}, joined on {2} ({3}% of annual CTC). Ref {4}").format(
				doc.applicant_name, doc.designation, frappe.format(doc.joining_date, "Date"), doc.fee_percent, doc.name
			),
		},
	)
	si.remarks = _("Placement {0}").format(doc.name)
	si.insert()
	doc.db_set("sales_invoice", si.name)
	return si.name
