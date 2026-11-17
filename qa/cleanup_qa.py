# Deletes ONLY the records created by the Playwright suite (lead_name starts with "QA TEST"). DEMO / live data untouched.
import frappe
frappe.init(site="mis.localhost", sites_path=".")
frappe.connect()
frappe.set_user("Administrator")
leads = frappe.get_all("CRM Lead", filters={"lead_name": ["like", "QA TEST%"], "is_demo": 0}, pluck="name")
for lead in leads:
	for dt, field in (("Meptor Stage History", "lead"), ("CRM Task", "reference_docname"), ("Comment", "reference_name"),
	                  ("FCRM Note", "reference_docname"), ("ToDo", "reference_name")):
		for name in frappe.get_all(dt, filters={field: lead}, pluck="name"):
			frappe.delete_doc(dt, name, force=True, ignore_permissions=True, delete_permanently=True)
	frappe.delete_doc("CRM Lead", lead, force=True, ignore_permissions=True, delete_permanently=True)
frappe.db.commit()
print(f"deleted {len(leads)} QA test lead(s)")
frappe.destroy()
