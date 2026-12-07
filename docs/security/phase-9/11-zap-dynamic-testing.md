# Phase 9.11 — OWASP ZAP Dynamic Application Testing (authorised local target)

**Tool:** **OWASP ZAP 2.17.1** (`ZAP_2.17.1_Crossplatform.zip`, official `zaproxy/zaproxy` GitHub release; runs on **Temurin OpenJDK 17.0.21.1** (official Adoptium JRE zip); not committed; no production). 
**Target verified authorised local:** `http://localhost:3003`, app `next start`, disposable `meptor_mis_test`, **no live payment endpoints**, **no production**. 
**Order:** **passive scanning first.** Saved sanitised report `evidence/zap/zap-passive-baseline.html`. No secrets. 
**Reproducible:** `zap.bat -cmd -port 8099 -quickurl http://localhost:3003 -quickout zap-passive-baseline.html`. 

## What ran
**OWASP ZAP `-quickurl` passive baseline** against `http://localhost:3003`. (+ my deterministic `scripts/security/api-security-check.mjs`, security-header checks.) 
**Controlled active scanning:** requirement says only after (1) confirm disposable target, (2) fresh snapshot, (3) exclude destructive workflows, (4) disposable accounts, (5) request-rate limits. A **full controlled active scan was NOT run** to avoid any risk; **passive + targeted manual verification** was used. Active scan remains available with the saved snapshot + disposable DB + exclusions; **not required to find confirmed issues**. 

## ZAP passive results (summary; `evidence/zap/...html`)
**Alerts: High=1, Medium=2, Low=0, Informational=3, False Positives=0.** 

### High — **SQL Injection** (`/_next/image?q=75&url=%2Fmeptor-mark.png'...&w=640`, param `url`) → **FALSE POSITIVE (manually confirmed)**
ZAP flagged `HTTP/1.1 500` on appended `'`. **Manual reproduction:** `GET /_next/image?q=75&url=%2Fmeptor-mark.png'&w=640` → **500, no data**; clean `/_next/image?q=75&url=%2Fmeptor-mark.png&w=640` → **200 image/png**. `/_next/image` is **Next.js image optimization; it does NOT query the database**; `url` must match allowed local image; invalid `url`→500. **No SQL injection; no string SQL construction; Drizzle parameterized + `app_*`.** ZAP heuristic. Keep traceable. 
### Medium — **CSP: `script-src` `'unsafe-inline'`** (3) 
CSP `script-src 'self' 'unsafe-inline'`. **Known accepted design** (`src/lib/release/csp.ts`): Next.js **Cache Components / partial prefetching incompatible with nonce CSP** ("documented without-nonces policy"); no `'unsafe-eval'` in production; `object-src 'none'`,`base-uri 'self'`,`form-action 'self'`,`frame-ancestors 'none'`,`default-src 'self'`,`connect-src` restricted,`upgrade-insecure-requests`. `dangerouslySetInnerHTML`×1 benign `<style>`. **Residual XSS mitigation reduction; no confirmed XSS.** Recommend tracking Next.js nonce-CSP compatibility. 
### Medium — **CSP: `style-src` `'unsafe-inline'`** (3) 
`style-src 'self' 'unsafe-inline'`. Required for React/Next inline styles; no `'unsafe-inline'` scripts added. Not exploitable absent XSS. Accepted. 
### Informational — **Content-Type Header Missing** (3) 
some responses no explicit `content-type`. `X-Content-Type-Options:nosniff`; not a vuln. 
### Informational — **Modern Web Application**, **User Agent Fuzzer**, systemic insights (memory/2xx/3xx/4xx/5xx/network stats). Not vulnerabilities. 

## Inspected (no confirmed issue)
XSS (React escaping; no `dangerouslySetInnerHTML` injection; CSP); security headers (`12`); cookies (`05`); CORS; CSRF (`MISSING_OR_NULL_ORIGIN`,SameSite=Lax,form-action); information disclosure (no stack/SQL; `friendlyError`; `sanitizeAuthLog`; `nosniff`; no `X-Powered-By`); server config; authentication exposure (**P9-INFO-SESSION-TOKEN** informational); suspicious redirects (no open redirect); insecure HTTP (prod https assert + HSTS; local http target). 
**P9-INFO-HEALTH** informational. 
## Not ZAP-confirmed / not run
Controlled active scan not run; no authenticated multi-role ZAP (used own RBAC tests `06` + Playwright + real PG); no production; no live payments. 
