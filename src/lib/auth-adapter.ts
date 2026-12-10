"use client"

/**
 * The login screen's only door to the real authentication: the same Better Auth client the dashboard uses
 * (src/lib/auth-client.ts), so there is one auth system, one session cookie and one two-factor flow.
 * Both functions return `{ ok, message }`; the forms show `message` under the button.
 */
import { authClient } from "@/lib/auth-client"

export interface AuthResult {
  ok: boolean
  message?: string
  /** The account has two-factor enabled: the client plugin is already moving the browser to the verification page. */
  twoFactor?: boolean
}

const detail = (e: { message?: string; statusText?: string; code?: string; status?: number }, fallback: string) =>
  [e.message || e.statusText || fallback, e.code && `code: ${e.code}`, e.status && `HTTP ${e.status}`].filter(Boolean).join(" · ")

/** `next` must already be a vetted same-site path (see safeRedirectPath); it is kept for the two-factor step. */
export async function signIn(credentials: { email: string; password: string; remember: boolean; next: string }): Promise<AuthResult> {
  const { data, error } = await authClient.signIn.email({
    email: credentials.email,
    password: credentials.password,
    rememberMe: credentials.remember,
  })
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

export async function requestPasswordReset(email: string): Promise<AuthResult> {
  const { error } = await authClient.requestPasswordReset({ email, redirectTo: `${window.location.origin}/login/reset-password` })
  if (error) return { ok: false, message: detail(error, "Could not send the reset email.") }
  // Same answer whether or not the address has an account, so the form cannot be used to find accounts.
  return { ok: true }
}
