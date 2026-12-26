"use client"

/**
 * The login screen's only door to the real authentication: the same Better Auth client the dashboard uses
 * (src/lib/auth-client.ts), so there is one auth system, one session cookie and one two-factor flow.
 * Both functions return `{ ok, message }`; the forms show `message` under the button.
 */
import { authClient } from "@/lib/auth-client"
import { signUpPath, siteConfig } from "@/config/site"
import { withSaveTimeout } from "@/lib/save-timeout"

export interface AuthResult {
  ok: boolean
  message?: string
  /** The account has two-factor enabled: the client plugin is already moving the browser to the verification page. */
  twoFactor?: boolean
}

/** Friendly message only: raw codes/HTTP status never reach the user (QA B3). */
const detail = (e: { message?: string; statusText?: string; code?: string; status?: number }, fallback: string) => {
  const code = (e.code || e.message || "").toUpperCase()
  if (code.includes("INVALID_EMAIL_OR_PASSWORD") || code.includes("INVALID_PASSWORD") || code.includes("USER_NOT_FOUND"))
    return "Email or password is incorrect. Check both and try again."
  if (code.includes("SIGNUP_DISABLED") || code.includes("SIGN_UP_DISABLED"))
    return "Sign-up is not available right now. Ask your administrator for an invitation, or sign in if you already have an account."
  if (code.includes("EMAIL_NOT_VERIFIED")) return "Verify your email first, then sign in."
  if (e.status === 429 || code.includes("TOO_MANY")) return "Too many attempts. Wait a minute and try again."
  if (e.status && e.status >= 500) return "The server could not complete that. Try again in a moment."
  const msg = (e.message || "").trim()
  return msg && !/^[A-Z][A-Z0-9_]+$/.test(msg) ? msg : fallback
}

type AuthError = { message: string; statusText?: string; code?: string; status?: number }
const AUTH_NO_ANSWER = "The server could not be reached. Check your connection and try again."

/** The answer of one request; a lost connection or no answer within 15 seconds becomes an ordinary error with a message. */
export async function authAnswer<T>(work: Promise<T>): Promise<T | { data: null; error: AuthError }> {
  try {
    return await withSaveTimeout(work, 15_000)
  } catch {
    return { data: null, error: { message: AUTH_NO_ANSWER } }
  }
}

/** `next` must already be a vetted same-site path (see safeRedirectPath); it is kept for the two-factor step. */
export async function signIn(credentials: { email: string; password: string; remember: boolean; next: string }): Promise<AuthResult> {
  const { data, error } = await authAnswer(
    authClient.signIn.email({
      email: credentials.email,
      password: credentials.password,
      rememberMe: credentials.remember,
    }),
  )
  if (error) return { ok: false, message: detail(error, "Sign-in failed.") }
  if (data && typeof data === "object" && "twoFactorRedirect" in data) {
    // The two-factor client plugin navigates to /login/two-factor; stash the destination for the verify step.
    try {
      sessionStorage.setItem("mis.post-2fa.next", credentials.next)
    } catch {}
    return { ok: true, twoFactor: true, message: "Two-factor verification required. Opening it now." }
  }
  return { ok: true }
}

/**
 * Google sign-in: the browser leaves for Google and comes back to `next` (a vetted same-site path). Failures and cancellations
 * come back to /login?error=<code> (see googleErrorMessage).
 */
export async function signInWithGoogle(next: string): Promise<AuthResult> {
  const { error } = await authAnswer(
    authClient.signIn.social({
      provider: "google",
      callbackURL: next,
      errorCallbackURL: `/login?next=${encodeURIComponent(next)}`,
    }),
  )
  if (error) return { ok: false, message: detail(error, "Google sign-in could not start.") }
  return { ok: true }
}

/** Sign-up with Google (Get Started page): the only place a Google account may create a Meptor account. Then the workspace set-up, as with e-mail. */
export async function signUpWithGoogle(): Promise<AuthResult> {
  const { error } = await authAnswer(
    authClient.signIn.social({
      provider: "google",
      requestSignUp: true,
      callbackURL: siteConfig.routes.setup,
      newUserCallbackURL: siteConfig.routes.setup,
      errorCallbackURL: signUpPath,
    }),
  )
  if (error) return { ok: false, message: detail(error, "Google sign-up could not start.") }
  return { ok: true }
}

/** Plain-language text for the ?error= code Better Auth or Google puts on the login page after a failed Google sign-in. */
export function googleErrorMessage(code: string | null): string | null {
  if (!code) return null
  switch (code) {
    case "access_denied":
      return "Google sign-in was cancelled. You can try again or sign in with your email and password."
    case "account_not_linked":
      return "This Google account is not connected to your Meptor account yet. Sign in with your email and password, then connect Google under Account → Security."
    case "signup_disabled":
      return "Google sign-up is not available right now, or no Meptor account uses this Google email. Ask your administrator to invite you, or sign in with your email and password."
    case "two_factor_required":
      return "Your account uses two-step verification. Sign in with your email and password."
    case "BANNED_USER":
    case "banned_user":
      return "This account is disabled. Contact your administrator."
    case "email_not_verified":
      return "Google has not verified this email address, so it cannot be used to sign in."
    default:
      return "Google sign-in did not complete. Try again, or sign in with your email and password."
  }
}

export async function requestPasswordReset(email: string): Promise<AuthResult> {
  const { error } = await authAnswer(
    authClient.requestPasswordReset({ email, redirectTo: `${window.location.origin}/login/reset-password` }),
  )
  if (error) return { ok: false, message: detail(error, "Could not send the reset email.") }
  // Same answer whether or not the address has an account, so the form cannot be used to find accounts.
  return { ok: true }
}
