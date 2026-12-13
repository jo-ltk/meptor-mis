/**
 * Free demo workspaces: constants and rules. Pure (no server imports) so the sign-up form, the server and the tests share them.
 *
 * A demo is NOT a second licence system. A demo workspace is an ordinary organisation whose licence row (organisation_licences) has
 * a DEMO- reference, a short expiry, a small user limit and an explicit feature list. Enforcement of those limits reuses the licence
 * layer (src/lib/licence/enforcement.ts); the only thing that is new is that it also applies when LICENCE_ENFORCEMENT is off, as long
 * as demo sign-up is switched on for the deployment.
 *
 * Who is a demo user is decided on the server only: `demoAccountIdentifier(userId)` is a row in Better Auth's own `verification`
 * table that only the server writes. A client-side flag is never consulted.
 */
import { z } from "zod"
import type { Feature, LicenceTerms } from "@/lib/licence/model"

/** Vendor-hosted Meptor sites that offer free demos by default (Vercel sets VERCEL_PROJECT_PRODUCTION_URL itself). */
export const HOSTED_DEMO_SITES = ["meptor-mis.vercel.app"]

/**
 * Demo sign-up is on when a deployment says DEMO_SIGNUP=on, or by default on Meptor's own hosted site. DEMO_SIGNUP=off always wins.
 * Customer (self-hosted) installations never match the hosted site, so they stay off unless they opt in.
 */
export function demoSignupEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const flag = env.DEMO_SIGNUP?.trim().toLowerCase()
  if (flag === "on") return true
  if (flag === "off") return false
  const host = env.VERCEL_PROJECT_PRODUCTION_URL?.trim().toLowerCase()
  return env.VERCEL_ENV === "production" && !!host && HOSTED_DEMO_SITES.includes(host)
}

export const DEMO_DAYS = 14
export const DEMO_MAX_USERS = 3
export const DEMO_EDITION: LicenceTerms["edition"] = "professional"
export const DEMO_FEATURES: Feature[] = ["recruitment", "hr-services", "business-development", "dashboard-customization"]
export const DEMO_REF_PREFIX = "DEMO-"
export const DEMO_ORG_PREFIX = "Demo · "

/** A demo licence is recognised by its reference, which only this module issues (vendor and platform references start with MEP-). */
export function isDemoLicence(l: { ref: string }): boolean {
  return l.ref.startsWith(DEMO_REF_PREFIX)
}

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

/** The demo workspace name always carries the prefix, so it can never be mistaken for a customer organisation. */
export function demoOrganisationName(name: string): string {
  const clean = name.trim().replace(/^demo\s*[·\-–:]\s*/i, "")
  return `${DEMO_ORG_PREFIX}${clean}`.slice(0, 100)
}

export function demoOrganisationSlug(slug: string): string {
  const clean = slug.trim().toLowerCase().replace(/^demo-+/, "")
  return `demo-${clean}`.slice(0, 60).replace(/-+$/, "")
}

export const demoSignupSchema = z
  .object({
    name: z.string().trim().min(2, "Enter your name.").max(100),
    email: z.string().trim().pipe(z.email("Enter a valid email address.").max(200)),
    password: z.string().min(12, "Use at least 12 characters.").max(128),
    website: z.string().max(300).optional().default(""), // honeypot
  })
  .strict()
export type DemoSignupInput = z.infer<typeof demoSignupSchema>
