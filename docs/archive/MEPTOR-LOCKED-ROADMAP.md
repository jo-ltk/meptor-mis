# Meptor MIS – locked product roadmap

Seven phases, delivered in order. A phase may be split into smaller sub-phases; later phases are not started early.

| # | Phase | Scope | Status |
|---|-------|-------|--------|
| 1 | Branding & Customization | Company identity, logo and favicon, brand colours, theme preferences, sidebar and dashboard appearance, live preview | Done |
| 2 | Module Management | Per-organisation Recruitment / HR Services / Business Development switches; navigation, route and API enforcement; data kept when a module is off | Done |
| 3 | Company Onboarding | Welcome, company information, branding, module selection, workspace preferences, review, resume, existing-organisation handling | Done |
| 4 | Team & Permissions | Team list, invitations, role assignment, permission visibility, activate/deactivate/remove, audit, organisation isolation, organisation-switching correctness | Implemented – see report; real-Postgres RLS run pending |
| 5 | Customized Dashboard | Widget visibility, personalisation, module-based content, organisation dashboard preferences | Implemented – real-Postgres RLS run pending |
| 6 | Licensing & Commercial Controls | One-time purchase/licence model, activation, status, organisation ownership, feature entitlements | Implemented – see docs/LICENSING.md; real-Postgres run pending |
| 7 | Deployment & Release Readiness | Hosting architecture (AWS or chosen provider), PostgreSQL, storage, backups and restore, production security, release documentation | Planned |

## Standing rules
- Module availability and user permissions are separate checks; both must pass.
- All access decisions are server-side, scoped to the verified session's active organisation; client-supplied organisation ids never grant access.
- One role model (`src/lib/permissions.ts`) and one invitation system (`organisation_invitations`); no parallel definitions.
- Migrations are additive and reviewed. Nothing is committed unless the owner asks.
