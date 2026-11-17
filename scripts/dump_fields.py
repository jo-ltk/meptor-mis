import frappe

def run():
    out = {}
    for dt in ["Job Requisition", "Job Opening", "Job Applicant", "Interview", "Interview Detail",
               "Interview Feedback", "Skill Assessment", "Interview Type", "Expected Skill Set", "Job Offer",
               "Customer", "Employee", "Salary Structure Assignment"]:
        m = frappe.get_meta(dt)
        out[dt] = {
            "submittable": m.is_submittable,
            "fields": [f"{f.fieldname}:{f.fieldtype}:{f.options or ''}{'*' if f.reqd else ''}"
                       for f in m.fields if f.fieldtype not in ("Section Break", "Column Break", "Tab Break", "HTML")],
        }
    out["company_defaults"] = frappe.db.get_value("Company", "Meptor Consultancy Pvt Ltd",
        ["default_income_account", "default_receivable_account", "default_payroll_payable_account", "cost_center", "default_holiday_list"], as_dict=True)
    out["customer_groups"] = frappe.get_all("Customer Group", pluck="name")
    out["territories"] = frappe.get_all("Territory", pluck="name")
    out["interview_types"] = frappe.get_all("Interview Type", pluck="name")
    out["sources"] = frappe.get_all("Job Applicant Source", pluck="name")
    out["holiday_lists"] = frappe.get_all("Holiday List", pluck="name")
    out["departments"] = frappe.get_all("Department", pluck="name")
    for k, v in out.items():
        print("##", k, v)
