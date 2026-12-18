/**
 * Organisation onboarding boundaries (real PostgreSQL, restricted runtime role).
 *
 * Proves that:
 *  - the runtime role cannot insert tenant rows directly without a verified context;
 *  - organisation creation goes through the SECURITY DEFINER boundary;
 *  - invitation acceptance is email-checked, atomic and cannot be used for another user;
 *  - tenant-owned integration rows are only visible/writable inside a verified org context.
 */
import { createHash, randomUUID } from "node:crypto"
import { SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { appClient, ensureVerified, ownerClient } from "./env"

const DENIED = { code: "42501" }

export function onboardingSuite() {
  describe("Organisation onboarding boundaries (real PostgreSQL)", () => {
    const owner = ownerClient(2)
    const app = appClient(3)
    const creatorId = `onboarding_creator_${randomUUID()}`
    const inviteeId = `onboarding_invitee_${randomUUID()}`
    const outsiderId = `onboarding_outsider_${randomUUID()}`
    let orgId = ""
    let tokenHash = ""
    const key = Buffer.from("79c6625a68e0230944f4e2d95eed936a7579091d66ee67cb66923e398baf09c1", "hex")

    const tokenFor = async (userId: string, organisationId: string) => {
      const now = Math.floor(Date.now() / 1000)
      return new SignJWT({ org_id: organisationId })
        .setProtectedHeader({ alg: "HS256", typ: "JWT", kid: "onboarding-test" })
        .setIssuer("meptor-mis")
        .setAudience("meptor-mis-db")
        .setSubject(userId)
        .setIssuedAt(now)
        .setExpirationTime(now + 120)
        .sign(key)
    }

    beforeAll(async () => {
      await ensureVerified()
      await owner`
        INSERT INTO identity_verification_keys (key_id, secret)
        VALUES ('onboarding-test', ${key})
        ON CONFLICT (key_id) DO UPDATE SET secret = excluded.secret
      `
      await owner`
        INSERT INTO "user" (id, name, email, role)
        VALUES
          (${creatorId}, 'Onboarding Creator', ${`${creatorId}@example.com`}, 'admin'),
          (${inviteeId}, 'Onboarding Invitee', ${`${inviteeId}@example.com`}, 'viewer'),
          (${outsiderId}, 'Onboarding Outsider', ${`${outsiderId}@example.com`}, 'viewer')
        ON CONFLICT (id) DO NOTHING
      `
    })

    afterAll(async () => {
      if (orgId) await owner`DELETE FROM organisations WHERE id = ${orgId}`
      await owner`DELETE FROM "user" WHERE id IN (${creatorId}, ${inviteeId}, ${outsiderId})`
      await Promise.allSettled([owner.end(), app.end()])
    })

    it("denies direct tenant inserts by the runtime role without a verified context", async () => {
      await expect(app`INSERT INTO organisations (name, slug) VALUES ('Rogue Org', ${`rogue-${randomUUID()}`})`).rejects.toMatchObject(
        DENIED,
      )
    })

    it("creates an organisation, owner membership and default settings through the SECURITY DEFINER boundary", async () => {
      const slug = `onboarding-${randomUUID().slice(0, 8)}`
      const [created] =
        await app`SELECT organisation_id, slug, name, is_default FROM public.app_create_organisation(${creatorId}, 'Onboarding Test Org', ${slug})`
      expect(created.name).toBe("Onboarding Test Org")
      expect(created.slug).toBe(slug)
      expect(created.is_default).toBe(true)
      orgId = created.organisation_id

      const [member] =
        await owner`SELECT role, is_default FROM organisation_members WHERE organisation_id = ${orgId} AND user_id = ${creatorId}`
      expect(member).toMatchObject({ role: "owner", is_default: true })

      const [settings] = await owner`SELECT currency, data_mode FROM organisation_settings WHERE organisation_id = ${orgId}`
      expect(settings).toMatchObject({ currency: "INR", data_mode: "live" })
    })

    it("accepts an invitation only for the invited email and records membership atomically", async () => {
      const raw = `invite-${randomUUID()}`
      tokenHash = createHash("sha256").update(raw).digest("hex")
      await owner`
        INSERT INTO organisation_invitations
          (organisation_id, email, role, token_hash, invited_by_user_id, status, expires_at)
        VALUES
          (${orgId}, ${`${inviteeId}@example.com`}, 'employee', ${tokenHash}, ${creatorId}, 'pending', now() + interval '1 day')
      `

      // Wrong account cannot consume the invitation.
      const wrong = await app`SELECT organisation_id, role FROM public.app_accept_invitation(${outsiderId}, ${tokenHash})`
      expect(wrong).toHaveLength(0)
      const [stillPending] = await owner`SELECT status FROM organisation_invitations WHERE token_hash = ${tokenHash}`
      expect(stillPending.status).toBe("pending")

      const accepted = await app`SELECT organisation_id, role FROM public.app_accept_invitation(${inviteeId}, ${tokenHash})`
      expect(accepted).toHaveLength(1)
      expect(accepted[0]).toMatchObject({ organisation_id: orgId, role: "employee" })

      const [member] = await owner`SELECT role FROM organisation_members WHERE organisation_id = ${orgId} AND user_id = ${inviteeId}`
      expect(member.role).toBe("employee")

      const [invitation] = await owner`SELECT status FROM organisation_invitations WHERE token_hash = ${tokenHash}`
      expect(invitation.status).toBe("accepted")

      // A used invitation cannot be accepted again.
      const replay = await app`SELECT organisation_id, role FROM public.app_accept_invitation(${inviteeId}, ${tokenHash})`
      expect(replay).toHaveLength(0)
    })

    it("exposes tenant integration rows only inside a verified organisation context", async () => {
      // Without a context the restrictive RLS policy hides every row.
      const hidden = await app`SELECT id FROM organisation_integrations WHERE organisation_id = ${orgId}`
      expect(hidden).toHaveLength(0)

      const token = await tokenFor(creatorId, orgId)
      const inserted = await app.begin(async (tx) => {
        await tx`SELECT set_config('app.identity_token', ${token}, true)`
        return tx`
          INSERT INTO organisation_integrations (organisation_id, provider, status, secret_hint)
          VALUES (${orgId}, 'resend', 'configured', '••••1234')
          RETURNING id
        `
      })
      expect(inserted).toHaveLength(1)

      const visible = await app.begin(async (tx) => {
        await tx`SELECT set_config('app.identity_token', ${token}, true)`
        return tx`SELECT provider FROM organisation_integrations WHERE organisation_id = ${orgId}`
      })
      expect(visible.map((r) => r.provider)).toEqual(["resend"])
    })

    it("lets a self-serve owner (platform role viewer) save settings in their own workspace, and still not an employee", async () => {
      const selfServeId = `onboarding_selfserve_${randomUUID()}`
      await owner`INSERT INTO "user" (id, name, email, role) VALUES (${selfServeId}, 'Self Serve', ${`${selfServeId}@example.com`}, 'viewer')`
      let ownOrg = ""
      try {
        const [created] =
          await app`SELECT organisation_id FROM public.app_create_organisation(${selfServeId}, 'Self Serve Org', ${`selfserve-${randomUUID().slice(0, 8)}`})`
        ownOrg = created.organisation_id
        const ownerToken = await tokenFor(selfServeId, ownOrg)
        const saved = await app.begin(async (tx) => {
          await tx`SELECT set_config('app.identity_token', ${ownerToken}, true)`
          return tx`
            INSERT INTO settings (organisation_id, key, value, updated_by)
            VALUES (${ownOrg}, 'onboarding', '{"status":"in_progress","step":0}'::jsonb, ${selfServeId})
            RETURNING key
          `
        })
        expect(saved).toHaveLength(1)

        // The invitee holds platform role viewer and membership role employee in orgId: still no settings writes.
        const employeeToken = await tokenFor(inviteeId, orgId)
        await expect(
          app.begin(async (tx) => {
            await tx`SELECT set_config('app.identity_token', ${employeeToken}, true)`
            return tx`INSERT INTO settings (organisation_id, key, value, updated_by) VALUES (${orgId}, 'onboarding', '{}'::jsonb, ${inviteeId})`
          }),
        ).rejects.toMatchObject(DENIED)
      } finally {
        if (ownOrg) await owner`DELETE FROM organisations WHERE id = ${ownOrg}`
        await owner`DELETE FROM "user" WHERE id = ${selfServeId}`
      }
    })
  })
}
