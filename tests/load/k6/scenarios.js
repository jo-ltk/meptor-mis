import { assertStagingTarget } from "./config.js"
import {
  login,
  runDashboard,
  runCandidateLeads,
  runEmployerLeads,
  runHrServices,
  runMetaAds,
  runGoogleAds,
  runIncomeGeneration,
  runWeeklyMis,
  runMonthlyMis,
  runExportsOnly,
  runAiAssistant,
  runBusinessDevelopment,
} from "./modules.js"

const VUS = Number(__ENV.STAGE_VUS || 1)
const DURATION = __ENV.STAGE_DURATION || "60s"
const PROFILE = (__ENV.PROFILE || "B").toUpperCase() // A = Existing, B = Revised
const COMBO = Number(__ENV.COMBO || 11) // 1..11
const REMOVE = (__ENV.REMOVE || "none").toLowerCase() // none|ai|ads|charts|exports|reports
const MODULE = (__ENV.MODULE || "all").toLowerCase()
const ROLE = (__ENV.ROLE || "admin").toLowerCase()

const WARMUP = __ENV.STAGE_WARMUP || "30s"

export const options = {
  scenarios: {
    // Warm-up: wakes serverless instances, DB sockets and caches. Excluded from thresholds (module/phase tag "warmup").
    warmup: { executor: "constant-vus", vus: VUS, duration: WARMUP, exec: "run", gracefulStop: "60s" },
    measure: {
      executor: "constant-vus",
      vus: VUS,
      duration: DURATION,
      startTime: `${parseDuration(WARMUP) + 65}s`,
      exec: "run",
      gracefulStop: "60s",
    },
  },
  thresholds: {
    "http_req_duration{phase:measure}": [{ threshold: "p(95)<5000", abortOnFail: true, delayAbortEval: "30s" }],
    "http_req_failed{phase:measure}": [{ threshold: "rate<0.01", abortOnFail: true, delayAbortEval: "15s" }],
    // Per-module sub-metrics (measured phase only) so the summary shows which module is slow.
    ...Object.fromEntries(
      [
        "dashboard",
        "candidates",
        "employers",
        "hr_services",
        "meta_ads",
        "google_ads",
        "income",
        "weekly_mis",
        "weekly_mis_export",
        "monthly_mis",
        "monthly_mis_export",
        "ai_assistant",
      ].map((m) => [`http_req_duration{module:${m}}`, ["max>=0"]]),
    ),
    checks: ["rate>0.999"],
  },
  summaryTrendStats: ["avg", "med", "p(95)", "max"],
}

function parseDuration(d) {
  // Accepts k6 duration syntax including compounds like "2m30s"; falls back to 30s for anything else.
  if (!/^\d+(?:\.\d+)?(?:ms|s|m|h)(?:\d+(?:\.\d+)?(?:ms|s|m|h))*$/.test(d)) return 30
  let total = 0
  const re = /(\d+(?:\.\d+)?)(ms|s|m|h)/g
  let m
  while ((m = re.exec(d)) !== null) {
    const n = Number(m[1])
    total += m[2] === "h" ? n * 3600 : m[2] === "m" ? n * 60 : m[2] === "ms" ? n / 1000 : n
  }
  return total
}

export function setup() {
  assertStagingTarget()
  const cookieHeader = login(ROLE)
  if (!cookieHeader) {
    throw new Error(`ABORT: Staging login failed for role=${ROLE}. Check credentials and staging URL.`)
  }
  return { cookieHeader }
}

export function run(data) {
  const cookieHeader = data.cookieHeader

  if (MODULE !== "all") {
    switch (MODULE) {
      case "auth":
        return login(ROLE)
      case "dashboard":
        return runDashboard(cookieHeader)
      case "candidates":
        return runCandidateLeads(cookieHeader)
      case "employers":
        return runEmployerLeads(cookieHeader)
      case "hr_services":
        return runHrServices(cookieHeader)
      case "meta_ads":
        return runMetaAds(cookieHeader)
      case "google_ads":
        return runGoogleAds(cookieHeader)
      case "income":
        return runIncomeGeneration(cookieHeader)
      case "weekly_mis":
        return runWeeklyMis(cookieHeader, REMOVE !== "exports")
      case "monthly_mis":
        return runMonthlyMis(cookieHeader, REMOVE !== "exports")
      case "exports":
        return runExportsOnly(cookieHeader)
      case "ai":
        return runAiAssistant(cookieHeader)
      case "bd":
        return runBusinessDevelopment(cookieHeader)
      default:
        return runDashboard(cookieHeader)
    }
  }

  // Feature-combination & feature-removal workload
  if (REMOVE !== "charts") runDashboard(cookieHeader)
  if (COMBO >= 2) runCandidateLeads(cookieHeader)
  if (COMBO >= 3) runEmployerLeads(cookieHeader)
  if (COMBO >= 4) runHrServices(cookieHeader)
  if (COMBO >= 5 && REMOVE !== "ads") runMetaAds(cookieHeader)
  if (COMBO >= 6 && REMOVE !== "ads") runGoogleAds(cookieHeader)
  if (COMBO >= 7) runIncomeGeneration(cookieHeader)
  if (COMBO >= 8 && REMOVE !== "reports") runWeeklyMis(cookieHeader, REMOVE !== "exports")
  if (COMBO >= 9 && REMOVE !== "reports") runMonthlyMis(cookieHeader, REMOVE !== "exports")
  if (COMBO >= 10 && REMOVE !== "ai") runAiAssistant(cookieHeader)

  if (PROFILE === "A" && COMBO === 11) {
    runBusinessDevelopment(cookieHeader)
  }
}
