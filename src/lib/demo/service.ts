/**
 * Free demo workspaces. Server only. See model.ts for the rules.
 *
 * Nothing here creates a second sign-in system or a second licence system:
 *  - the account is created by Better Auth's own server API (the same call the Add user action uses), with the lowest platform role;
 *  - the workspace is created by the same createOrganisationForUser as every organisation;
 *  - the licence is an ordinary organisation_licences row (grantDemoLicence) that the existing enforcement layer applies.
 */
import "server-only"
import { and, eq } from "drizzle-orm"
import { getAuthDb } from "@/db"
import { user, verification } from "@/db/schema"
import { getAuth } from "@/lib/auth"
import { grantDemoLicence, readLicence } from "@/lib/licence/service"
import { listUserOrganisations, withOrganisationContext } from "@/lib/organisation-context"
import { isReservedEmail } from "@/lib/reserved-emails"
import { demoAccountIdentifier, type DemoSignupInput } from "./model"

const TEN_YEARS_MS = 10 * 365 * 24 * 60 * 60 * 1000

export type CreateDemoAccountResult = { ok: true; userId: string } | { ok: false; code: "exists" | "failed" }

/** Creates the demo user (global role "viewer": no platform authority, no administrator rights anywhere) and records the server-side marker. */
export async function createDemoAccount(input: Pick<DemoSignupInput, "name" | "email" | "password">): Promise<CreateDemoAccountResult> {
  const email = input.email.toLowerCase()
  if (isReservedEmail(email)) return { ok: false, code: "exists" }
  let userId: string
  try {
    const res = await getAuth().api.createUser({ body: { email, password: input.password, name: input.name, role: "viewer" } })
    userId = res.user.id
  } catch (e) {
    const msg = e instanceof Error ? e.message : ""
    if (/already exists|exist|unique/i.test(msg)) return { ok: false, code: "exists" }
    console.error("[demo] account creation failed:", e instanceof Error ? e.name : "UnknownError")
    return { ok: false, code: "failed" }
  }
  try {
    await getAuthDb()
      .insert(verification)
      .values({
        id: crypto.randomUUID(),
        identifier: demoAccountIdentifier(userId),
        value: "demo",
        expiresAt: new Date(Date.now() + TEN_YEARS_MS),
      })
  } catch {
    console.error("[demo] account marker could not be written")
    // Without the marker the account would be an ordinary one; do not leave it behind.
    await getAuthDb()
      .delete(user)
      .where(eq(user.id, userId))
      .catch(() => {})
    return { ok: false, code: "failed" }
  }
  return { ok: true, userId }
}

/** True when this account was created through demo sign-up. The marker is written only by createDemoAccount. */
export async function isDemoAccount(userId: string): Promise<boolean> {
  const rows = await getAuthDb()
    .select({ id: verification.id })
    .from(verification)
    .where(and(eq(verification.identifier, demoAccountIdentifier(userId)), eq(verification.value, "demo")))
    .limit(1)
  return rows.length > 0
}

/**
 * Makes sure the demo user's workspace has its demo licence. Idempotent and never touches an existing licence of any kind: a workspace that
 * already has a licence (demo or customer) is left exactly as it is.
 */
export async function ensureDemoLicence(userId: string, organisationId: string, organisationName: string): Promise<void> {
  await withOrganisationContext(userId, organisationId, async (tx) => {
    if (await readLicence(tx, organisationId)) return
    const r = await grantDemoLicence(tx, { organisationId, userId, customerName: organisationName })
    if (!r.ok && r.code !== "exists") throw new Error(`Demo licence could not be granted (${r.code}).`)
  })
}

/** A demo account owns at most one workspace. */
export async function demoWorkspaceOf(userId: string) {
  return (await listUserOrganisations(userId))[0] ?? null
}
