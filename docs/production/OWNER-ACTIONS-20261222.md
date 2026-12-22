# Owner actions (22 Dec 2026)

The app does not depend on either of these. Both need production access, so they are done by the owner.

## 1. Repair the doubled QA-HARK names (migration 0063)

1. Take or confirm a backup.
2. If `APPLY-0062.sql` has not been run yet, run it first.
3. Supabase > SQL Editor: paste [APPLY-0063.sql](APPLY-0063.sql) and run it as `postgres`.
4. The last result must show `doubled_names_left = 0` and `recorded = 1`. It is safe to run again.

To check at any time (reads only, 0 rows = done):

```sql
SELECT id, name, archived_at
FROM public.leads
WHERE name ~ '^QA-HARK (.+)( \([^()]*\))?Q?A-HARK \1( \([^()]*\))?$'
ORDER BY name;
```

## 2. Demo-request e-mail sender

Do not show the demo-request form in a presentation until this is done. The public form is switched off (`siteConfig.leadForms`), and
the sender has not been verified.

1. Resend > Domains: add the sending domain and wait until it is **Verified**.
2. Vercel > project > Settings > Environment Variables > **Production**:

| Variable | Value |
| --- | --- |
| `RESEND_API_KEY` | the Resend key (sensitive) |
| `DEMO_REQUEST_TO_EMAIL` | the inbox that receives the requests |
| `DEMO_REQUEST_FROM_EMAIL` | an address on the verified domain. `onboarding@resend.dev` is refused in production |
| `MAIL_FROM` | same rule; used for invitations and password resets. The two senders stand in for each other when one is missing |

3. Redeploy: a changed variable reaches only new deployments.
4. Open `/api/health/ready`, then send one request to yourself and check that it arrives.
