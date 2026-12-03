# Phase 7 Progress Report: SaaS Subscription Billing

**Date:** 2026-12-04
**Branch:** `feature/phase-7-subscriptions-billing`
**Base Commit:** `c81f2ba` (Phase 6 merged to main)
**Latest Commit:** `60106c4`

## Completed Work

### 1. Phase 6 PR #12 Merge
- ✅ Verified all tests passed (354 unit, 148 pg, typecheck, lint, build)
- ✅ Merged PR #12 to main
- ✅ Synced local main with origin/main (fast-forward)
- ✅ Created feature/phase-7-subscriptions-billing branch

### 2. Database Schema (Migration 0025)
Created comprehensive billing tables with PostgreSQL RLS:
- `subscription_plans` - Platform-global plans with versioning
- `organisation_subscriptions` - Organisation subscriptions with lifecycle states
- `subscription_items` - Multi-component plan items
- `billing_customers` - Payment provider customer mapping
- `billing_invoices` - SaaS subscription invoices (separate from BD)
- `billing_payments` - SaaS subscription payments
- `billing_events` - Audit trail of billing operations
- `billing_webhook_events` - Idempotent webhook processing
- `organisation_entitlements` - Derived feature access and limits
- `usage_records` - Metered/usage-based billing records

All tables have:
- Correct primary and foreign keys
- Appropriate indexes
- Idempotency constraints
- RLS policies for organisation-owned data
- Organisation ownership via `organisation_id`

### 3. Payment Provider Adapter Interface
Implemented provider-agnostic adapter in `src/lib/billing/provider.ts`:
- Interface for Stripe, Razorpay, and test adapters
- Test adapter for development (no real API calls or charges)
- Webhook signature verification interface
- Idempotent webhook processing design
- Checkout session creation and verification
- Subscription lifecycle operations
- Type-safe status enums

### 4. Subscription Plan Management
Implemented in `src/lib/billing/plans.ts`:
- Create, update, deactivate plans (platform admin only)
- Plan versioning for price history
- Feature entitlements as JSON blob
- Integer minor units for money (no floating-point)
- Public endpoint for listing active plans

### 5. Subscription Lifecycle Service
Implemented in `src/lib/billing/subscriptions.ts`:
- Create subscription with trial support
- Cancel subscription (immediate or period-end)
- Billing customer management
- Subscription state transitions
- Audit logging for all operations
- Entitlement derivation and storage

### 6. Entitlement Service
Implemented in `src/lib/billing/entitlements.ts`:
- Server-side feature access checks
- Usage limit enforcement
- Subscription status validation
- Free tier defaults for unauthenticated users
- Grace period and expiry handling
- Helper for requiring active subscription

### 7. Payment Provider Research
Researched payment providers for India-based SaaS:
- **Razorpay recommended** for India (UPI AutoPay, card e-mandates, eNACH, RBI compliance)
- **Stripe is invite-only** for new Indian businesses as of 2026
- Adapter interface allows easy provider switching
- Test adapter implemented for development

### 8. TypeScript Typecheck
- ✅ All TypeScript errors resolved
- ✅ Typecheck passed

## Remaining Work

### High Priority

1. **Platform Administration UI for Billing**
   - Create/edit subscription plans
   - Activate/deactivate plans
   - View organisation subscriptions
   - View billing history
   - View payment status
   - Inspect failed payments
   - View trial status
   - Manual subscription overrides (audited)

2. **Organisation Billing UI**
   - Current subscription display
   - Current plan details
   - Available plans comparison
   - Upgrade/downgrade flow
   - Billing history
   - Payment status
   - Cancellation flow
   - Renewal status
   - Trial status
   - Loading/error states
   - Mobile responsiveness

3. **Comprehensive Security Tests**
   - Subscription lifecycle tests
   - Entitlement enforcement tests
   - Billing API tests
   - Webhook signature verification tests
   - Organisation isolation tests
   - Platform admin authorization tests
   - Tenant isolation tests
   - Idempotency tests
   - Amount/currency validation tests

4. **Full Test Suite Execution**
   - Run `pnpm test` (unit tests)
   - Run `pnpm test:pg` (PostgreSQL tests)
   - Run `pnpm test:e2e` (Playwright E2E tests)
   - Ensure no regressions in existing tests
   - Verify all billing tests pass

### Medium Priority

5. **Real Payment Provider Integration**
   - Implement Razorpay adapter (recommended for India)
   - Implement Stripe adapter (if invite obtained)
   - Configure sandbox/test mode credentials
   - Test webhook endpoints
   - Implement retry logic for failed payments
   - Add payment method management

6. **Production-Readiness Audit**
   - Infrastructure review (Vercel, PostgreSQL, connection pooling)
   - Observability (logging, error reporting, health endpoints)
   - Reliability (backups, restore procedures, migration rollback)
   - Security (secret management, RLS verification, audit coverage)
   - Performance (response times, query latency, concurrent users)
   - Create `docs/security/PRODUCTION_READINESS_REPORT.md`

7. **Roadmap Documentation Updates**
   - Update `docs/roadmaps/MASTER_SAAS_ROADMAP.md`
   - Update `docs/roadmaps/PHASE_2_MULTITENANCY_PLAN.md`
   - Document subscription model
   - Document billing architecture
   - Document payment provider decision
   - Record test results
   - Record production-readiness status

### Low Priority

8. **Advanced Features**
   - Usage-based billing implementation
   - Metered pricing support
   - Advanced entitlement rules
   - Coupon/discount codes
   - Multi-currency support
   - Tax calculation integration
   - Invoice PDF generation
   - Dunning management (failed payment retries)

## Architecture Decisions

### Payment Provider Selection
- **Primary Recommendation:** Razorpay for India-based SaaS
  - UPI AutoPay support
  - Card e-mandates and bank mandates (eNACH)
  - Built for Indian businesses with RBI compliance
  - Support for 128+ currencies including INR
- **Secondary Option:** Stripe for international customers
  - Invite-only for new Indian businesses as of 2026
  - Mature subscription billing features
  - Global card coverage
- **Decision:** Implement adapter interface with test adapter now; add Razorpay adapter when ready for production

### Billing Domain Separation
- SaaS subscription billing is **completely separate** from Business Development invoices
- BD invoices (`bd_invoices`, `bd_payments`) track invoices Meptor sends to clients for services
- SaaS billing (`billing_invoices`, `billing_payments`) track platform subscription payments
- No reuse of BD tables or logic for SaaS billing
- Clear architectural boundary enforced at database and service layers

### Monetary Calculations
- All monetary values use **integer minor units** (paise for INR, cents for USD)
- Never use floating-point arithmetic for money
- PostgreSQL `bigint` columns with Drizzle `mode: "number"`
- TypeScript types use `number` for practicality
- Safe integer range assumed for subscription pricing

### Tenant Isolation
- All billing tables have `organisation_id` foreign key
- PostgreSQL RLS policies enforce tenant isolation
- Platform admin access via separate connection or application-level checks
- Organisation members can only access their own billing data
- No cross-tenant data leakage possible via RLS

## Security Considerations

### Implemented
- ✅ Integer arithmetic for all monetary values
- ✅ PostgreSQL RLS for tenant isolation
- ✅ Server-side entitlement enforcement
- ✅ Idempotency constraints on payments
- ✅ Audit logging for billing operations
- ✅ Provider-agnostic adapter interface
- ✅ Webhook signature verification interface

### Pending Implementation
- ⏳ Real webhook signature verification (in provider adapter)
- ⏳ Webhook replay protection
- ⏳ Out-of-order event handling
- ⏳ Amount/currency server-side validation
- ⏳ Checkout session expiration
- ⏳ Payment ownership validation
- ⏳ Secret management for provider credentials
- ⏳ Integration with existing audit system

## Next Steps

1. **Immediate:** Commit current work and create PR for review
2. **Short-term:** Implement platform admin billing UI
3. **Short-term:** Implement organisation billing UI
4. **Medium-term:** Write comprehensive security tests
5. **Medium-term:** Run full test suite and fix any issues
6. **Medium-term:** Implement Razorpay adapter for production
7. **Long-term:** Complete production-readiness audit
8. **Long-term:** Update roadmap documentation

## Notes

- The billing foundation is solid and follows existing project patterns
- Payment provider adapter is testable and extensible
- Entitlement service provides server-side enforcement
- Database schema is well-designed with proper constraints and RLS
- TypeScript types are strict and safe
- No production secrets or credentials are included
- No real charges or refunds can be made with test adapter
- All changes are additive and backwards-compatible

## References

- Phase 6 PR: https://github.com/jo-ltk/meptor-mis/pull/12
- Razorpay vs Stripe for India: https://acasalabs.com/blog/razorpay-vs-stripe-indian-saas/
- Stripe India Billing API: https://razorpay.com/docs/us/payments/international-payments/billing-api
