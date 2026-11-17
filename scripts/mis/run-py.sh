#!/usr/bin/env bash
# Usage: run-py.sh <site> "<python statements>"  – runs code with a connected Frappe site and prints tracebacks.
docker exec -i meptor-hr-backend-1 bash -c "cd /home/frappe/frappe-bench/sites && ../env/bin/python -W ignore -" <<PY
import frappe, traceback
frappe.init(site="$1", sites_path=".")
frappe.connect()
frappe.set_user("Administrator")
try:
    $2
    frappe.db.commit()
except Exception:
    traceback.print_exc()
finally:
    frappe.destroy()
PY
