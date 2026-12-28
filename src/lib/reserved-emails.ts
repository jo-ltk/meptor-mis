import "server-only"
import { serverEnv } from "@/config/server"

/** The account that owns the Meptor workspace (see ensureUserOrganisation in organisation-context.ts). */
export const MEPTOR_ADMIN_EMAIL = "admin@meptor.com"

/**
 * Addresses that carry rights by themselves: the Meptor administrator and the platform administrators. An address is not checked when an
 * account is created, so nobody may take one of these through sign-up, Add user or a changed address.
 */
export function isReservedEmail(email: string): boolean {
  const address = email.trim().toLowerCase()
  const platform = (serverEnv.PLATFORM_ADMIN_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase())
  return address === MEPTOR_ADMIN_EMAIL || (address !== "" && platform.includes(address))
}
