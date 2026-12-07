# Phase 9.7 — API Security Testing

**Target:** authorised local `http://localhost:3003`, disposable `meptor_mis_test`. **No production, no destructive requests.** Deterministic HTTP. 
**Reproducible:** `node scripts/security/api-security-check.mjs` (**56 passed / 0 failed**), `node scripts/security/security-postgres-check.mjs`. 
**API inventory:** `01`. 43 `route.ts` + Better Auth `[...all]` + server actions. 

## Architecture (every API)
`proxy` (session-cookie check; 401 `/api`, `/login` pages; PUBLIC allowlist) → route `getCurrentUser`/`requirePermission`/`requireOrganisationPermission`/`requirePlatformAdmin` (**SessionEndedError→401, PermissionError→403**) → `withActiveOrganisationContext`/`withOrganisationContext` (membership + signed org ctx) → RLS. `organisationId`/ids **server-resolved from session/membership**, not trusted from body/query/URL. `friendlyError`/`apiError` no SQL/stack/row/credential; `zod` validation; `expectedOrganisationId`→409. `statement_timeout`,`idle_in_transaction_session_timeout`. `X-*` security headers; `nosniff`; no `X-Powered-By`. 

## Inspection per endpoint class
- **Authn:** all non-PUBLIC require session; 401; no public data leak; webhook = HMAC not session. 
- **Authz:** permission + org role + membership + RLS + object-level + platform-admin; **P9-RBAC-BILLING-001**. 
- **Request validation:** `zod`, type/format, `uuid` checks, `CURRENCY` `^[A-Z]{3}$`, length caps, `enum`, `partial`, `.catch`, `JSON.parse` try/catch → 400 not 500; `bodySizeLimit:2mb`, upload size `maxUploadMb`, `content-length` + streamed cap. 
- **Response filtering:** no `encryptedSecret`, no `payload`, no `password`, no `identity_verification_keys`, no internals; `secretHint`; `safeCell`; no excessive data; `select` explicit; pagination `limit`. 
- **Error handling:** no stack/SQL; 401/403/400/404/405/409/413/415/429/500 generic. **P9-INFO-HEALTH**, **P9-INFO-SESSION-TOKEN** informational. 
- **Rate limiting:** Better Auth auth endpoints (`05`); `/api/assistant` rate-limit; upload size; `statement_timeout`; no app-wide API rate limit on all routes (rely on org/session + DB; note). 
- **CORS:** no `Access-Control-Allow-Origin:*`, no `credentials`+`*`, no reflecting evil origin; no permissive; `SameSite=Lax`; `Origin` check. **Not a CORS API.** 
- **HTTP methods:** wrong method → 404/405 not 500; OPTIONS/PUT/DELETE/PATCH safe; webhook POST-only. 
- **Sensitive headers:** `nosniff`,`DENY`,`Referrer-Policy`,`Permissions-Policy`,`CSP`,`COOP`,`HSTS`, no `X-Powered-By`, `no-store`. 
- **Pagination/resource limits:** `limit`, `maxRows`, `maxImportRows`, `maxUploadMb`, `LIMIT`, no unbounded; `bodySizeLimit`. 

## Tests executed (`api-security-check`, real)
- **Missing authorization:** 24 protected endpoints unauth → 401/403/404; platform unauth denied; no data. 
- **Invalid session:** no/forged/garbage cookie → 401; `get-session`→null. 
- **Expired session:** expired Better Auth session → 401. 
- **Cross-tenant record identifiers:** `organisationId`/ids changed in URL/JSON/query → ignored/membership+RLS → no other-org data; `expectedOrganisationId`→409; `app_resolve_user_org`; `app_webhook_*` trusted. (DB proof `04`.) 
- **Invalid JSON:** `{not valid json` → not 200, no stack. **Unexpected content-type** → not 200. **Missing fields** → 400. **Unexpected fields** → ignored. **Invalid UUID** (`not-a-uuid`, `%00`, `...0000000X`) → 400/404 not 500/data. **Malformed query** → safe. **Oversized input** (10k extra) → safe. **Oversized body** `bodySizeLimit`. 
- **HTTP method misuse:** not 500; webhook GET not POST. 
- **Excessive pagination:** `limit` caps. 
- **Unauthorized record updates:** membership+role+RLS `WITH CHECK` → rejected. 
## Confirmed findings
- **P9-RBAC-BILLING-001** (High) subscription POST not org-role-gated. 
- **P9-DB-001/003/004** (DB-layer billing RLS; not web-reachable now). 
- **P9-DB-PUBLIC-EXEC** (Low; verified remediation). 
- **P9-INFO-SESSION-TOKEN**, **P9-INFO-HEALTH** (Informational). 
## IDOR / BOLA / BFLA / injection / info-disclosure / excessive-data / business-logic
No confirmed IDOR/BOLA/BFLA beyond P9-RBAC-BILLING-001; no injection; no excessive data; business logic `10`. `assistant` no mutating tools. 
## Not tested
App-wide rate-limit stress (not production; no stress); no destructive requests. 
