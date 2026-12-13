import http from "k6/http";
import { check, sleep } from "k6";
import exec from "k6/execution";
import { BASE_URL, STAGING_ALLOWED_HOSTS, credentialsForRole } from "./config.js";

/**
 * Authenticate via Better Auth email/password endpoint and return session cookie header.
 * Note: Better Auth rate-limits /api/auth/sign-in/email to 5 req/min per IP in production mode.
 * Call login() in setup() for normal workload tests, or use MODULE=auth for rate-limit-aware auth tests.
 */
/** Warm-up traffic is tagged module:"warmup" so per-module numbers and the pass/fail p95 cover the measured phase only. */
function tagFor(moduleTag) {
  try {
    return exec.scenario.name === "warmup" ? "warmup" : moduleTag;
  } catch {
    return moduleTag; // setup()/teardown() have no scenario
  }
}

export function login(role = "admin") {
  const { email, password } = credentialsForRole(role);
  const res = http.post(
    `${BASE_URL}/api/auth/sign-in/email`,
    JSON.stringify({ email, password }),
    { headers: { "Content-Type": "application/json" }, tags: { module: "auth" } }
  );
  check(res, { "auth login 200": (r) => r.status === 200 });

  const cookiePairs = [];
  for (const [name, vals] of Object.entries(res.cookies || {})) {
    if (vals && vals.length > 0) {
      cookiePairs.push(`${name}=${vals[0].value}`);
    }
  }
  return cookiePairs.join("; ");
}

export function getPage(path, moduleTag, cookieHeader = "") {
  const headers = cookieHeader ? { Cookie: cookieHeader } : {};
  // k6 follows up to 10 redirects by default; verify the final URL is still an allowed staging host.
  const res = http.get(`${BASE_URL}${path}`, { headers, tags: { module: tagFor(moduleTag), phase: tagFor("measure") } });
  const hostMatch = /^[a-z]+:\/\/([^/:?#]+)/i.exec(res.url);
  const finalHost = hostMatch ? hostMatch[1].toLowerCase() : "";
  check(res, {
    [`${moduleTag} status 200`]: (r) => r.status === 200,
    [`${moduleTag} not redirected to login`]: (r) => !String(r.url).includes("/login"),
    [`${moduleTag} stayed on allowed host`]: () => STAGING_ALLOWED_HOSTS.length === 0 || STAGING_ALLOWED_HOSTS.includes(finalHost),
  });
  return res;
}

export function runDashboard(cookieHeader) {
  getPage("/", "dashboard", cookieHeader);
  sleep(1);
}

export function runCandidateLeads(cookieHeader) {
  getPage("/dashboard/candidates", "candidates", cookieHeader);
  sleep(1);
}

export function runEmployerLeads(cookieHeader) {
  getPage("/dashboard/employers", "employers", cookieHeader);
  sleep(1);
}

export function runHrServices(cookieHeader) {
  getPage("/dashboard/hr-services", "hr_services", cookieHeader);
  sleep(1);
}

export function runMetaAds(cookieHeader) {
  getPage("/dashboard/meta-ads", "meta_ads", cookieHeader);
  sleep(1);
}

export function runGoogleAds(cookieHeader) {
  getPage("/dashboard/google-ads", "google_ads", cookieHeader);
  sleep(1);
}

export function runIncomeGeneration(cookieHeader) {
  getPage("/dashboard/income", "income", cookieHeader);
  sleep(1);
}

export function runWeeklyMis(cookieHeader, includeExports = true) {
  getPage("/dashboard/weekly", "weekly_mis", cookieHeader);
  if (includeExports) {
    getPage("/api/exports/weekly?format=csv", "weekly_mis_export", cookieHeader);
  }
  sleep(1);
}

export function runMonthlyMis(cookieHeader, includeExports = true) {
  getPage("/dashboard/monthly", "monthly_mis", cookieHeader);
  if (includeExports) {
    getPage("/api/exports/monthly?format=csv", "monthly_mis_export", cookieHeader);
  }
  sleep(1);
}

export function runExportsOnly(cookieHeader) {
  getPage("/api/exports/weekly?format=csv", "export_weekly", cookieHeader);
  getPage("/api/exports/monthly?format=csv", "export_monthly", cookieHeader);
  sleep(1);
}

export function runAiAssistant(cookieHeader) {
  const headers = { "Content-Type": "application/json" };
  if (cookieHeader) headers.Cookie = cookieHeader;
  const res = http.post(
    `${BASE_URL}/api/assistant`,
    JSON.stringify({
      messages: [{ role: "user", content: "Summarize candidate leads this week." }],
    }),
    { headers, tags: { module: tagFor("ai_assistant"), phase: tagFor("measure") } }
  );
  check(res, { "ai assistant 200": (r) => r.status === 200 });
  sleep(1);
}

export function runBusinessDevelopment(cookieHeader) {
  getPage("/dashboard/business-development", "business_development_page", cookieHeader);
  getPage("/api/business-development/companies", "business_development_api", cookieHeader);
  sleep(1);
}
