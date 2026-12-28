import "server-only"
import type { BetterAuthPlugin } from "better-auth"
import { APIError, createAuthEndpoint, getAuthoritativeSessionFromCtx } from "better-auth/api"
import { z } from "zod"
import { AdminGuardError, assertAdminCallAllowed } from "@/lib/admin-tenant-guard"
import { endAllSessionsOf } from "@/lib/end-sessions"
import { resolveActiveOrganisation } from "@/lib/organisation-context"
import { markTemporaryPassword } from "@/lib/temporary-password"

/**
 * "Reset password" on the Team page. The admin plugin's setUserPassword asks for the platform-wide user.role "admin", which people who
 * created their own workspace, or were made administrator later, do not have, so it failed for them. This asks for the role in the
 * company instead, through the same guard as the admin endpoints (own company only, owners protected, nobody who also works elsewhere,
 * no preview account). It also ends the person's open sessions. Server-only (no HTTP route).
 */
export const memberPassword = () =>
  ({
    id: "member-password",
    endpoints: {
      setMemberPassword: createAuthEndpoint.serverOnly(
        { method: "POST", requireHeaders: true, body: z.object({ userId: z.string().min(1), newPassword: z.string().min(12).max(128) }) },
        async (ctx) => {
          const own = await getAuthoritativeSessionFromCtx(ctx)
          if (!own) throw new APIError("UNAUTHORIZED", { message: "Sign in and try again." })
          const session = own.session as typeof own.session & { impersonatedBy?: string | null; activeOrganisationId?: string | null }
          if (session.impersonatedBy) throw new APIError("FORBIDDEN", { message: "Return to your own account first." })
          const membership = await resolveActiveOrganisation(own.user.id, session.activeOrganisationId ?? null)
          const { userId, newPassword } = ctx.body
          try {
            await assertAdminCallAllowed({
              path: "/admin/set-user-password",
              body: { userId },
              callerId: own.user.id,
              callerActiveOrganisationId: membership?.organisationId ?? null,
              callerOrgRole: membership?.role ?? null,
            })
          } catch (e) {
            if (e instanceof AdminGuardError) throw new APIError("FORBIDDEN", { message: e.message })
            throw e
          }
          const { internalAdapter, password } = ctx.context
          const hash = await password.hash(newPassword)
          if (await internalAdapter.findCredentialAccount(userId)) await internalAdapter.updatePassword(userId, hash)
          else await internalAdapter.createAccount({ userId, providerId: "credential", accountId: userId, password: hash })
          await endAllSessionsOf(userId)
          await markTemporaryPassword(userId)
          return ctx.json({ ok: true })
        },
      ),
    },
  }) satisfies BetterAuthPlugin
