# API Test Matrix — 2026-12-02

- **Route handler files**: 11 (12 exported HTTP methods)
- **Server action files**: 10 (65 exported actions)

## Route Handlers (11 files, 12 methods)

| # | Route File | Methods |
|---|---|---|
| 1 | `src/app/api/assistant/route.ts` | `POST` |
| 2 | `src/app/api/auth/[...all]/route.ts` | `GET`, `POST` |
| 3 | `src/app/api/business-development/companies/route.ts` | `POST` |
| 4 | `src/app/api/business-development/invoices/[id]/balance/route.ts` | `GET` |
| 5 | `src/app/api/business-development/invoices/[id]/pdf/route.ts` | `GET` |
| 6 | `src/app/api/exports/[report]/route.ts` | `GET` |
| 7 | `src/app/api/imports/[id]/file/route.ts` | `GET` |
| 8 | `src/app/api/imports/[id]/rejected/route.ts` | `GET` |
| 9 | `src/app/api/storage/local/route.ts` | `GET` |
| 10 | `src/app/api/storage/upload/route.ts` | `PUT` |
| 11 | `src/app/api/template/route.ts` | `GET` |

## Server Actions (10 files, 65 actions)

1. `src/app/(app)/admin/users/actions.ts` (4): `createUser`, `setRole`, `setActive`, `resetPassword`
2. `src/app/(app)/admin/settings/actions.ts` (15): `updateStage`, `addStage`, `moveStage`, `addStageAlias`, `deleteStageAlias`, `saveSource`, `addSourceAlias`, `deleteSourceAlias`, `addLookup`, `toggleLookup`, `saveReportingSettings`, `addExchangeRate`, `deleteExchangeRate`, `deleteMapping`, `saveInvoiceIssuer`
3. `src/app/(app)/admin/backups/actions.ts` (1): `runLocalBackupAction`
4. `src/app/(app)/candidate-actions.ts` (2): `createCandidateAction`, `createRecruitmentLeadAction`
5. `src/app/(app)/business-development/actions.ts` (17): `createCompanyAction`, `updateCompanyAction`, `createEnquiryAction`, `updateEnquiryAction`, `addFollowUpAction`, `reopenEnquiryAction`, `createQuotationAction`, `decideQuotationAction`, `updateWorkAction`, `updateWorkOrderAction`, `addWorkNoteAction`, `createInvoiceAction`, `updateInvoiceAction`, `createPaymentAction`, `reversePaymentAction`, `allocatePaymentAction`, `addSettingAction`
6. `src/app/(app)/income/actions.ts` (7): `saveTarget`, `deleteTarget`, `saveIncomeRecord`, `recordIncomePayment`, `saveTargetReasons`, `saveConsultantBudget`, `deleteConsultantBudget`
7. `src/app/(app)/demo-role-actions.ts` (2): `leaveDemoRole`, `viewAsDemoRole`
8. `src/app/(app)/imports/actions.ts` (10): `requestUpload`, `analyzeUpload`, `validateImport`, `getBatchReview`, `getPreviewRows`, `saveValueMappings`, `saveColumnMapping`, `commitImport`, `resumeImport`, `cancelImport`
9. `src/app/(app)/leads-actions.ts` (5): `getLeadDetail`, `updateRecruitmentLead`, `archiveLead`, `restoreLead`, `listArchivedLeads`
10. `src/app/setup/actions.ts` (2): `userCount`, `createInitialAdmin`
