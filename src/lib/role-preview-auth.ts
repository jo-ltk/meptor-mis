import "server-only"
import type { BetterAuthPlugin } from "better-auth"
import { APIError, createAuthEndpoint, getAuthoritativeSessionFromCtx } from "better-auth/api"
import { deleteSessionCookie, setSessionCookie } from "better-auth/cookies"
import { z } from "zod"
import { isMemberOfOrganisation } from "@/lib/admin-tenant-guard"
import { demoRoleEmail } from "@/lib/demo-roles"
import { resolveActiveOrganisation } from "@/lib/organisation-context"
import { ROLES } from "@/lib/permissions"

const PREVIEW_SECONDS = 60 * 60

/**
 * "View as role" for owners and administrators of an organisation. The admin plugin's impersonateUser asks for the platform-wide
 * user.role "admin", which people who created their own workspace do not have ("viewer"), so the switch failed for them. This opens a
 * preview only: the caller must be owner/admin of their active organisation and the target one of that organisation's own preview accounts,
 * never a real person. Server-only (no HTTP route). The cookies match the plugin's, so its stopImpersonating ends the preview.
 */
export const rolePreview = () =>
  ({
    id: "role-preview",
    endpoints: {
      startRolePreview: createAuthEndpoint.serverOnly(
        { method: "POST", requireHeaders: true, body: z.object({ userId: z.string().min(1) }) },
        async (ctx) => {
          const refuse = () => new APIError("FORBIDDEN", { message: "This role preview is not available." })
          const own = await getAuthoritativeSessionFromCtx(ctx)
          if (!own) throw new APIError("UNAUTHORIZED", { message: "Sign in and try again." })
          const session = own.session as typeof own.session & { impersonatedBy?: string | null; activeOrganisationId?: string | null }
          if (session.impersonatedBy) throw refuse()
          const membership = await resolveActiveOrganisation(own.user.id, session.activeOrganisationId ?? null)
          if (!membership || (membership.role !== "owner" && membership.role !== "admin")) throw refuse()

          const target = await ctx.context.internalAdapter.findUserById(ctx.body.userId)
          const previews = ROLES.filter((r) => r !== "admin").map((r) => demoRoleEmail(r, membership.organisationId))
          if (!target || !previews.includes(target.email) || !(await isMemberOfOrganisation(target.id, membership.organisationId))) throw refuse()

          const preview = await ctx.context.internalAdapter.createSession(
            target.id,
            true,
            { impersonatedBy: own.user.id, expiresAt: new Date(Date.now() + PREVIEW_SECONDS * 1000) },
            true,
          )
          if (!preview) throw new APIError("INTERNAL_SERVER_ERROR", { message: "The role preview could not be started." })
          const { authCookies, secret } = ctx.context
          deleteSessionCookie(ctx)
          const dontRemember = await ctx.getSignedCookie(authCookies.dontRememberToken.name, secret)
          const adminCookie = ctx.context.createAuthCookie("admin_session")
          await ctx.setSignedCookie(adminCookie.name, `${session.token}:${dontRemember || ""}`, secret, authCookies.sessionToken.attributes)
          await setSessionCookie(ctx, { session: preview, user: target }, true)
          return ctx.json({ ok: true })
        },
      ),
    },
  }) satisfies BetterAuthPlugin
