import "server-only"
import { Resend } from "resend"
import { serverEnv } from "@/config/server"
import { isEmail } from "@/lib/validation"

/**
 * Transactional mail sent by the Resend SDK. Keys and sender addresses are server-only.
 *
 * Environment (set ALL of these in Vercel Production, then redeploy — env changes do not apply to a
 * running deployment):
 *   RESEND_API_KEY          Resend API key (secret).
 *   MAIL_FROM               Sender for password-reset + invitation mail, e.g. `Meptor MIS <no-reply@your-domain>`.
 *   DEMO_REQUEST_FROM_EMAIL Sender for demo/contact notifications.
 *   DEMO_REQUEST_TO_EMAIL   Business inbox that receives demo/contact notifications.
 * The two sender variables fall back to each other, so one correctly set sender unblocks both flows;
 * historically they were independent, which is how demo mail could work while password reset silently
 * had no sender (or the reverse). In production the sender domain must be verified in Resend —
 * `onboarding@resend.dev` is rejected here instead of failing obscurely at the provider.
 *
 * Email must never fail silently: configuration problems name the exact variables, provider failures
 * are logged with the safe provider error name/status, transient failures are retried, and the last
 * outcome is exposed to the health endpoint (see emailHealth) and the demo-requests admin page.
 */

type Env = Record<string, string | undefined>

/** A configuration problem: which variable, and what is wrong with it. Never carries the value. */
export type EmailConfigProblem = { variable: string; problem: "missing" | "invalid" | "unverified_sender" }

export class EmailNotConfiguredError extends Error {
  readonly problems: EmailConfigProblem[]
  constructor(problems: EmailConfigProblem[] = []) {
    super(
      problems.length
        ? `Email is not configured: ${problems.map((p) => `${p.variable} (${p.problem.replaceAll("_", " ")})`).join(", ")}.`
        : "Email sending is not configured.",
    )
    this.name = "EmailNotConfiguredError"
    this.problems = problems
  }
}

/** Provider rejected/failed the send. Carries only safe diagnostics (status + Resend error name). */
export class EmailDeliveryError extends Error {
  readonly statusCode: number | null
  readonly providerName: string | null
  readonly transient: boolean
  constructor(statusCode: number | null, providerName: string | null, transient: boolean) {
    super(`Email provider rejected the request${statusCode ? ` (HTTP ${statusCode}${providerName ? `, ${providerName}` : ""})` : ""}.`)
    this.name = "EmailDeliveryError"
    this.statusCode = statusCode
    this.providerName = providerName
    this.transient = transient
  }
}

/** Trim whitespace and one pair of surrounding quotes — both are common Vercel paste accidents. */
function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  if (!trimmed) return undefined
  const unquoted =
    trimmed.length >= 2 && ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'")))
      ? trimmed.slice(1, -1).trim()
      : trimmed
  return unquoted || undefined
}

const senderAddress = (sender: string) => sender.match(/<([^<>]+)>/)?.[1]?.trim() ?? sender

function senderProblems(variable: string, sender: string | undefined, env: Env): EmailConfigProblem[] {
  if (!sender) return [{ variable, problem: "missing" }]
  const address = senderAddress(sender)
  if (!isEmail(address)) return [{ variable, problem: "invalid" }]
  if (env.NODE_ENV === "production" && address.toLowerCase().endsWith("@resend.dev")) {
    return [{ variable, problem: "unverified_sender" }]
  }
  return []
}

/**
 * Sender for a flow: its own variable first, the other flow's as fallback. Returns the variable that
 * supplied it so problems can name the right one.
 */
function resolveSender(primary: "MAIL_FROM" | "DEMO_REQUEST_FROM_EMAIL", env: Env) {
  const fallback = primary === "MAIL_FROM" ? "DEMO_REQUEST_FROM_EMAIL" : "MAIL_FROM"
  const own = clean(env[primary])
  if (own) return { variable: primary, sender: own }
  const other = clean(env[fallback])
  if (other) return { variable: fallback, sender: other }
  return { variable: primary, sender: undefined }
}

function apiKeyProblems(env: Env): EmailConfigProblem[] {
  return clean(env.RESEND_API_KEY) ? [] : [{ variable: "RESEND_API_KEY", problem: "missing" }]
}

/** Problems blocking password-reset / invitation mail (empty = configured). Names only, no values. */
export function transactionalEmailProblems(env: Env = serverEnv): EmailConfigProblem[] {
  const { variable, sender } = resolveSender("MAIL_FROM", env)
  return [...apiKeyProblems(env), ...senderProblems(variable, sender, env)]
}

/** Problems blocking demo/contact notification mail (empty = configured). Names only, no values. */
export function demoEmailProblems(env: Env = serverEnv): EmailConfigProblem[] {
  const problems = apiKeyProblems(env)
  const to = clean(env.DEMO_REQUEST_TO_EMAIL)
  if (!to) problems.push({ variable: "DEMO_REQUEST_TO_EMAIL", problem: "missing" })
  else if (!isEmail(to)) problems.push({ variable: "DEMO_REQUEST_TO_EMAIL", problem: "invalid" })
  const { variable, sender } = resolveSender("DEMO_REQUEST_FROM_EMAIL", env)
  return [...problems, ...senderProblems(variable, sender, env)]
}

/** Validated demo-notification settings, or throws EmailNotConfiguredError naming every problem. */
export function demoEmailSettings(env: Env = serverEnv): { to: string; from: string } {
  const problems = demoEmailProblems(env)
  if (problems.length) throw new EmailNotConfiguredError(problems)
  return { to: clean(env.DEMO_REQUEST_TO_EMAIL)!, from: resolveSender("DEMO_REQUEST_FROM_EMAIL", env).sender! }
}

/**
 * Last real send outcome on this instance (no address, subject or key is kept), so health can report
 * a provider rejection (e.g. unverified domain, bad key) instead of "configured" forever.
 */
type EmailOutcome = { ok: boolean; kind: "ok" | "config" | "auth" | "provider" | "transient"; at: number }
const outcomeStore = globalThis as { __misEmailOutcome?: EmailOutcome }

function recordOutcome(ok: boolean, kind: EmailOutcome["kind"]) {
  outcomeStore.__misEmailOutcome = { ok, kind, at: Date.now() }
}

export type EmailHealth = "unconfigured" | "misconfigured" | "configured_unverified" | "ok" | "failing"

/**
 * Email health without calling the provider: configuration of BOTH flows plus the last real send's
 * outcome. `problems` names the variables to fix in Vercel (never values), so a broken setup is
 * visible on /api/health/ready and in admin instead of only as mail that never arrives.
 */
export function emailHealth(env: Env = serverEnv): { status: EmailHealth; problems: EmailConfigProblem[] } {
  const seen = new Set<string>()
  const problems = [...transactionalEmailProblems(env), ...demoEmailProblems(env)].filter((p) => {
    const key = `${p.variable}:${p.problem}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  if (problems.length) {
    const nothingSet = !clean(env.RESEND_API_KEY) && !clean(env.MAIL_FROM) && !clean(env.DEMO_REQUEST_FROM_EMAIL)
    return { status: nothingSet ? "unconfigured" : "misconfigured", problems }
  }
  const last = outcomeStore.__misEmailOutcome
  if (!last) return { status: "configured_unverified", problems }
  if (last.ok) return { status: "ok", problems }
  return { status: last.kind === "config" || last.kind === "auth" ? "misconfigured" : "failing", problems }
}

const RETRY_DELAYS_MS = [250, 750]
/** The Resend SDK sends without a time limit, and people wait for these mails: one try, and all tries together. */
const ATTEMPT_LIMIT_MS = 5_000
const TOTAL_LIMIT_MS = 10_000
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function withinLimit<T>(send: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new EmailDeliveryError(null, "timeout", true)), ms)
  })
  try {
    return await Promise.race([send, limit])
  } finally {
    clearTimeout(timer)
  }
}

export async function sendEmail({
  to,
  subject,
  html,
  text,
  from,
  replyTo,
  idempotencyKey,
  retryDelaysMs = RETRY_DELAYS_MS,
}: {
  to: string
  subject: string
  html: string
  text: string
  from?: string
  replyTo?: string
  idempotencyKey?: string
  /** Test seam: backoff between transient retries. Production uses the default. */
  retryDelaysMs?: number[]
}): Promise<string> {
  const apiKey = clean(serverEnv.RESEND_API_KEY)
  const sender = clean(from) ?? resolveSender("MAIL_FROM", serverEnv).sender
  const problems = [...apiKeyProblems(serverEnv), ...senderProblems(from ? "DEMO_REQUEST_FROM_EMAIL" : "MAIL_FROM", sender, serverEnv)]
  if (!apiKey || !sender || problems.length) {
    recordOutcome(false, "config")
    console.error(`[email] NOT SENT — configuration problem: ${problems.map((p) => `${p.variable} (${p.problem})`).join(", ")}`)
    throw new EmailNotConfiguredError(problems)
  }

  const resend = new Resend(apiKey)
  // One idempotency key per logical email, reused across retries, so a retry after a lost
  // acknowledgement cannot deliver the same mail twice.
  const key = idempotencyKey ?? `mis/${crypto.randomUUID()}`
  let lastError: EmailDeliveryError | null = null
  const deadline = Date.now() + TOTAL_LIMIT_MS
  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
    if (attempt > 0) {
      const delay = retryDelaysMs[attempt - 1]
      if (Date.now() + delay >= deadline) break
      await sleep(delay)
    }
    try {
      const { data, error } = await withinLimit(
        resend.emails.send(
          { from: sender, to: [to], subject, html, text, ...(replyTo ? { replyTo } : {}) },
          { idempotencyKey: key },
        ),
        Math.max(1, Math.min(ATTEMPT_LIMIT_MS, deadline - Date.now())),
      )
      if (!error && data?.id) {
        recordOutcome(true, "ok")
        return data.id
      }
      const statusCode = typeof error?.statusCode === "number" ? error.statusCode : null
      const providerName = typeof error?.name === "string" ? error.name : null
      // 429/5xx (and a response with no status) may succeed on retry; 4xx validation/auth will not.
      const transient = statusCode === null || statusCode === 429 || statusCode >= 500
      lastError = new EmailDeliveryError(statusCode, providerName, transient)
    } catch (e) {
      // No answer in time, or a network/DNS/TLS failure reaching Resend: transient by nature. Never log the raw error —
      // it can embed request details; the class of failure is enough with the attempt count.
      lastError = e instanceof EmailDeliveryError ? e : new EmailDeliveryError(null, "network_error", true)
    }
    if (!lastError.transient) break
  }

  const failure = lastError!
  recordOutcome(false, failure.statusCode === 401 || failure.statusCode === 403 ? "auth" : failure.transient ? "transient" : "provider")
  console.error(
    `[email] SEND FAILED — provider status=${failure.statusCode ?? "network"} name=${failure.providerName ?? "unknown"} transient=${failure.transient}` +
      (failure.statusCode === 403
        ? " (403 usually means the sender domain is not verified in Resend, or the API key cannot send from it)"
        : failure.statusCode === 401
          ? " (401 usually means RESEND_API_KEY is wrong or revoked)"
          : ""),
  )
  throw failure
}

export async function sendPasswordResetEmail(to: string, url: string) {
  try {
    await sendEmail({
      to,
      subject: "Reset your Meptor MIS password",
      text: `We received a request to reset your Meptor MIS password.\n\nOpen this link to choose a new password (valid for 1 hour):\n${url}\n\nIf you did not ask for this, you can ignore this email.`,
      html: `<p>We received a request to reset your Meptor MIS password.</p><p><a href="${url}">Choose a new password</a> (valid for 1 hour).</p><p>If you did not ask for this, you can ignore this email.</p>`,
    })
  } catch (error) {
    // The forgot-password form deliberately answers the same whether or not the account exists, so
    // this log line (plus emailHealth) is where a broken reset mail must be visible. No address/token.
    console.error(
      `[email] PASSWORD RESET NOT SENT — ${error instanceof EmailNotConfiguredError ? error.message : error instanceof EmailDeliveryError ? error.message : "unexpected error"}`,
    )
    throw error
  }
}
