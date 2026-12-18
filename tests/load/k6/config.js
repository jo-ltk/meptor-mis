/**
 * Shared k6 configuration & safety guards for Meptor MIS staging load tests.
 *
 * CRITICAL SAFETY:
 * - Never run against production.
 * - Requires STAGING_BASE_URL (must not match production), STAGING_CONFIRMATION=staging,
 *   and STAGING_QA_EMAIL / STAGING_QA_PASSWORD.
 * - Hard-caps STAGE_VUS at 50 unless explicit approval is granted.
 */

export const BASE_URL = (__ENV.STAGING_BASE_URL || "").replace(/\/+$/, "")
export const STAGING_CONFIRMATION = __ENV.STAGING_CONFIRMATION || ""
export const STAGING_ALLOWED_HOSTS = (__ENV.STAGING_ALLOWED_HOSTS || "")
  .split(",")
  .map((h) => h.trim().toLowerCase())
  .filter(Boolean)

export const QA_EMAIL = __ENV.STAGING_QA_EMAIL || ""
export const QA_PASSWORD = __ENV.STAGING_QA_PASSWORD || ""
export const MANAGER_EMAIL = __ENV.STAGING_MANAGER_EMAIL || ""
export const MANAGER_PASSWORD = __ENV.STAGING_MANAGER_PASSWORD || ""
export const EMPLOYEE_EMAIL = __ENV.STAGING_EMPLOYEE_EMAIL || ""
export const EMPLOYEE_PASSWORD = __ENV.STAGING_EMPLOYEE_PASSWORD || ""
export const VIEWER_EMAIL = __ENV.STAGING_VIEWER_EMAIL || ""
export const VIEWER_PASSWORD = __ENV.STAGING_VIEWER_PASSWORD || ""

export const MAX_APPROVED_VUS = 50

export function assertStagingTarget() {
  if (!BASE_URL) {
    throw new Error("ABORT: STAGING_BASE_URL is required. Never run load tests against production.")
  }
  if (STAGING_CONFIRMATION !== "staging") {
    throw new Error("ABORT: STAGING_CONFIRMATION=staging is required.")
  }

  const lower = BASE_URL.toLowerCase()
  if (
    lower.includes("app.meptor") ||
    lower.includes("mis.meptor") ||
    lower.includes("meptor-mis.vercel.app") ||
    lower.includes("meptor.com") ||
    lower.includes("meptor.in") ||
    (lower.includes("meptor") &&
      !lower.includes("staging") &&
      !lower.includes("preview") &&
      !lower.includes("localhost") &&
      !lower.includes(".vercel.app"))
  ) {
    throw new Error(`ABORT: STAGING_BASE_URL (${BASE_URL}) looks like a production URL.`)
  }

  if (STAGING_ALLOWED_HOSTS.length > 0) {
    const host = lower
      .replace(/^https?:\/\//, "")
      .split("/")[0]
      .split(":")[0]
    if (!STAGING_ALLOWED_HOSTS.includes(host)) {
      throw new Error(`ABORT: Host "${host}" is not in STAGING_ALLOWED_HOSTS (${STAGING_ALLOWED_HOSTS.join(", ")}).`)
    }
  }

  if (!QA_EMAIL || !QA_PASSWORD) {
    throw new Error("ABORT: STAGING_QA_EMAIL and STAGING_QA_PASSWORD are required.")
  }

  const requestedVus = Number(__ENV.STAGE_VUS || 1)
  if (requestedVus > MAX_APPROVED_VUS) {
    throw new Error(`ABORT: STAGE_VUS=${requestedVus} exceeds approved limit of ${MAX_APPROVED_VUS}.`)
  }
}

export function credentialsForRole(role = "admin") {
  switch (role.toLowerCase()) {
    case "manager":
      return { email: MANAGER_EMAIL || QA_EMAIL, password: MANAGER_PASSWORD || QA_PASSWORD }
    case "employee":
      return { email: EMPLOYEE_EMAIL || QA_EMAIL, password: EMPLOYEE_PASSWORD || QA_PASSWORD }
    case "viewer":
      return { email: VIEWER_EMAIL || QA_EMAIL, password: VIEWER_PASSWORD || QA_PASSWORD }
    case "admin":
    default:
      return { email: QA_EMAIL, password: QA_PASSWORD }
  }
}

/**
 * Stop-condition thresholds from the capacity test plan:
 * - HTTP 5xx / failed requests < 1%
 * - p95 latency < 5000ms
 */
export const STOP_THRESHOLDS = {
  http_req_failed: [{ threshold: "rate<0.01", abortOnFail: true, delayAbortEval: "15s" }],
  http_req_duration: [{ threshold: "p(95)<5000", abortOnFail: true, delayAbortEval: "60s" }],
}

export function syntheticCandidate(vu, iter) {
  const id = `${vu}-${iter}-${Date.now()}`
  return {
    fullName: `LoadTest Candidate ${id}`,
    email: `lt-cand-${id}@staging.invalid`,
    phone: `90000${String((vu * 1000 + iter) % 100000).padStart(5, "0")}`,
    source: "LoadTest",
    stage: "new",
  }
}

export function syntheticEmployer(vu, iter) {
  const id = `${vu}-${iter}-${Date.now()}`
  return {
    companyName: `LoadTest Employer ${id}`,
    contactName: `LT Contact ${id}`,
    email: `lt-emp-${id}@staging.invalid`,
    status: "new",
  }
}
