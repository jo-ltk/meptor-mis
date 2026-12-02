# Meptor MIS — Server Entry Point Inventory (2026-12-02)

## Summary Counts
| Category | Count |
| --- | --- |
| API Route Handlers (`route.ts`) | 11 |
| Server Action Files (`"use server"`) | 10 (65 exported actions) |
| Pages & Layouts (`page.tsx` / `layout.tsx`) | 46 (44 pages, 2 layouts) |
| Client `<Link>` usages | 89 across `src/app` & `src/components` |
| Client `router.refresh()` calls | 24 |
| Client `fetch(` calls | 3 (`/api/assistant`, `/api/auth/two-factor/disable`, dynamic upload URL) |
| Client `setInterval` polling | 1 (`src/components/sidebar-glass-widget.tsx` every 15s, no server request) |

---

## 1. Route Handlers (`src/app/api/**/route.ts`)
| Method | Path | Auth / Permission Check | DB / Context |
| --- | --- | --- | --- |
| POST | `/api/assistant` | `requirePermission("reports:view")` | `withUserContext` (2x: `loadEngine`, `retrieve`) |
| GET, POST | `/api/auth/[...all]` | Better Auth handler | `ensureDatabase()` + `auth` pool |
| POST | `/api/business-development/companies` | `createCompany` (service-level `requirePermission`) | `withUserContext` inside service |
| GET | `/api/business-development/invoices/[id]/balance` | `invoiceBalance` (service-level `requirePermission`) | `withUserContext` inside service |
| GET | `/api/business-development/invoices/[id]/pdf` | `requirePermission("bd:view")` | `withUserContext` inside service |
| GET | `/api/exports/[report]` | `requirePermission("reports:export")` | `withUserContext` |
| GET | `/api/imports/[id]/file` | `requirePermission("imports:manage")` | `withUserContext` |
| GET | `/api/imports/[id]/rejected` | `requirePermission("reports:view")` | `withUserContext` |
| GET | `/api/storage/local` | `requirePermission("imports:manage")` | `withUserContext` |
| PUT | `/api/storage/upload` | `requirePermission("imports:manage")` | `withUserContext` (`getSettings`) |
| GET | `/api/template` | `requirePermission("reports:view")` | `withUserContext` (`getConfig`, `getSettings`) |

---

## 2. Server Actions (`"use server"`)
| File | Exported Actions (Count) | Auth / DB Pattern |
| --- | --- | --- |
| `src/app/setup/actions.ts` | `userCount`, `createInitialAdmin` (2) | Public only when 0 users; `getDb()` |
| `src/app/(app)/candidate-actions.ts` | `createCandidateAction`, `createRecruitmentLeadAction` (2) | `requirePermission` + `withUserContext` |
| `src/app/(app)/business-development/actions.ts` | `createCompanyAction`, `updateCompanyAction`, `createEnquiryAction`, `updateEnquiryAction`, `addFollowUpAction`, `reopenEnquiryAction`, `createQuotationAction`, `decideQuotationAction`, `updateWorkAction`, `updateWorkOrderAction`, `addWorkNoteAction`, `createInvoiceAction`, `updateInvoiceAction`, `createPaymentAction`, `reversePaymentAction`, `allocatePaymentAction`, `addSettingAction` (17) | Delegates to `src/lib/business-development/service.ts` (`requirePermission` + `withUserContext`) |
| `src/app/(app)/admin/users/actions.ts` | `createUser`, `setRole`, `setActive`, `resetPassword` (4) | `requirePermission("users:manage")` + `withUserContext` |
| `src/app/(app)/admin/backups/actions.ts` | `runLocalBackupAction` (1) | `requirePermission("settings:manage")` |
| `src/app/(app)/admin/settings/actions.ts` | `updateStage`, `addStage`, `moveStage`, `addStageAlias`, `deleteStageAlias`, `saveSource`, `addSourceAlias`, `deleteSourceAlias`, `addLookup`, `toggleLookup`, `saveReportingSettings`, `addExchangeRate`, `deleteExchangeRate`, `deleteMapping`, `saveInvoiceIssuer` (15) | `requirePermission("settings:manage")` + `withUserContext` |
| `src/app/(app)/demo-role-actions.ts` | `leaveDemoRole`, `viewAsDemoRole` (2) | `getCurrentUser()` / Better Auth |
| `src/app/(app)/imports/actions.ts` | `requestUpload`, `analyzeUpload`, `validateImport`, `getBatchReview`, `getPreviewRows`, `saveValueMappings`, `saveColumnMapping`, `commitImport`, `resumeImport`, `cancelImport` (10) | `requirePermission` + `withUserContext` |
| `src/app/(app)/leads-actions.ts` | `getLeadDetail`, `updateRecruitmentLead`, `archiveLead`, `restoreLead`, `listArchivedLeads` (5) | `requirePermission` + `withUserContext` |
| `src/app/(app)/income/actions.ts` | `saveTarget`, `deleteTarget`, `saveIncomeRecord`, `recordIncomePayment`, `saveTargetReasons`, `saveConsultantBudget`, `deleteConsultantBudget` (7) | `requirePermission` + `withUserContext` |

---

## 3. Pages & Layouts (`src/app/**/page.tsx`, `layout.tsx`)
- **Root Layout**: `src/app/layout.tsx` (no DB/session)
- **App Layout**: `src/app/(app)/layout.tsx` (`ensureDatabase()`, `getCurrentUser()` in `NavForUser`, `UserMenu`, `TopNavbar`, `Assistant`, `getDataMode()`)
- **Public / Auth Pages (5)**: `/login`, `/login/forgot-password`, `/login/reset-password`, `/login/two-factor`, `/setup`
- **App Pages (39)**:
  - Dashboard & Reporting: `/`, `/weekly`, `/monthly`, `/reports`, `/income`
  - Recruitment: `/candidates`, `/candidates/new`, `/leads/new`, `/employers`, `/hr-services`, `/meta-ads`, `/google-ads`
  - Imports: `/imports`, `/imports/history`, `/imports/[id]`
  - Business Development: `/business-development`, `/business-development/settings`, `/companies`, `/companies/[id]`, `/companies/[id]/balance`, `/enquiries`, `/enquiries/[id]`, `/follow-ups`, `/quotations`, `/quotations/[id]`, `/work`, `/work/[id]`, `/invoices`, `/invoices/[id]`, `/payments`, `/payments/new`
  - Admin & Account: `/admin/users`, `/admin/settings`, `/admin/audit`, `/admin/archived`, `/admin/backups`, `/account/security`
