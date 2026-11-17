#!/usr/bin/env bash
# Completes the ERPNext / Frappe HR setup wizard non-interactively (demo values).
set -euo pipefail
B="docker exec meptor-hr-backend-1 bench --site meptor.localhost"
$B set-config mute_emails 1          # demo: never send real email
ARGS='{"args": {
  "language": "English", "country": "India", "timezone": "Asia/Kolkata", "currency": "INR",
  "full_name": "Meptor Demo Admin", "email": "admin@meptor-demo.example", "password": "MeptorDemo@2026",
  "company_name": "Meptor Consultancy Pvt Ltd", "company_abbr": "MCPL",
  "chart_of_accounts": "Standard", "fy_start_date": "2026-04-01", "fy_end_date": "2027-03-31",
  "module_accounting": 1, "module_stock": 0, "module_manufacturing": 0, "module_projects": 0,
  "setup_demo": 0
}}'
$B execute frappe.desk.page.setup_wizard.setup_wizard.setup_complete --kwargs "$ARGS"
$B execute frappe.db.get_single_value --args '["System Settings", "setup_complete"]'
$B execute frappe.db.get_value --args '["Company", "Meptor Consultancy Pvt Ltd", "default_currency"]'
