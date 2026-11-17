app_name = "meptor_recruitment"
app_title = "Meptor Recruitment"
app_publisher = "Meptor Consultancy Pvt Ltd"
app_description = "Multi-client recruitment layer for Frappe HR"
app_email = "info@meptor.com"
app_license = "MIT"

required_apps = ["frappe/hrms"]

before_install = "meptor_recruitment.install.before_install"
after_install = "meptor_recruitment.install.after_install"
after_migrate = "meptor_recruitment.install.after_migrate"

doctype_js = {
	"Job Applicant": "public/js/job_applicant.js",
}

doc_events = {
	"Job Opening": {"validate": "meptor_recruitment.events.job_opening_validate"},
	"Job Applicant": {"validate": "meptor_recruitment.events.job_applicant_validate"},
	"Interview": {"validate": "meptor_recruitment.events.interview_validate"},
	"Job Offer": {"validate": "meptor_recruitment.events.job_offer_validate"},
}
