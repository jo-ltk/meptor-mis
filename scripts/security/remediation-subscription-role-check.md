# Phase 9 remediation — P9-RBAC-BILLING-001 (subscription management not restricted to owner/admin)

**Finding.** `POST /api/organisations/current/billing/subscription` (`src/app/api/organisations/current/billing/subscription/route.ts`)
checks only `getCurrentUser()` + `resolveActiveOrganisation()`. A member with org role `viewer`/`employee`/`manager` reaches
`createSubscription` / `cancelSubscription`. `src/lib/billing/subscriptions.ts` validates _membership_ (`withOrganisationContext`→
`validateOrganisationMembership`) but not org _role_; `organisation_subscriptions` RLS checks `organisation_id = app_current_org_id()`, not role.
The docstring says "Organisation owners and administrators can" but it is not enforced. Org `organisationId` is taken from server-side
`membership.organisationId`, not caller input (so no cross-tenant escalation via body), but intra-tenant role escalation is possible.

**Reproduction (observed).** Disposable DB `meptor_mis_test`, app on authorised localhost, test user with org role `viewer`:
`POST /api/organisations/current/billing/subscription {"action":"cancel","cancelAtPeriodEnd":false}` → reached `cancelSubscription`
(no 403); returned `500 {"error":"No active subscription found"}` only because no active subscription existed. With an active subscription
the cancellation would proceed. `POST {planCode,...}` would reach `createSubscription`.

**Minimal safe fix.** Gate POST on org role (and defence-in-depth in the service layer). Apply as a reviewed patch. **APPLIED** in Phase 9: `canOrg(membership.role, "org:members:manage")` -> 403 added to POST; Phase-8 edits preserved; retested (typecheck 0 / 379 / 188 / build 0 / org-viewer -> 403). Verified recommendation:

```diff
 // POST /api/organisations/current/billing/subscription
   const membership = await resolveActiveOrganisation(user.id, user.activeOrganisationId)
   if (!membership) return NextResponse.json({ error: "No active organisation" }, { status: 400 })
+  // Owners and admins only for billing changes (docstring intent; currently unenforced)
+  if (!canOrg(membership.role, "org:members:manage")) {
+    return NextResponse.json({ error: "Only organisation owners and admins can manage billing." }, { status: 403 })
+  }
```

with `import { canOrg } from "@/lib/organisation-permissions"`, and in `src/lib/billing/subscriptions.ts`
`createSubscription`/`cancelSubscription` add `if (!canOrg(membershipRole,...)) throw new PermissionError(...)`.

**Regression test.** Org-viewer POST cancel → 403; org-viewer POST create → 403; org-owner/admin → allowed; cross-tenant organisationId in body → ignored (already true);
unauthenticated → 401; no-active-subscription → 400/500 not silent success.

**DB defence-in-depth (related).** `organisation_subscriptions` restrictive policy should additionally require an owner/admin org role for INSERT/UPDATE/DELETE,
not just `app_current_org_id()`, e.g. `USING (organisation_id = app_current_org_id()) WITH CHECK (organisation_id = app_current_org_id() AND public.app_org_role() IN ('owner','admin'))`.
