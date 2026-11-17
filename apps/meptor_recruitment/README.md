# Meptor Recruitment

A small add-on app for Frappe HR (v16). It adds the consultancy layer that HRMS does not have. It does **not** modify Frappe, ERPNext or HRMS source.

| Adds | How |
|---|---|
| **Client** on Job Requisition, Job Opening, Job Applicant, Interview, Job Offer | Custom Field (Link → ERPNext **Customer**). It is kept in sync from the Job Opening by `doc_events` |
| **Recruiter** on Job Opening, Job Applicant, Interview, Job Offer | Custom Field (Link → User) |
| **Client pipeline stage** on Job Applicant | Custom Field. Stages: Sourced → Screened → Submitted to Client → Client Interview → Offered → Offer Accepted → Joined / Backed Out / Rejected by Client / On Hold |
| **Candidate profile** fields | Experience, current CTC, notice period, location, key skills |
| **Placement** doctype | Records the candidate, client, recruiter, joining date, CTC, fee % and fee amount, and the guarantee period. It creates the **Sales Invoice** for the client fee |
| Roles | **Recruiter**, **Recruitment Lead**, **Management**, with a permission matrix |
| Reports | **Recruiter Performance** and **Client Recruitment Summary**. Both are Script Reports and respect user permissions |
| Workspace | **Meptor Recruitment**: number cards, charts, shortcuts, and a desktop icon under Frappe HR |

**Client isolation:** give each recruiter a User Permission `Customer = <client>`. System Settings → *Apply Strict User Permissions* is switched on at install, so records without a client are hidden from restricted users.

`meptor_recruitment/demo.py` creates **fictional** demo data. Run it only on a demo site:
`bench --site <site> execute meptor_recruitment.demo.create_demo`

License: MIT
