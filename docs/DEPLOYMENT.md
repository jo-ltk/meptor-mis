# Deployment (Vercel + Supabase)

Nothing has been deployed and no cloud resources were created. This is the plan to follow once Meptor
approves hosting. Choose paid plans appropriate for a commercial client (backups, uptime, support) – free
tiers pause inactive projects and have limited backups.

## 1. Supabase

1. Create a project in an Indian region (e.g. Mumbai) for data-residency and latency.
2. **Database**: copy the connection strings (Project Settings → Database).
   - Runtime (`DATABASE_URL` on Vercel): the **transaction pooler** (port 6543) with
     `DATABASE_PREPARE=false` and a small pool (`DATABASE_POOL_MAX=5`).
   - Migrations: the **direct / session** connection (port 5432).
3. Run migrations from a trusted machine or CI:
   ```bash
   DATABASE_URL="postgresql://…:5432/postgres" pnpm db:migrate
   ```
   This creates the tables, enables RLS on all of them (blocks the Data API) and loads the default
   configuration. It never creates business or demo data.
4. **Storage**: create a **private** bucket `mis-imports` (not public). Set a file-size limit (10 MB) and
   allowed types `.xlsx` / `.csv` (`application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`,
   `text/csv`, `application/octet-stream`). No storage policies are needed: the server uses the service-role
   key to create short-lived signed URLs after its own permission checks.
5. Optional hardening: disable the Data API for the `public` schema (the MIS does not use it).
6. Enable Point-in-Time Recovery / daily backups.

## 2. Vercel

1. Import the Git repository, framework preset **Next.js**, install command `pnpm install`, build `pnpm build`.
2. Environment variables (Production; use separate values for Preview):

| Variable | Value |
|---|---|
| `DATABASE_URL` | Supabase pooler URL (port 6543) – secret |
| `DATABASE_PREPARE` | `false` |
| `DATABASE_POOL_MAX` | `5` |
| `BETTER_AUTH_SECRET` | 32+ random bytes (`openssl rand -base64 32`) – secret |
| `BETTER_AUTH_URL` | `https://mis.meptor.com` (the production URL) |
| `STORAGE_DRIVER` | `supabase` |
| `SUPABASE_URL` | `https://<ref>.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | service-role key – **secret, server only, never `NEXT_PUBLIC_`** |
| `SUPABASE_STORAGE_BUCKET` | `mis-imports` |
| `SETUP_TOKEN` | long random value, only until the first administrator exists – then remove |
| `AUTO_MIGRATE` | leave unset (run `pnpm db:migrate` as a deployment step instead) |

3. Deploy, open `/setup`, create the first administrator with the `SETUP_TOKEN`, then **remove**
   `SETUP_TOKEN` and redeploy. Add the other users in Administration → User Management.
4. Choose a region close to the Supabase project (e.g. `bom1`) in Project Settings → Functions.

Notes:
- The local `STORAGE_DRIVER=local` and PGlite cannot be used on Vercel (read-only, ephemeral filesystem).
- Uploads go from the browser straight to Supabase Storage with a signed URL, so the Vercel request-body
  limit does not apply to spreadsheets; the server then downloads the file to parse it.
- Each new deployment that changes `src/db/schema.ts` needs `pnpm db:generate` (committed) and
  `pnpm db:migrate` against production **before** promoting the deployment.
- Demo data: deploy a separate project/database if a public demo is wanted; never seed production
  (`pnpm demo:seed` refuses outside the demo profile).

## 3. Go-live checklist

- [ ] Real CRM sample files reviewed; column matchings saved; stage/source names mapped (see ASSUMPTIONS.md)
- [ ] Week start, financial year, currencies and targets confirmed by Meptor
- [ ] `SETUP_TOKEN` removed after the first admin; MFA/SSO requirement discussed
- [ ] Backups / PITR enabled and a restore tested
- [ ] Privacy: retention period for uploaded files agreed (files contain personal data)
- [ ] `pnpm typecheck && pnpm lint && pnpm test && pnpm build` green in CI
