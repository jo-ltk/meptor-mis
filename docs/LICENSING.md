# Licensing (Phase 6)

One-time purchase licence per **organisation**. No subscriptions, no payment gateway, no phone-home.

## Architecture decision

| Option | Idea | Verdict |
|---|---|---|
| A. Organisation-bound | Licence row belongs to an organisation UUID | **Chosen as the model** |
| B. Customer-owned installation | Licence bound to a deployment / host | Rejected: breaks on hosting change, container rebuild, IP change |
| C. Hybrid | A + a central licence server | Rejected for now: needs an always-on vendor service; customer-owned deployments must work offline |

Implemented as A with **two intakes into the same table** (`organisation_licences`, one row per organisation):
1. **Signed key** – Ed25519, verified offline against `LICENCE_PUBLIC_KEY`. The private key stays with the vendor and is never in the app, repo or database.
2. **Platform administrator grant** – a platform administrator issues/edits a licence in *Admin → Platform → Licences*.

Because the licence is tied to the organisation UUID (not an IP, host, container or database instance), moving the application to another server or restoring a backup keeps the licence valid. Moving to a *new database* means the organisation UUID changes: the vendor re-issues a key for the new UUID (shown on the customer's Licence page).

## Key format

`MEPLIC1.<base64url JSON payload>.<base64url Ed25519 signature over "MEPLIC1.<payload>">`

Payload: `{ v, ref, org, customer, edition, features|null, maxUsers|null, issuedAt, expiresAt|null }`. `expiresAt: null` = permanent (the one-time purchase default).

Vendor tooling: `node scripts/licence/licence-tool.mjs keygen <dir>` then `issue --key <private.pem> --org <uuid> --customer "…" --edition professional [--features …] [--max-users n] [--expires YYYY-MM-DD]`. Keep the private key offline; never commit the output.

## Statuses and transitions

`pending → active|revoked`, `active → suspended|deactivated|revoked|expired`, `suspended → active|deactivated|revoked`, `expired → active (needs a future expiry or none)|revoked`, `deactivated → active|revoked`, `revoked → pending` (explicit reissue). An active licence past its expiry date is *effectively* expired without any job running. Platform administrators may perform all transitions; an organisation administrator may only activate with a verified key or deactivate its own active licence. Every change writes a `licence_events` row (and an audit entry).

## Editions and entitlements

| Edition | Features | Users |
|---|---|---|
| Starter | Recruitment, HR Services | 5 |
| Professional | + Business Development, dashboard customisation | 25 |
| Enterprise | everything | unlimited |

A licence may override features and user limit. **What is actually enforced today:** the three modules, dashboard customisation, and the user limit (members + pending invitations). Nothing else is gated; integrations have no single choke point and are intentionally not gated yet.

Three separate checks, all server-side: **licence includes the feature** AND **the organisation enabled the module (Phase 2)** AND **the user's role has the permission (Phase 4)**. Hiding in the UI is never the control.

## Enforcement and restricted access

Enforcement is **opt-in**: set `LICENCE_ENFORCEMENT=on`. Off (default) nothing changes for existing installs; the licence page still shows state.

When on: an *active* licence = licensed features read+write within the user limit. Anything else (no licence, pending, suspended, expired, revoked, deactivated) = **read-only**: pages, records and exports stay available, write permissions in `LICENCE_WRITE_PERMISSIONS` are refused with a clear message, the team cannot grow, and the Licence page stays reachable so it can be fixed. **Data is never deleted or hidden because of a licence state.**

## Security

- Key verified by signature; wrong/forged/malformed/expired/other-organisation keys all fail with generic messages (no probing).
- Only a SHA-256 of the key is stored (unique → a key cannot be attached to a second organisation); the key is never logged, audited or shown again.
- Activation is rate limited (5 / 10 min per user, 20 / h per organisation).
- Writes go through `app_licence_write` (SECURITY DEFINER; checks verified identity, platform admin or org owner/admin, allowed event, and an optimistic status check). The table has no write RLS policies.
- Platform authority = global account role `admin` **and** `PLATFORM_ADMIN_EMAILS` (required in production). Owning or administering a company grants none of it. (Phase 6 fixed `isPlatformAdmin` to use the account role, not the role held in the organisation.)

## Known limitations

- A signed key is verified offline, so *revoking* it only takes effect on the deployment where the administrator acts; a key already activated on another deployment keeps working there until that deployment is told. Use short expiries or a platform grant if remote revocation matters.
- Real-Postgres verification of migration 0044 (functions, grants, RLS) is **pending**; tested on PGlite only.
- Platform audit entries are best-effort (the administrator may not be a member of the organisation); the `licence_events` table is the authoritative history.
- Support contact comes from optional `LICENCE_SUPPORT_EMAIL`.

## Environment

`LICENCE_PUBLIC_KEY` (PEM, public), `LICENCE_ENFORCEMENT=on|off`, `LICENCE_SUPPORT_EMAIL` (optional), `PLATFORM_ADMIN_EMAILS`.

## Finance permission review (Phase 5 carry-over) – recommendation only, nothing changed

Today `reports:view` (Administrator, MIS Manager, Viewer) shows the dashboard *Outcomes and income* and *Charts* widgets and monthly income figures; `bd:finance` (Administrator, MIS Manager) separately governs Business Development money actions. Viewers can therefore read income totals but not act on money. Recommendation: add a read permission `finance:view` granted to Administrator and MIS Manager only, require it on the *Outcomes and income* widget, income charts and income exports, and decide explicitly whether Viewers keep it. This changes who sees what, so it needs the owner's decision and a migration of nothing (permissions are code) but a visible role change; it was **not** implemented.
