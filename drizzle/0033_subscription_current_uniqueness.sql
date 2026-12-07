-- Phase 9.3 — one current subscription per organisation.
-- The partial unique index previously only excluded multiple *active* rows; it allowed active+trialing, active+past_due,
-- multiple trialing, trialing+past_due. Enforce one current subscription across the states representing a live billing relationship.
-- Terminal states (cancelled, expired, suspended) remain as history; an expired/cancelled current frees the slot.
-- On a populated production DB, clean duplicate current rows first (not done here); tested on disposable fresh + reset.

DROP INDEX IF EXISTS public.org_subscriptions_org_active_uq;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS org_subscriptions_org_current_uq
  ON public.organisation_subscriptions (organisation_id)
  WHERE status IN ('trialing', 'active', 'past_due');
