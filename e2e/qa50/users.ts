/** QA50 staging accounts. Local disposable database only; these passwords protect nothing outside meptor_mis_test. */
export const SETUP_TOKEN = "pg-setup-token-not-secret" // the pg profile's fixed, non-secret setup token
export const QA_USERS = {
  admin: { email: "qa50-admin@meptor-qa50.test", password: "QA50-admin-Staging-2026!", name: "QA50 Admin", role: "admin" },
  recruiter: {
    email: "qa50-recruiter@meptor-qa50.test",
    password: "QA50-recruiter-Staging-2026!",
    name: "QA50 Recruiter (Manager)",
    role: "manager",
  },
  recruiter2: {
    email: "qa50-recruiter2@meptor-qa50.test",
    password: "QA50-recruiter2-Staging-2026!",
    name: "QA50 Recruiter Two (Manager)",
    role: "manager",
  },
  employee: { email: "qa50-employee@meptor-qa50.test", password: "QA50-employee-Staging-2026!", name: "QA50 Employee", role: "employee" },
  viewer: { email: "qa50-viewer@meptor-qa50.test", password: "QA50-viewer-Staging-2026!", name: "QA50 Viewer", role: "viewer" },
} as const
export type QaUser = (typeof QA_USERS)[keyof typeof QA_USERS]
