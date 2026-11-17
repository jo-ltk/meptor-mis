# Read-only checks run via: bench --site meptor.localhost execute / console
import frappe

def run():
    out = {}
    out["apps"] = {a: frappe.get_attr(a + ".__version__") for a in frappe.get_installed_apps()}
    for dt in ["Job Requisition", "Job Opening", "Job Applicant", "Interview", "Job Offer", "Employee Onboarding"]:
        m = frappe.get_meta(dt)
        out[dt] = {
            "company_field": bool(m.get_field("company")),
            "customer_link": [f.fieldname for f in m.fields if f.fieldtype == "Link" and f.options == "Customer"],
            "status": (m.get_field("status").options or "").replace("\n", "/") if m.get_field("status") else None,
        }
    out["required_apps(hrms)"] = frappe.get_hooks("required_apps", app_name="hrms")
    out["recruitment_reports"] = frappe.get_all("Report", filters={"ref_doctype": ["in", ["Job Applicant", "Job Opening", "Interview", "Job Offer", "Staffing Plan"]]}, pluck="name")
    out["roles"] = [r for r in frappe.get_all("Role", pluck="name") if any(k in r for k in ("HR", "Interview", "Recruit", "Employee"))]
    return out
