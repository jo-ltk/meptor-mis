# Morning checklist (Joel) — after fix/quality-security-100

These steps cannot be done from code. They cap the security/functionality score until done.

## 1. Backups (most important)
- Supabase dashboard → Database → Backups: check nightly backups are succeeding again (they were failing since 2026-12-03).
- Do one real restore test into a scratch project/branch. A backup never restored is not a backup.
- See `docs/BACKUP_RESTORE.md` and `docs/AUTOMATED_BACKUPS.md`.

## 2. Production database roles
- Vercel env: `DATABASE_URL` must use the restricted `meptor_app` role (not owner/superuser/BYPASSRLS). The app now refuses to boot in production with an unsafe role.
- `AUTH_DATABASE_URL` must be the separate `meptor_auth` role.
- Apply any new migrations with the owner/migrator role before/at deploy.

## 3. GitHub
- Make the repository private (Settings → General → Danger zone → Change visibility).
- Enable 2FA on every staff account, not only admins.

## 4. Hosting
- Confirm Vercel plan allows commercial use (Pro) and the Supabase project is not paused.

## 5. Staff live test (1 week)
- Use `docs/STAFF-TEST-CHECKLIST.md`. Every bug staff find gets fixed before calling functionality done.
- Test CV auto-fill with 5–10 real CVs (PDF + DOCX), check extracted phone/email carefully.
