from frappe.desk.query_report import run
from frappe.utils import nowdate, add_days
import frappe, json
from meptor_mis.mis import periods
wk = periods.previous_week()
tests = {
 "Weekly MIS": {"from_date": str(wk[0]), "to_date": str(wk[1]), "data_set": "Demo"},
 "Monthly MIS": {"month": "2026-10-01", "data_set": "Demo"},
 "Follow-up Monitor": {"from_date": add_days(nowdate(), -7), "to_date": nowdate(), "data_set": "Demo"},
 "Campaign Performance": {"from_date": "2026-10-01", "to_date": "2026-10-31", "data_set": "Demo"},
 "MIS Recruiter Performance": {"from_date": "2026-10-01", "to_date": "2026-10-31", "data_set": "Demo"},
 "MIS Consultant Performance": {"from_date": "2026-10-01", "to_date": "2026-10-31", "data_set": "Demo"},
 "Income vs Target": {"from_date": "2026-08-01", "to_date": "2026-11-30", "data_set": "Demo"},
}
for name, f in tests.items():
    r = run(name, filters=f)
    print(f"== {name}: {len(r['result'])} rows")
    if name == "Weekly MIS":
        for row in r["result"][:40]:
            print("  ", row.get("metric"), "|", row.get("google"), row.get("meta"), row.get("other"), "|", row.get("total"), "|", (row.get("details") or "")[:70])
    if name == "Monthly MIS":
        for row in r["result"][:14]:
            print("  ", row.get("metric"), "|", row.get("current"), row.get("previous"), row.get("change_pct"), row.get("qtd"), row.get("ytd"))
    if name == "Income vs Target":
        for row in r["result"][:8]:
            print("  ", row["month"], row["stream"], row["currency"], row["target"], row["collected"], row["achievement"], row["shortfall"])
live = run("Weekly MIS", filters={"from_date": str(wk[0]), "to_date": str(wk[1]), "data_set": "Live"})
print("Live weekly total enquiries:", [r.get("total") for r in live["result"] if r.get("metric") == "Total enquiries"])
name = frappe.db.get_value("Meptor MIS Review", {"report_type": "Weekly"})
pdf = frappe.get_print("Meptor MIS Review", name, "Meptor MIS Review", as_pdf=True, no_letterhead=1)
open("/tmp/mis_review.pdf", "wb").write(pdf); print("PDF bytes", len(pdf))
from meptor_mis.mis import review
review.download_xlsx(name); print("XLSX bytes", len(frappe.response["filecontent"]))
open("/tmp/mis_review.xlsx", "wb").write(frappe.response["filecontent"])
