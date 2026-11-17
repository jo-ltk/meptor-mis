# Frappe HR for Meptor – Evaluation (16 Nov 2026)

Evaluated on a local install of Frappe 16.56.0 / ERPNext 16.55.0 / Frappe HR 16.53.2. Doctype fields and statuses quoted below were read from the running instance; the rest is from the hrms source (develop + version-16) and docs.frappe.io/hr.

## 1. Meptor in brief (from meptor.com)
Meptor Consultancy Pvt Ltd (Kochi, Kerala; "since 2015"; 280+ clients claimed) is a **B2B HR consultancy for external client companies** in India and the GCC. Its services are talent acquisition (including bulk, niche and executive hiring), onboarding, payroll (India end-to-end with PF/ESI/TDS; GCC with WPS files), training, strategic HR and compliance. It has one office in Kochi. The site lists no GCC office and names no specific GCC country. It has no careers or jobs page, no CV upload and no client portal. The **system therefore has two jobs**:
- (a) a **recruitment desk** serving many clients;
- (b) possibly **payroll-as-a-service** for client companies.

Frappe HR is designed for a company managing *its own* staff, so both jobs need examining.

## 2. Feature classification
| Area | Classification | Notes |
|---|---|---|
| Employee management | Native | Employee, promotion, transfer, separation, grievance, skill map |
| Recruitment planning | Native | Staffing Plan and Job Requisition (statuses Pending → Filled, time-to-fill) |
| Job openings | Native | Job Opening, plus a public `/jobs` portal with an apply web form (no login required) |
| Candidate management | Native, with gaps | Job Applicant has a resume attachment or link, source, rating and salary expectation. Statuses: Open/Replied/Shortlisted/Rejected/Hold/Accepted. **No candidate pool independent of an opening, no CV parsing, no skills or experience fields** |
| Interview scheduling | Native (partial) | Interview with rounds/types, interviewers, desk calendar and reminder emails. **No calendar invites (.ics/Google/Outlook)** |
| Interview evaluation | Native | Interview Feedback with skill ratings, average rating, Cleared/Rejected |
| Onboarding | Native | Job Offer → Employee, Employee Onboarding templates and tasks, Appointment Letter. **Only for people joining Meptor's own payroll** |
| Attendance & leave | Native | Check-in, shifts, roster, holiday lists, leave policies, encashment |
| Payroll | Native core + configuration | Salary structures, Payroll Entry per company/currency, tax slabs, gratuity, full & final. Statutory: see §5 |
| Training | Native | Program, Event, Feedback, Result |
| Performance | Native | Appraisal Cycle, KRA, goals, 360° feedback |
| HR reports | Native, thin for recruitment | One recruitment report (Recruitment Analytics), recruitment dashboard, number cards (time-to-fill, applicant-to-hire %, offer acceptance), Report Builder, Query/Script reports |
| Roles & permissions | Native + configuration | HR Manager, HR User, Interviewer, Employee; User Permissions, "only if creator", field-level permission levels |
| Company & department | Native | Multi-company tree, departments, branches, designations |

## 3. The critical question: multi-client recruitment
**Verified on the live schema:** no recruitment doctype has a *client* concept. Job Requisition, Job Opening and Job Offer each have `company` (Meptor's own entity). **Job Applicant and Interview do not have a company field**, and none of them links to Customer. Nothing native records a recruiter or a placement either.

| Requirement | Status | How |
|---|---|---|
| Manage many external clients | Configuration | Use **ERPNext Customer** as the client master (ERPNext is a required app, so it is already installed). Add a Custom Field `client` → Customer on Job Requisition and Job Opening, fetched onto Job Applicant, Interview and Job Offer |
| Separate job requirements per client | Configuration | Job Requisition / Opening carry `client` |
| Recruiters restricted to their clients | Configuration | User Permission (Customer = client) per recruiter + "strict user permissions" in System Settings. Assignment Rules can distribute applicants |
| Per-client recruitment reports | Configuration | Report Builder / dashboards filtered on `client`; saved reports per client |
| Register candidates, upload CVs, shortlist | Native | Job Applicant + `/jobs` portal. Without an opening, candidates can only be tied to a generic "talent pool" opening, which is a workaround |
| Schedule interviews, record feedback, select/reject | Native | Interview, Interview Feedback |
| Client-side stages (submitted to client, client interview, offer by client, joined client, backed out) | **Custom** | Add statuses or a pipeline-stage field, or a custom doctype |
| Offers & joining for **client** hires | **Custom** | Job Offer → Employee assumes the hire joins Meptor. Client placements need a custom **Placement** doctype (candidate, client, opening, recruiter, joining date, CTC, fee, guarantee period) |
| Placement statistics, fees, invoicing | **Custom** | Placement → ERPNext Sales Invoice for the Customer (billing is native in ERPNext once Placement exists) |
| Recruiter productivity (sourced, interviews, conversions, placements) | Configuration + **custom report** | Add a `recruiter` field (Link → User), then a Script Report for the per-recruiter funnel. Simple counts work in Report Builder |

**Verdict:** the core recruitment desk is about 70% native. The consultancy layer (client, recruiter, placement, fee) is a **small, well-bounded customisation**: about 5–6 custom fields, 1 custom doctype, 2–3 script reports, a workflow, and role/permission setup. It does **not** require a fork or a new UI.

## 4. Data security
- **Separating clients:** User Permissions on `client` plus strict mode. Test this carefully, because records with an empty `client` leak unless strict mode is on.
- **Candidate access:** Interviewer role sees only Interview/Feedback. Recruiters see only their clients' applicants.
- **Payroll confidentiality:** Salary Slip, Structure Assignment and Payroll Entry are HR Manager/HR User only by default. Use permission levels to hide CTC fields from recruiters.
- **Before production:** audit trail ("Track Changes"), 2FA, password policy, and backups are encrypted per site (configuration).
- **Personal data:** candidate data falls under India's DPDP Act. Retention and deletion of applicant records needs a policy. Frappe has "Personal Data Deletion Request" tooling.

## 5. India and GCC payroll
| Country | Status |
|---|---|
| India | **Native + official app.** HRMS has income-tax slabs (old/new regime), HRA, PF/PT component types, tax exemption declarations, ECS/bank reports. The official **frappe/india-payroll** app (GPL-3.0, version-16 only) adds PF/EPF, ESI, state Professional Tax, LWF, registers and TDS challan/return. Not yet installed; recommended next phase |
| UAE | Partial. UAE gratuity rules are seeded and Gratuity / Full & Final cover end-of-service. **No WPS SIF file** – custom work or a third-party app (only paid, unverified vendor apps found) |
| KSA | Configuration only. Gratuity rule slabs can model end-of-service. **No GOSI, Mudad or WPS** |
| Qatar/Oman/Kuwait/Bahrain | No country-specific support. Each country's social-insurance and WPS formats would be custom |

**Important:** if Meptor runs payroll *for clients* (not for its own staff), each client employer becomes an ERPNext **Company** with its own payroll setup. That is a different scale of implementation (chart of accounts, holiday lists and salary structures per client). This decision must be made before configuring payroll. Do not use Company for recruitment-only clients; use Customer.

## 6. Reporting and Metabase
Built-in reporting covers Report Builder (group-by, pivot, saved reports), dashboards with number cards and charts, Query and Script Reports, and scheduled email reports. The recruiter funnel and client placement reports are achievable as Script Reports. **Metabase is not needed now.** Reconsider it only if management wants cross-system analytics, ad-hoc self-service BI, or multi-year trend analysis beyond the desk reports.

## 7. Licensing and cost
- **Licences:** Frappe HR and ERPNext are **GPL v3**; Frappe Framework is **MIT**. Commercial use and self-hosting are permitted at no licence cost. GPL obligations apply only if Meptor *distributes* modified code. Internal or hosted use does not trigger them (GPL, not AGPL).
- **No paid feature tier was found in the code.** Frappe Cloud is optional paid hosting and support.
- **The real costs:**
  - hosting;
  - backups;
  - a domain and email (SMTP) service;
  - implementation time;
  - roughly 2–4 hours a month of administration (updates, backups, monitoring), or an annual support contract with a Frappe partner.
- **This local install used Docker Engine** (Apache-2.0), not Docker Desktop, so there is no Docker subscription question.

## 8. Production hosting estimate (single server, self-hosted)
- **Server:** 4 vCPU, 8 GB RAM, 80–160 GB SSD, Ubuntu 24.04 LTS, Docker Compose (frappe_docker with Traefik + Let's Encrypt). This suits about 20–100 internal users plus the public jobs portal. Add RAM if payroll is run for many client companies.
- **Backups:** daily off-site backups (S3-compatible storage), with a restore test each month.
- **Email:** transactional SMTP for interview and offer emails.
- **Indicative cost:** about USD 25–80 a month for a VPS in an India region, plus storage and SMTP. These are market estimates, not quotes; check them with your chosen provider. Frappe Cloud is the managed alternative.

## 9. Recommended next phase
1. **Decisions:**
   - Recruitment-only clients vs. payroll-for-clients.
   - GCC countries actually in scope.
   - How many recruiters, and how recruiter-to-client access is assigned.
2. Complete the setup wizard with Meptor's real company. Create roles (Recruiter, Recruitment Lead, Management) and the permission matrix.
3. Add the consultancy layer as a **custom app** (keeps changes upgrade-safe and version-controlled):
   - `client` and `recruiter` fields, with fetch rules;
   - client-pipeline statuses and a workflow;
   - a **Placement** doctype linked to Sales Invoice;
   - recruiter-funnel and client-placement Script Reports, plus a recruitment dashboard.
4. Install and configure **india-payroll**; pilot one payroll run.
5. Run a UAT pilot with 1–2 real clients and 2 recruiters, then decide on GCC WPS/GOSI work and production hosting.

**Bottom line:** Frappe HR is a realistic primary platform for Meptor. HR, payroll (India) and the core hiring pipeline work out of the box. The multi-client consultancy layer needs a modest, upgrade-safe customisation. GCC statutory payroll is the main gap and should be scoped separately.
