/**
 * Free demo workspaces: constants and rules. Pure (no server imports) so the sign-up form, the server and the tests share them.
 *
 * A demo is NOT a second licence system. A demo workspace is an ordinary organisation whose licence row (organisation_licences) has
 * a DEMO- reference, a short expiry, a small user limit and an explicit feature list. Enforcement of those limits reuses the licence
 * layer (src/lib/licence/enforcement.ts); the only thing that is new is that it also applies when LICENCE_ENFORCEMENT is off,
 * whether or not demo sign-up is currently open, so closing sign-up never upgrades a demo workspace.
 *
 * Who is a demo user is decided on the server only: `demoAccountIdentifier(userId)` is a row in Better Auth's own `verification`
 * table that only the server writes. A client-side flag is never consulted.
 */
import { z } from "zod"
import { serverEnv } from "@/config/server"
import { isPreviewEmail } from "@/lib/demo-roles"
import type { Feature, LicenceTerms } from "@/lib/licence/model"

/**
 * Public demo sign-up is ON by default for the current testing period (owner-approved
 * 2026-12-20): anyone may create an account, which gets its own isolated demo
 * organisation (see service.ts) and never access to Meptor's own data.
 *
 * Turn it OFF again with DEMO_SIGNUP=off in the deployment env and redeploy/restart;
 * the sign-up pages and POST /api/demo/start read this at request time. DEMO_SIGNUP=on
 * forces it on. Any other non-empty value fails closed (off), so a typo cannot leave
 * sign-up open by accident. The dedicated recruitment-client deployment
 * (MEPTOR_CLIENT_PROFILE=recruitment) stays closed unless DEMO_SIGNUP=on is set
 * explicitly there. Turning sign-up off never lifts demo-licence limits on workspaces
 * already created (src/lib/licence/enforcement.ts).
 */
export function demoSignupEnabled(env: Record<string, string | undefined> = serverEnv): boolean {
  const v = env.DEMO_SIGNUP?.trim().toLowerCase()
  if (v) return v === "on" || v === "true" || v === "yes" || v === "1"
  return env.MEPTOR_CLIENT_PROFILE?.trim().toLowerCase() !== "recruitment"
}

export const DEMO_DAYS = 14
export const DEMO_MAX_USERS = 3
export const DEMO_EDITION: LicenceTerms["edition"] = "professional"
export const DEMO_FEATURES: Feature[] = ["recruitment", "hr-services", "business-development", "dashboard-customization"]
export const DEMO_REF_PREFIX = "DEMO-"

/** A demo licence is recognised by its reference, which only this module issues (vendor and platform references start with MEP-). */
export function isDemoLicence(l: { ref: string }): boolean {
  return l.ref.startsWith(DEMO_REF_PREFIX)
}

/** What a trial workspace is told about its licence: the same words in the banner and on the Licence page. */
export const trialMessage = ({ writable, ends }: { writable: boolean; ends: string | null }) =>
  !writable
    ? "Your trial has ended, so this workspace is read-only."
    : ends
      ? `This workspace is on a trial. It ends on ${ends}.`
      : "This workspace is on a trial."

export function newDemoRef(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
  const chars = Array.from(random(8), (b) => alphabet[b % alphabet.length])
  return `${DEMO_REF_PREFIX}${chars.slice(0, 4).join("")}-${chars.slice(4, 8).join("")}`
}

export const demoExpiry = (now: Date) => new Date(now.getTime() + DEMO_DAYS * 24 * 60 * 60 * 1000)

export function demoTerms(customerName: string, now: Date): LicenceTerms {
  return { customerName, edition: DEMO_EDITION, features: DEMO_FEATURES, maxUsers: DEMO_MAX_USERS, expiresAt: demoExpiry(now) }
}

/** `verification.identifier` of the server-written marker that says "this account was created through demo sign-up". */
export const demoAccountIdentifier = (userId: string) => `meptor-demo-account:${userId}`

/**
 * The workspace keeps the name and address the person typed. A trial workspace is recognised by its DEMO- licence reference
 * (isDemoLicence), never by its name, so no prefix is needed.
 */
export function demoOrganisationName(name: string): string {
  return name.trim().slice(0, 100)
}

export function demoOrganisationSlug(slug: string): string {
  return slug.trim().toLowerCase().slice(0, 60).replace(/-+$/, "")
}

export const demoSignupSchema = z
  .object({
    name: z.string().trim().min(2, "Enter your name.").max(100),
    email: z.string().trim().pipe(z.email("Enter a valid email address.").max(200)).refine((v) => !isPreviewEmail(v) && v.toLowerCase() !== "admin@meptor.com", "Use a different email address."),
    password: z.string().min(12, "Use at least 12 characters.").max(128),
    website: z.string().max(300).optional().default(""), // honeypot
  })
  .strict()
export type DemoSignupInput = z.infer<typeof demoSignupSchema>
