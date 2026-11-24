/**
 * Deployment profile. `MEPTOR_CLIENT_PROFILE=recruitment` gives the focused recruitment-client MIS (Dashboard, Candidate /
 * Employer / HR service leads, Income Generation, Weekly and Monthly MIS, Excel imports and exports). Unset (or any other
 * value) keeps the original full application, so other deployments are unaffected.
 *
 * The profile only changes what is *offered*: navigation, shortcuts, the dashboard and the pages the proxy lets through.
 * It never touches data, permissions or row-level security. Client-safe (no server imports); read the env on the server and
 * pass the result to client components.
 */

export const CLIENT_PROFILES = ["full", "recruitment"] as const
export type ClientProfile = (typeof CLIENT_PROFILES)[number]

export function clientProfile(env: Record<string, string | undefined> = process.env): ClientProfile {
  return env.MEPTOR_CLIENT_PROFILE?.trim().toLowerCase() === "recruitment" ? "recruitment" : "full"
}

/** Modules this client does not use: the full BD CRM, quotations, work orders, invoices, payments and the AI assistant. */
export const RECRUITMENT_HIDDEN_PREFIXES = [
  "/business-development",
  "/companies",
  "/enquiries",
  "/quotations",
  "/work",
  "/invoices",
  "/payments",
  "/api/business-development",
  "/api/assistant",
] as const

export function pathHiddenForProfile(profile: ClientProfile, pathname: string): boolean {
  if (profile !== "recruitment") return false
  return RECRUITMENT_HIDDEN_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + "/"))
}

/** The AI assistant is not part of the recruitment-client MIS. */
export function assistantEnabled(profile: ClientProfile): boolean {
  return profile !== "recruitment"
}
