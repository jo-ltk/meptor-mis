# Phase 9 — Independent Security Assessment & Authorised Penetration Testing Plan

**Status:** Draft for Review  
**Date:** 2026-12-03  
**Scope:** Pre-GA security validation for the multi-tenant Meptor MIS SaaS platform.  
**Important:** Cairn is an architecture governance tool, **not** a security or penetration-testing tool. Automated scans alone do not constitute penetration testing.

---

## 1. Threat Model & OWASP Alignment

Aligned with **OWASP ASVS** (V2 Authentication, V4 Access Control, V13 API/Web Service) and **OWASP API Security Top 10**:
- **Cross-Tenant Data Leakage (BOLA / IDOR):** A user in Org A guesses or tampers with an ID (`leadId`, `invoiceId`, `importId`) belonging to Org B.
- **Privilege Escalation:** An `employee` or `viewer` in Org A invokes `admin`/`manager` actions or spoofs `organisation_id` in headers/body.
- **PostgreSQL RLS Bypass:** Unscoped `getDb()` calls, connection pooler session-variable leakage, or `SECURITY DEFINER` functions bypassing RLS.
- **File & Export Leakage:** Predictable storage keys, path traversal in `/api/storage/local`, or unauthenticated/cross-tenant `/api/exports/[report]` downloads.
- **AI Assistant Data Isolation:** Prompt injection or retrieval queries in `/api/assistant` returning records from another organisation.

---

## 2. Authorised Testing Scope & Rules of Engagement

- **Environment:** Dedicated, isolated staging/QA environment with synthetic multi-tenant test data (Org A, Org B, multiple roles).
- **Strictly Prohibited:** Destructive testing (DoS, data destruction), testing against production, or testing any third-party infrastructure without explicit written authorisation.

---

## 3. Tool Selection & Reasoning

| Category | Recommended Tool(s) | Purpose |
|---|---|---|
| **SAST** | **Semgrep** (with custom Next.js/Drizzle rules) | Detect raw `getDb()` calls, missing `withUserContext`, unsafe SQL/XSS patterns in CI. |
| **Dependency Scanning** | `pnpm audit` + **Trivy** / **Dependabot** | Identify known CVEs in npm packages and container/runtime dependencies. |
| **DAST & API Fuzzing** | **OWASP ZAP** (OpenAPI/auth scripts) + **Burp Suite Pro** (*Autorize* / *AuthMatrix*) | Automated & manual BOLA/IDOR testing across multi-tenant role matrices. |
| **PostgreSQL RLS Testing** | `vitest` (`pnpm test:pg`) + **pgTAP** / **pgdsat** | Assert fail-closed RLS (`SELECT/INSERT/UPDATE/DELETE`) and CIS PostgreSQL hardening. |
| **File / Export / AI** | Custom Playwright + API integration harness | Verify signed URLs, MIME/size validation, and cross-tenant AI prompt isolation. |

---

## 4. Core Security Test Cases

1. **Auth & Session:** Brute-force rate limiting, MFA bypass attempts, session fixation, expired/revoked session rejection (401).
2. **Multi-Tenant BOLA Matrix:** Replay every `GET/POST/PATCH/DELETE` API route using Org A tokens against Org B resource IDs -> must return `403` or `404`.
3. **PostgreSQL RLS Fail-Closed:** Execute queries without `app.identity_token`, with expired JWT, and with mismatched `org_id` -> must return 0 rows / deny writes.
4. **File & Export Isolation:** Attempt to download Org B import/rejected CSVs or BD invoice PDFs using Org A session -> must deny.
5. **AI Assistant Isolation:** Prompt `/api/assistant` for Org B company/candidate names while authenticated as Org A -> zero cross-tenant leakage.

---

## 5. Severity Classification, Remediation & Acceptance

- **Severity:** **Critical / High / Medium / Low** (CVSS v3.1).
- **Workflow:** Document finding (repro steps, affected endpoint/table, severity) -> Remediate on feature branch -> Add regression test -> Independent retest -> Sign-off.
- **GA Acceptance Criteria:**
  - **0 Critical** and **0 High** open findings.
  - All Medium findings either remediated or formally risk-accepted with a scheduled fix date.
  - Final independent penetration test report archived before SaaS General Availability.
