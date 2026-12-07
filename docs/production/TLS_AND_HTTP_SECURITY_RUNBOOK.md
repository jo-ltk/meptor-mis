# TLS & HTTP Security Runbook

**Not production-scanned. No authorised preview. No `--noinsecure`. No prod active scan.** `testssl.sh 3.3dev` installed. 

## Local HTTP security headers (verified `next.config.ts`, observed app)
`X-Content-Type-Options:nosniff`,`X-Frame-Options:DENY`,`Referrer-Policy:strict-origin-when-cross-origin`,`Permissions-Policy`,`Content-Security-Policy`,`Cross-Origin-Opener-Policy:same-origin`,`Strict-Transport-Security:max-age=31536000`,`poweredByHeader:false`. `buildCsp`. `tests/security-headers`. no `X-Powered-By`, no Server-version. `CORS`. sensitive `no-store`. error no disclosure. **CSP `unsafe-inline` accepted.** HSTS note. 

## HTTPS + cookies
`assertSecureBaseUrl` prod https non-localhost; `BETTER_AUTH_URL https`; `secureCookies`+`__Secure-`+`Secure`,`HttpOnly`,`SameSite=Lax`,`Path=/`,7d; `auditProductionEnv`; `upgrade-insecure-requests`; `Origin`/`MISSING_OR_NULL_ORIGIN`. Vercel HTTPS. **production not verified.** 

## Authorised testssl procedure (preview only; NOT run)
```bash
# only after confirming authorised non-prod hostname + no prod data:
testssl.sh --warnings off https://<authorised-preview-hostname>
testssl.sh --protocols --ciphers --server-defaults --hsts https://<authorised-preview-hostname>
# NEVER: --noinsecure / -k ; no production scan; no active
```
Expect TLS1.2/1.3, no weak ciphers, valid chain, not expired, HSTS, HTTPS redirect, `__Secure-`. **Marked BLOCKED; no preview; no `--noinsecure`.** 

## Sensitive cache + frame
`no-store`/`private`,`no-store` exports,`get-session`,`CSP frame-ancestors 'none'`,`X-Frame-Options DENY`. 

## Accepted
CSP `unsafe-inline`; HSTS no includeSubDomains/preload; `proxy` health note; **production TLS NOT TESTED.** 
