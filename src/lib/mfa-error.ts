/**
 * Plain-language message for a failed authenticator (MFA) setup attempt.
 *
 * Better Auth distinguishes the causes (wrong password, TOTP already enabled,
 * expired session, rate limit, server/database failure), but the security page
 * used to collapse every failure into "Check your password and try again" — so a
 * server-side failure looked exactly like a wrong password and the admin had no
 * way to tell which side was broken. Only the error code/status are read here;
 * the server's raw message is never shown (it can contain database detail).
 */
export type MfaSetupError = { code?: string | null; status?: number | null } | null | undefined

export function mfaSetupErrorMessage(error: MfaSetupError): string {
  const code = error?.code ?? ""
  const status = error?.status ?? 0
  if (code === "INVALID_PASSWORD") return "Current password is incorrect. Check it and try again, or use Forgot password to reset it."
  if (code === "TOTP_ALREADY_ENABLED")
    return "An authenticator is already set up on this account. Sign out and sign in again; if this page still blocks you, an administrator must check the account."
  if (code === "UNAUTHORIZED" || status === 401) return "Your session has expired. Sign in again, then return here to set up the authenticator."
  if (status === 429) return "Too many attempts. Wait a minute, then try again."
  return `The server could not start authenticator setup${status ? ` (error ${status})` : ""}. This is not a password problem — try again, and if it keeps happening the server logs / database need checking.`
}
