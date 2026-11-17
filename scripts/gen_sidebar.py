"""Generates the standard Sidebar fixture file for the meptor_recruitment module (run locally with python -I)."""
import json, sys

def link(label, link_type, link_to, icon="", child=0, url=None):
    d = {"added": 0, "child": child, "collapsible": 1, "hidden": 0, "icon": icon, "indent": 0,
         "is_default_module": 0, "keep_closed": 0, "label": label, "link_type": link_type,
         "open_in_new_tab": 0, "show_arrow": 0, "type": "Link"}
    if link_to:
        d["link_to"] = link_to
    if url:
        d["url"] = url
    return d

def section(label, icon):
    return {"added": 0, "child": 0, "collapsible": 1, "hidden": 0, "icon": icon, "indent": 1,
            "is_default_module": 0, "keep_closed": 0, "label": label, "link_type": "DocType",
            "open_in_new_tab": 0, "show_arrow": 0, "type": "Section Break"}

items = [
    link("Home", "Workspace", "Meptor Recruitment", "house"),
    link("Clients", "DocType", "Customer", "building-2"),
    link("Job Requisitions", "DocType", "Job Requisition", "clipboard-list"),
    link("Job Openings", "DocType", "Job Opening", "user-round-plus"),
    link("Candidates", "DocType", "Job Applicant", "circle-user-round"),
    link("Interviews", "DocType", "Interview", "videotape"),
    link("Job Offers", "DocType", "Job Offer", "user-round-check"),
    link("Placements", "DocType", "Placement", "handshake"),
    link("Fee Invoices", "DocType", "Sales Invoice", "receipt"),
    section("Reports", "notepad-text"),
    link("Recruiter Performance", "Report", "Recruiter Performance", child=1),
    link("Client Recruitment Summary", "Report", "Client Recruitment Summary", child=1),
    link("Recruitment Analytics", "Report", "Recruitment Analytics", child=1),
    section("Setup", "database"),
    link("Interview Type", "DocType", "Interview Type", child=1),
    link("Job Applicant Source", "DocType", "Job Applicant Source", child=1),
    link("User Permissions", "DocType", "User Permission", child=1),
    link("Public Job Portal", "URL", None, "globe", url="/jobs"),
]
for i, it in enumerate(items, 1):
    it.update({"doctype": "Sidebar Item", "idx": i, "parent": "Meptor Recruitment",
               "parentfield": "items", "parenttype": "Sidebar"})
doc = {"app": "meptor_recruitment", "creation": "2026-11-16 12:00:00", "docstatus": 0, "doctype": "Sidebar",
       "header_icon": "briefcase", "idx": 0, "items": items, "modified": "2026-11-16 12:00:00.000000",
       "modified_by": "Administrator", "module": "Meptor Recruitment", "name": "Meptor Recruitment",
       "owner": "Administrator", "standard": 1, "title": "Meptor Recruitment"}
with open(sys.argv[1], "w", encoding="utf-8", newline="\n") as f:
    json.dump(doc, f, indent=1, sort_keys=True)
    f.write("\n")
print("written", sys.argv[1])
