# Meptor MIS – feature readiness matrix

Updated 16 Dec 2026. Branch `perf/query-cache-and-ui-fixes` (uncommitted changes on top of `2081437`).

Status comes from reading the code, then checking on a local production build: the isolated perf database, demo admin, `.data/perf-tools/verify-hidden.mjs` (39/39 pass), and desktop/mobile screenshots. "Tests" lists automated coverage.

**Hiding mechanism:** `src/lib/feature-availability.ts` is the single switch. The menu (`navFor` + `unavailableNavHrefs()`), the pages (`notFound()`) and the API routes (404) all check it. No code, route implementation or stored data was deleted.

## Hidden in this round

| Feature | Route / element | Status | Why | What hides it now | To show it again |
|---|---|---|---|---|---|
| Integrations (Resend, OpenRouter, storage, Google Ads, Meta Ads, webhook) | `/dashboard/admin/integrations`, `/api/organisations/current/integrations[/provider]` | INCOMPLETE | Credentials are saved encrypted, but **nothing reads them** (`decryptSecret` has no caller). Email and AI use server env vars, and no ads API is called. The page claimed "Saved … credentials securely". | Menu entry removed; page renders not-found; GET/PUT/DELETE return 404 before any auth or database work. Stored rows untouched. | Wire at least one provider to the stored credential, then set `MIS_FEATURE_INTEGRATIONS=on` and show only the cards that work. |
| Backups ("Back up now") | `/dashboard/admin/backups`, settings chip "Data management" | BLOCKED on hosted sites | Writes to a folder on the machine running the app. Refused on Vercel and on non-localhost hosts. Showed `.env.local` setup steps to tenant admins. | Menu entry and chip shown only when `!VERCEL && LOCAL_BACKUP_ENABLED=1`; page renders not-found otherwise. The server action already refused off-local. | Nothing to do for local use (set `LOCAL_BACKUP_ENABLED=1`). Hosted backups stay with the nightly GitHub workflow (docs/AUTOMATED_BACKUPS.md). |
| "Plan and billing" tab | `/dashboard/admin/organisation` | INCOMPLETE | Read-only notice: "Billing is not enabled in this release". | `ORGANISATION_BILLING_TABS = false`; `?tab=billing` falls back to Overview. | When billing launches, set the flag to `true`. |
| "Payments (Razorpay)" tab | `/dashboard/admin/organisation` | BLOCKED | "Coming soon" list of planned features. No provider is configured; Razorpay payment verification is not implemented (`razorpay-adapter.ts`); Stripe throws. | Same flag; `?tab=payments` falls back to Overview. | Payment provider integration and verification first. |
| Settings chips "Notifications" and "Security" | settings pages (`settings-nav.tsx`) | INCOMPLETE | Disabled, marked "Planned". No page behind them. | Entries removed. Account 2FA stays at Account security. | Add back once a page exists. |
| "Create organisation" (organisation switcher) | navbar switcher | INCOMPLETE | Pushed to `/dashboard/onboarding`, which redirects existing members back, so the click did nothing visible. | Item removed. Onboarding for new users unchanged; `POST /api/organisations` unchanged. | Separate task: proper organisation creation for existing members. |
| Platform subscriptions "View Details" | `/dashboard/admin/platform/billing/subscriptions` | INCOMPLETE | Button had no handler. | Button removed (platform admins only). | Build a subscription detail view. |

## Moved

| Feature | Change | Kept |
|---|---|---|
| Follow-ups (`/dashboard/follow-ups`) | Menu entry moved from Business Development to **Recruitment**, because it lists recruitment leads. | Permission `bd:view`, the route gating by BD part `bd-follow-ups`, and the BD module switch (switching BD off still removes it). Moving its module ownership would change route behaviour and needs approval. |

## Checked, left as is

| Feature | Route | Status | Notes |
|---|---|---|---|
| Marketing "Get Started" / "Start Free Demo" | `/get-started`, `/start-demo`, `POST /api/demo/start` | READY in production | Production probe (16 Dec, no side effects): an invalid body got past the sign-up gate (400, not the 404 "Sign-up is not available"), so `DEMO_SIGNUP` is on. CTAs unchanged. Deployments without `DEMO_SIGNUP=on` would show a form that fails on submit (note for self-hosted installs). |
| Org billing page | `/dashboard/admin/billing` | INCOMPLETE, unlinked | Read-only with an honest notice; nothing links to it. Left reachable by URL only (direct access, no misleading navigation). |
| Platform billing overview / plans / subscriptions / invoices | `/dashboard/admin/platform/billing/**` | Read-only (platform admins) | Real data, read-only by design; linked from the platform tab only. |

## Ready and visible (code read + page loads 200 on the production build)

| Module | Features | Gating | Tests |
|---|---|---|---|
| Overview | Dashboard and widgets, Customise (licence feature), Weekly MIS, Monthly MIS | `reports:view`; licence `dashboard-customization` | dashboard-registry, dashboard-preferences, reporting-equivalence, e2e/dashboard, e2e/mis |
| Recruitment / HR | Candidate, employer and HR leads; add lead; follow-ups list; Meta/Google Ads (spend entered by hand, no ads API) | `reports:view` / `imports:manage`; module + part | client-mis, modules, ads-modules, feature-availability |
| Business Development | BD dashboard, companies, enquiries, quotations, work orders, invoices (PDF), payments, BD settings | `requireAreaPage` + `bd:*` | bd-money, bd-comprehensive, invoice-pdf, bd-read-memo, e2e |
| Finance | Income and targets | `reports:view` | client-mis |
| Data | Excel imports, import history, reports and exports | `imports:manage`, `reports:view`, `reports:export` | import.integration, import-downloads, export-limits |
| Administration | Organisation (overview, members, invitations), users, settings, branding, modules, licence, audit logs, archived records | per-page permissions | permissions, modules, organisation-*, team-*, e2e/admin-full |
| Account | Account security, TOTP 2FA, Google link (only when configured) | signed-in | auth-hardening, google-oauth |
| Shared | Notifications bell, assistant (built-in guide without AI keys), first-admin setup (needs `SETUP_TOKEN`), request-a-demo (hidden while `leadForms` is false) | as listed | notifications, assistant, demo-request |

## Open items (not hidden; need a decision or external setup)

- Forgot password without email configured shows the raw error code and HTTP status (`forgot-password-form.tsx:29`). Production has Resend configured (**unverified**).
- Real-PostgreSQL runs of roadmap phases 4–6 (team, dashboard, licensing RLS) are still pending. They need a disposable database.
