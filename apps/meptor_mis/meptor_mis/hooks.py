app_name = "meptor_mis"
app_title = "Meptor MIS"
app_publisher = "Meptor HR Solutions"
app_description = "Weekly & Monthly MIS on Frappe CRM"
app_email = "info@meptor.com"
app_license = "MIT"

required_apps = ["frappe/crm"]

# ------------------------------------------------------------------ branding & UI (no upstream source changes)
app_logo_url = "/assets/meptor_mis/images/meptor-mark-cropped.png"
app_include_js = ["/assets/meptor_mis/js/meptor_desk.js"]
website_context = {
	"favicon": "/assets/meptor_mis/images/meptor-mark.png",
	"splash_image": "/assets/meptor_mis/images/meptor-mark-cropped.png",
}
add_to_apps_screen = [
	{"name": "meptor_mis", "logo": "/assets/meptor_mis/images/meptor-mark-cropped.png", "title": "Meptor MIS",
	 "route": "/app/meptor-mis"},
]

after_install = "meptor_mis.setup.install.after_install"
after_migrate = "meptor_mis.setup.install.after_migrate"

doctype_js = {
	"CRM Lead": "public/js/crm_lead.js",
	"Meptor MIS Review": "public/js/mis_review.js",
}

doc_events = {
	"User": {"after_insert": "meptor_mis.setup.install.on_user_insert"},
	"CRM Lead": {
		"validate": "meptor_mis.lead_events.validate",
		"on_update": "meptor_mis.lead_events.on_update",
		"after_insert": "meptor_mis.lead_events.after_insert",
	},
}

scheduler_events = {
	"cron": {
		# 07:00 every day (site time zone Asia/Kolkata): creates the Weekly MIS Review on the
		# configured week-start day and the Monthly MIS Review on the 1st.
		"0 7 * * *": ["meptor_mis.tasks.generate_scheduled_reviews"],
	},
}

jinja = {
	"methods": ["meptor_mis.mis.review.meptor_snapshot_html"],
}

# Daily follow-up status refresh is part of generate_scheduled_reviews (07:00).
