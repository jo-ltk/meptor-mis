-- Configuration tables were created when the app had one tenant, so their natural-key uniqueness was global.
-- A second organisation could not receive its own stages, sources or lists (duplicate key). Re-scope each key to the organisation.
-- Existing rows already satisfy the new, weaker constraints (every row has an organisation_id), so this cannot fail on current data.
DROP INDEX IF EXISTS "stage_type_key_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "stage_type_key_uq" ON "stage_definitions" USING btree ("organisation_id","lead_type","key");--> statement-breakpoint
DROP INDEX IF EXISTS "stage_alias_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "stage_alias_uq" ON "stage_aliases" USING btree ("organisation_id","lead_type","alias");--> statement-breakpoint
ALTER TABLE "lead_sources" DROP CONSTRAINT IF EXISTS "lead_sources_name_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "lead_sources_org_name_uq" ON "lead_sources" USING btree ("organisation_id","name");--> statement-breakpoint
ALTER TABLE "source_aliases" DROP CONSTRAINT IF EXISTS "source_aliases_alias_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "source_aliases_org_alias_uq" ON "source_aliases" USING btree ("organisation_id","alias");--> statement-breakpoint
DROP INDEX IF EXISTS "lookup_list_value_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "lookup_list_value_uq" ON "lookup_values" USING btree ("organisation_id","list","value");--> statement-breakpoint
ALTER TABLE "bd_lead_sources" DROP CONSTRAINT IF EXISTS "bd_lead_sources_name_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "bd_lead_sources_org_name_uq" ON "bd_lead_sources" USING btree ("organisation_id","name");--> statement-breakpoint
ALTER TABLE "bd_service_types" DROP CONSTRAINT IF EXISTS "bd_service_types_name_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "bd_service_types_org_name_uq" ON "bd_service_types" USING btree ("organisation_id","name");
