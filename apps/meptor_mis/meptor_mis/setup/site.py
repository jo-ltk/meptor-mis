"""One-time defaults for a fresh MIS site (run by scripts/mis/02-deploy.sh). Safe to re-run."""

import frappe


def configure_site():
	ss = frappe.get_single("System Settings")
	ss.update({
		"time_zone": "Asia/Kolkata", "country": "India", "language": "en", "date_format": "dd-mm-yyyy",
		"time_format": "HH:mm", "number_format": "#,##,###.##", "currency_precision": 2, "first_day_of_the_week": "Monday",
		"enable_scheduler": 1,
	})
	ss.flags.ignore_mandatory = True
	ss.save(ignore_permissions=True)
	frappe.db.set_default("currency", "INR")
	frappe.db.set_default("country", "India")
	# Only Frappe + CRM + meptor_mis are installed here: no ERPNext setup wizard is needed.
	frappe.db.set_value("Installed Application", {"app_name": ["in", ["frappe", "crm", "meptor_mis"]]}, "is_setup_complete", 1)
	frappe.db.set_single_value("System Settings", "setup_complete", 1) if frappe.get_meta("System Settings").has_field("setup_complete") else None
	frappe.db.set_default("desktop:home_page", "workspace")
	frappe.db.commit()
	print("MIS site configured: Asia/Kolkata, India, INR, week starts Monday")
