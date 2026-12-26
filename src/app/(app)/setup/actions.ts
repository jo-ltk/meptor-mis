"use server"

import crypto from "node:crypto"
import { eq, sql } from "drizzle-orm"
import { z } from "zod"
import { getAuthDb } from "@/db"
import { ensureDatabase } from "@/db/bootstrap"
import { user } from "@/db/schema"
import { audit } from "@/lib/audit"
import { getAuth } from "@/lib/auth"
import { createOrganisationForUser, OrganisationConflictError } from "@/lib/organisation-context"

const schema = z.object({
  token: z.string().min(1),
  name: z.string().trim().min(2).max(100),
  email: z.email(),
  password: z.string().min(12, "Use at least 12 characters.").max(128),
})

export type SetupResult = { ok: true } | { ok: false; error: string }

export async function userCount() {
  await ensureDatabase()
  // The user table belongs to the auth role: the runtime role has no (signed-out) row access, so counting with it would always
  // return 0 and leave /setup open forever. Use the auth connection (meptor_auth) - the same one Better Auth uses.
  const [{ n }] = await getAuthDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(user)
  return n
}

/** Creates the first administrator. Only works while there are no users and SETUP_TOKEN matches. */
export async function createInitialAdmin(input: z.infer<typeof schema>): Promise<SetupResult> {
  const parsed = schema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Please check the form." }
  const expected = process.env.SETUP_TOKEN
  if (!expected)
    return { ok: false, error: "Setup is disabled. Set SETUP_TOKEN in the environment or use the command line (pnpm admin:create)." }
  const a = Buffer.from(parsed.data.token)
  const b = Buffer.from(expected)
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, error: "The setup token is not correct." }
  if ((await userCount()) > 0) return { ok: false, error: "Setup has already been completed. Please sign in." }
  let userId: string | null = null
  try {
    const res = await getAuth().api.createUser({
      body: { email: parsed.data.email.toLowerCase(), password: parsed.data.password, name: parsed.data.name, role: "admin" },
    })
    userId = res.user.id
    // Every audit row is tenant-scoped (RLS: organisation_id = current org), so the first administrator needs an organisation
    // before the event can be recorded. Create it through the privileged SECURITY DEFINER boundary, then audit inside it.
    // Failures propagate: setup must not report success without its audit record.
    const create = (slug: string) => createOrganisationForUser({ userId: res.user.id, name: "Primary organisation", slug })
    const org = await create("primary").catch((e: unknown) => {
      // An earlier try that failed after this step has taken the address.
      if (e instanceof OrganisationConflictError) return create(`primary-${crypto.randomBytes(3).toString("hex")}`)
      throw e
    })
    await audit({
      organisationId: org.organisationId,
      userId: res.user.id,
      userEmail: res.user.email,
      action: "setup.initial_admin",
      entity: "user",
      entityId: res.user.id,
    })
    return { ok: true }
  } catch (e) {
    // Keep only the error type; adapter messages can include user data or query details.
    console.error("[setup] initial administrator creation failed:", e instanceof Error ? e.name : "UnknownError")
    // Setup only runs while there are no users: a half-made account would block the next try.
    if (userId)
      await getAuthDb()
        .delete(user)
        .where(eq(user.id, userId))
        .catch((err: unknown) => console.error("[setup] account not removed:", err instanceof Error ? err.name : "UnknownError"))
    return { ok: false, error: "The administrator could not be created. Please try again." }
  }
}
