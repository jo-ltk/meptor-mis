import frappe

def run():
    m = frappe.get_meta("Holiday List Assignment")
    print("HLA", m.is_submittable, [f"{f.fieldname}:{f.fieldtype}:{f.options or ''}{'*' if f.reqd else ''}" for f in m.fields if f.fieldtype not in ("Section Break", "Column Break")])
    print("EMP", frappe.get_all("Employee", fields=["name", "employee_name"]))
