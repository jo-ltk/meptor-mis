import http from 'k6/http';
import { check, fail, group, sleep } from 'k6';
import exec from 'k6/execution';

const PRODUCTION_HOST = 'meptor-mis.vercel.app';
// Same production patterns as tests/load/k6/config.js — a production host must fail even if allowlisted.
const PRODUCTION_PATTERNS = ['app.meptor', 'mis.meptor', 'meptor-mis.vercel.app', 'meptor.com', 'meptor.in'];

function isProductionHost(host) {
  return PRODUCTION_PATTERNS.some((p) => host === p || host.endsWith('.' + p) || host.includes(p)) ||
    (host.includes('meptor') && !host.includes('staging') && !host.includes('preview') && !host.includes('localhost'));
}

function normalizedHost(host) {
  return host.toLowerCase().replace(/\.$/, '');
}

function validateTarget() {
  if (__ENV.STAGING_CONFIRMATION !== 'staging') {
    fail('Set STAGING_CONFIRMATION=staging only after verifying the dedicated staging deployment and database.');
  }
  if (!__ENV.STAGING_BASE_URL || !__ENV.STAGING_ALLOWED_HOSTS) {
    fail('STAGING_BASE_URL and STAGING_ALLOWED_HOSTS are required.');
  }
  let url;
  try {
    url = new URL(__ENV.STAGING_BASE_URL);
  } catch {
    fail('STAGING_BASE_URL must be a valid absolute URL.');
  }
  const host = normalizedHost(url.hostname);
  const allowed = __ENV.STAGING_ALLOWED_HOSTS.split(',').map((x) => normalizedHost(x.trim())).filter(Boolean);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) {
    fail('STAGING_BASE_URL must be a bare HTTPS origin without credentials, path, query, or fragment.');
  }
  if (isProductionHost(host) || allowed.includes(PRODUCTION_HOST) || !allowed.includes(host)) {
    fail('Target must be a non-production host explicitly listed in STAGING_ALLOWED_HOSTS.');
  }
  if (!__ENV.STAGING_QA_EMAIL || !__ENV.STAGING_QA_PASSWORD) {
    fail('Staging QA credentials are required.');
  }
  return url.origin;
}

const BASE_URL = validateTarget();
const maxVus = Number(__ENV.VUS_MAX || 50);
if (!Number.isInteger(maxVus) || maxVus < 1 || maxVus > 50) {
  fail('VUS_MAX must be an integer from 1 through 50.');
}
const ramp = Math.max(1, Number(__ENV.K6_RAMP_SECONDS || 10));
const steady = Math.max(1, Number(__ENV.K6_STEADY_SECONDS || 20));

const levels = [1, 2, 5, 10, 15, 20, 30, 40, 50].filter((n) => n <= maxVus);
const stages = [];
for (const n of levels) {
  stages.push({ duration: `${ramp}s`, target: n });
  stages.push({ duration: `${steady}s`, target: n });
}
stages.push({ duration: `${ramp}s`, target: 0 });

export const options = {
  scenarios: {
    staged_pages: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages,
      gracefulRampDown: '5s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<5000'],
  },
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(50)', 'p(90)', 'p(95)', 'p(99)'],
};

const pages = {
  dashboard: ['/'],
  candidates: ['/candidates'],
  employers: ['/employers'],
  hr_services: ['/hr-services'],
  meta_ads: ['/meta-ads'],
  google_ads: ['/google-ads'],
  income: ['/income'],
  weekly: ['/weekly'],
  monthly: ['/monthly'],
  follow_ups: ['/follow-ups'],
  business_development: ['/business-development'],
  quotations: ['/quotations'],
  work_orders: ['/work'],
  invoices: ['/invoices'],
  payments: ['/payments'],
  reports: ['/reports'],
  administration: ['/admin/users', '/admin/settings'],
};

const combinations = {
  dashboard_only: ['dashboard'],
  dashboard_candidate: ['dashboard', 'candidates'],
  dashboard_candidate_employer: ['dashboard', 'candidates', 'employers'],
  through_hr_services: ['dashboard', 'candidates', 'employers', 'hr_services'],
  through_meta_ads: ['dashboard', 'candidates', 'employers', 'hr_services', 'meta_ads'],
  through_google_ads: ['dashboard', 'candidates', 'employers', 'hr_services', 'google_ads'],
  through_income: ['dashboard', 'candidates', 'employers', 'hr_services', 'meta_ads', 'google_ads', 'income'],
  through_weekly: ['dashboard', 'candidates', 'employers', 'hr_services', 'meta_ads', 'google_ads', 'income', 'weekly'],
  through_monthly: ['dashboard', 'candidates', 'employers', 'hr_services', 'meta_ads', 'google_ads', 'income', 'weekly', 'monthly'],
  full_revised: ['dashboard', 'candidates', 'employers', 'hr_services', 'meta_ads', 'google_ads', 'income', 'weekly', 'monthly'],
  full_existing: ['dashboard', 'candidates', 'employers', 'hr_services', 'meta_ads', 'google_ads', 'income', 'weekly', 'monthly', 'follow_ups', 'business_development', 'quotations', 'work_orders', 'invoices', 'payments', 'reports', 'administration'],
  full_no_ads: ['dashboard', 'candidates', 'employers', 'hr_services', 'income', 'weekly', 'monthly'],
  full_no_heavy_reports: ['dashboard', 'candidates', 'employers', 'hr_services', 'meta_ads', 'google_ads', 'income'],
};

const profile = __ENV.PROFILE || 'full_revised';
if (!Object.hasOwn(combinations, profile)) {
  fail(`Unknown PROFILE. Supported profiles: ${Object.keys(combinations).join(', ')}`);
}

export function setup() {
  const login = http.post(
    `${BASE_URL}/api/auth/sign-in/email`,
    JSON.stringify({ email: __ENV.STAGING_QA_EMAIL, password: __ENV.STAGING_QA_PASSWORD }),
    { headers: { 'Content-Type': 'application/json', Origin: BASE_URL }, tags: { name: 'auth_sign_in' } },
  );
  if (login.status < 200 || login.status >= 300) {
    fail(`Staging authentication failed with HTTP ${login.status}; response body intentionally suppressed.`);
  }
  const cookieHeader = Object.entries(login.cookies || {})
    .flatMap(([name, values]) => values.map((cookie) => `${name}=${cookie.value}`))
    .join('; ');
  if (!cookieHeader) {
    fail('Staging sign-in returned no session cookie; cookie contents intentionally suppressed.');
  }
  const session = http.get(`${BASE_URL}/api/auth/get-session`, {
    headers: { Cookie: cookieHeader }, tags: { name: 'auth_get_session' },
  });
  if (session.status !== 200) {
    fail(`Staging session validation failed with HTTP ${session.status}; response body intentionally suppressed.`);
  }
  return { origin: BASE_URL, cookieHeader };
}

export default function stagingScenario(data) {
  const selected = combinations[profile];
  const feature = selected[Math.floor(Math.random() * selected.length)];
  const route = pages[feature][Math.floor(Math.random() * pages[feature].length)];
  group(feature, () => {
    const response = http.get(`${data.origin}${route}`, {
      headers: { Cookie: data.cookieHeader },
      redirects: 5,
      tags: { feature, name: `page_${feature}` },
    });
    if (response.status === 0 || response.status >= 500) {
      exec.test.abort(`Stopping staged load after HTTP/network failure in ${feature}; response details suppressed.`);
    }
    if (response.timings.duration > 5000) {
      exec.test.abort(`Stopping staged load after a request exceeded the 5 second latency guard in ${feature}.`);
    }
    check(response, {
      'page returned 2xx': (r) => r.status >= 200 && r.status < 300,
      'no server error': (r) => r.status < 500,
    });
  });
  sleep(1 + Math.random() * 2);
}
