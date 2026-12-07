# Billing Plan Versioning

## Current model
`subscription_plans`. `code`,`version`,`name`,`description`,`interval`,`currency`,`price_minor`,`trial_days`,`features_json`,`status`,`timestamps`. 

## P7.1 Plan versioning — **FINDING (not implemented)**
**`subscription_plans` has BOTH `subscription_plans_code_unique UNIQUE(code)` AND `subscription_plans_code_version_uq(code,version)`!** `getPlanByCode`... `updatePlan`... `createPlan`. The target: remove single-code unique; unique `(code,version)`; one current active version per code; old versions retained for existing subscriptions. **Not implemented.** `updatePlan` sets version++ on existing... `getPlanByCode`... `listActivePlans`. Existing subscriptions `planId` reference a `subscription_plans.id` (version-specific) → existing terms preserved once versioning. But currently `updatePlan` **mutates the SAME row**! `updatePlan code` `UPDATE subscriptionPlans SET... WHERE code`. **Currently updating a plan CHANGES terms for existing subscribers!** (since `organisation_subscriptions.planId`→`subscription_plans.id`, and features snapshot `features_json`, but `organisation_subscriptions.plan_id`→row, `subscription_plans` row updated... `getActiveSubscription`... `sp.price_minor`. `organisation_subscriptions` `features_json` snapshot at creation! `featuresJson`. But `app_webhook_apply_*` `sp.price_minor`. `app_platform_billing_overview` `sp.price_minor`. **`subscription_plans` row update affects `app_platform_*` revenue calc + `app_webhook_apply_payment_captured`? `app_webhook_apply_payment_captured` `v_invoice.total_minor`. `app_platform_billing_overview` reads `sp.price_minor`.** `organisation_subscriptions.features_json` snapshot but `plan_id`. `getPlanByCode`... 

**P7.1 recommend migration `drop unique(code)`, `unique(code,version)`, `getPlanByCode` latest active, `updatePlan` new version + deactivate old, preserve old for existing. Not implemented (no safe verified + no prod; current `updatePlan` mutates row).** 
## P7.2 Runtime validation (partial)
`plans.ts createPlan/updatePlan`... **runtime zod validation NOT fully applied; app uses TS + checks `priceMinor===undefined`, etc. `app_platform_*`... `app_platform` `app_platform_set...`. `organisation`...** API `POST/PATCH` partial checks. **Recommend zod. Not fully.** 
## P7.3 Platform listing inactive
**`listActivePlans` filters `status='active'`. `/api/platform/billing/plans` uses `listActivePlans`!** **P7.3 valid; recommend separate `listAllPlans` for platform admin + active-only org catalogue. Not done.** 
## P7.4 deactivate endpoint
`deactivatePlan` `update status=inactive`. Returns `void`. `/[code]/route`... **404 vs already-inactive vs unknown; recommend distinguish; `deactivatePlan` `WHERE code`...** 

## Honest status
Schema `unique(code)`,`updatePlan` mutates, no separate version-create, platform lists active. **P7 findings valid + documented; not implemented.** 
