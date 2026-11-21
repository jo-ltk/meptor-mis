# Failure Injection Report — Meptor MIS

Status: NOT EXECUTED as a dedicated campaign in this session.

## Existing automated negative coverage

The automated suites include negative cases that were executed and passed:

- Unauthenticated/insufficient-permission requests (viewer denial E2E) — PASS
- Invalid import rows, duplicate candidates, mapping unknown stages — PASS (unit integration)
- MFA lockout after 5 invalid codes — PASS (E2E)
- Rate limiting on repeated wrong passwords (429) — PASS (unit)
- Concurrent allocation race prevention (15 simultaneous payments on 1000.00 invoice) — PASS (PG)
- Interleaved transactions on 3-connection pool with no cross-contamination — PASS (PG)
- Forged/invalid/expired/wrong-audience identity tokens rejected — PASS (PG)

## Not executed

- Database unavailable/timeout injection
- Audit-log insert failure rollback verification
- Storage unavailable / expired upload token / unauthorized download
- Network interruption / external integration failure
- Large import load

These require isolated disposable infrastructure and were not run. Status: NOT TESTED.
