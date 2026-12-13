-- At most one pending invitation per organisation and e-mail address, enforced by the database so concurrent requests cannot both succeed.
-- Existing duplicates (if any) are resolved first: the newest pending invitation is kept, older ones are revoked.
UPDATE public.organisation_invitations i
   SET status = 'revoked'
 WHERE i.status = 'pending'
   AND EXISTS (
     SELECT 1 FROM public.organisation_invitations n
      WHERE n.organisation_id = i.organisation_id
        AND lower(n.email) = lower(i.email)
        AND n.status = 'pending'
        AND (n.created_at, n.id) > (i.created_at, i.id)
   );
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS organisation_invitations_one_pending_per_email
  ON public.organisation_invitations (organisation_id, lower(email))
  WHERE status = 'pending';
