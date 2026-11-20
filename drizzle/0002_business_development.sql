CREATE TABLE "bd_companies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"industry" text,
	"contact" text,
	"phone" text,
	"email" text,
	"address" text,
	"notes" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bd_enquiries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"contact" text,
	"phone" text,
	"email" text,
	"enquiry_date" date NOT NULL,
	"lead_source_id" integer,
	"service_type_id" integer,
	"description" text,
	"assignee_id" text,
	"priority" text DEFAULT 'normal' NOT NULL,
	"status" text DEFAULT 'New' NOT NULL,
	"notes" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bd_follow_ups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"enquiry_id" uuid NOT NULL,
	"attempt_number" integer NOT NULL,
	"scheduled_date" date,
	"actual_date" date NOT NULL,
	"outcome" text NOT NULL,
	"notes" text,
	"next_action" text,
	"performed_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bd_invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invoice_number" text NOT NULL,
	"company_id" uuid NOT NULL,
	"work_order_id" uuid NOT NULL,
	"invoice_date" date NOT NULL,
	"due_date" date,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"status" text DEFAULT 'Issued' NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bd_invoices_invoice_number_unique" UNIQUE("invoice_number")
);
--> statement-breakpoint
CREATE TABLE "bd_lead_sources" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "bd_lead_sources_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "bd_payment_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"payment_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"amount_minor" bigint NOT NULL,
	"allocated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reverses_allocation_id" uuid,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bd_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"payment_date" date NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"method" text,
	"reference" text,
	"notes" text,
	"idempotency_key" text NOT NULL,
	"reverses_payment_id" uuid,
	"recorded_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bd_payments_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "bd_quotation_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quotation_id" uuid NOT NULL,
	"from_status" text,
	"to_status" text NOT NULL,
	"reason" text,
	"actor_id" text,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bd_quotations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quote_number" text NOT NULL,
	"company_id" uuid NOT NULL,
	"enquiry_id" uuid NOT NULL,
	"service_type_id" integer,
	"quote_date" date NOT NULL,
	"valid_until" date,
	"description" text,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"status" text DEFAULT 'Draft' NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bd_quotations_quote_number_unique" UNIQUE("quote_number")
);
--> statement-breakpoint
CREATE TABLE "bd_service_types" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "bd_service_types_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "bd_work_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_number" text NOT NULL,
	"company_id" uuid NOT NULL,
	"enquiry_id" uuid NOT NULL,
	"quotation_id" uuid NOT NULL,
	"description" text,
	"agreed_amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"start_date" date,
	"expected_end_date" date,
	"actual_end_date" date,
	"assignee_id" text,
	"status" text DEFAULT 'Not Started' NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bd_work_orders_order_number_unique" UNIQUE("order_number"),
	CONSTRAINT "bd_work_orders_quotation_id_unique" UNIQUE("quotation_id")
);
--> statement-breakpoint
ALTER TABLE "bd_companies" ADD CONSTRAINT "bd_companies_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_enquiries" ADD CONSTRAINT "bd_enquiries_company_id_bd_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."bd_companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_enquiries" ADD CONSTRAINT "bd_enquiries_lead_source_id_bd_lead_sources_id_fk" FOREIGN KEY ("lead_source_id") REFERENCES "public"."bd_lead_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_enquiries" ADD CONSTRAINT "bd_enquiries_service_type_id_bd_service_types_id_fk" FOREIGN KEY ("service_type_id") REFERENCES "public"."bd_service_types"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_enquiries" ADD CONSTRAINT "bd_enquiries_assignee_id_user_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_enquiries" ADD CONSTRAINT "bd_enquiries_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_follow_ups" ADD CONSTRAINT "bd_follow_ups_enquiry_id_bd_enquiries_id_fk" FOREIGN KEY ("enquiry_id") REFERENCES "public"."bd_enquiries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_follow_ups" ADD CONSTRAINT "bd_follow_ups_performed_by_user_id_fk" FOREIGN KEY ("performed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_invoices" ADD CONSTRAINT "bd_invoices_company_id_bd_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."bd_companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_invoices" ADD CONSTRAINT "bd_invoices_work_order_id_bd_work_orders_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."bd_work_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_invoices" ADD CONSTRAINT "bd_invoices_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_payment_allocations" ADD CONSTRAINT "bd_payment_allocations_payment_id_bd_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."bd_payments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_payment_allocations" ADD CONSTRAINT "bd_payment_allocations_invoice_id_bd_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."bd_invoices"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_payment_allocations" ADD CONSTRAINT "bd_payment_allocations_reverses_allocation_id_bd_payment_allocations_id_fk" FOREIGN KEY ("reverses_allocation_id") REFERENCES "public"."bd_payment_allocations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_payment_allocations" ADD CONSTRAINT "bd_payment_allocations_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_payments" ADD CONSTRAINT "bd_payments_company_id_bd_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."bd_companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_payments" ADD CONSTRAINT "bd_payments_reverses_payment_id_bd_payments_id_fk" FOREIGN KEY ("reverses_payment_id") REFERENCES "public"."bd_payments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_payments" ADD CONSTRAINT "bd_payments_recorded_by_user_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_quotation_history" ADD CONSTRAINT "bd_quotation_history_quotation_id_bd_quotations_id_fk" FOREIGN KEY ("quotation_id") REFERENCES "public"."bd_quotations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_quotation_history" ADD CONSTRAINT "bd_quotation_history_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_quotations" ADD CONSTRAINT "bd_quotations_company_id_bd_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."bd_companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_quotations" ADD CONSTRAINT "bd_quotations_enquiry_id_bd_enquiries_id_fk" FOREIGN KEY ("enquiry_id") REFERENCES "public"."bd_enquiries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_quotations" ADD CONSTRAINT "bd_quotations_service_type_id_bd_service_types_id_fk" FOREIGN KEY ("service_type_id") REFERENCES "public"."bd_service_types"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_quotations" ADD CONSTRAINT "bd_quotations_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_work_orders" ADD CONSTRAINT "bd_work_orders_company_id_bd_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."bd_companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_work_orders" ADD CONSTRAINT "bd_work_orders_enquiry_id_bd_enquiries_id_fk" FOREIGN KEY ("enquiry_id") REFERENCES "public"."bd_enquiries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_work_orders" ADD CONSTRAINT "bd_work_orders_quotation_id_bd_quotations_id_fk" FOREIGN KEY ("quotation_id") REFERENCES "public"."bd_quotations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_work_orders" ADD CONSTRAINT "bd_work_orders_assignee_id_user_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_work_orders" ADD CONSTRAINT "bd_work_orders_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bd_companies_name_idx" ON "bd_companies" USING btree ("name");--> statement-breakpoint
CREATE INDEX "bd_companies_phone_idx" ON "bd_companies" USING btree ("phone");--> statement-breakpoint
CREATE INDEX "bd_companies_email_idx" ON "bd_companies" USING btree ("email");--> statement-breakpoint
CREATE INDEX "bd_enquiries_company_idx" ON "bd_enquiries" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "bd_enquiries_date_idx" ON "bd_enquiries" USING btree ("enquiry_date");--> statement-breakpoint
CREATE INDEX "bd_enquiries_status_idx" ON "bd_enquiries" USING btree ("status");--> statement-breakpoint
CREATE INDEX "bd_enquiries_assignee_idx" ON "bd_enquiries" USING btree ("assignee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bd_followup_attempt_uq" ON "bd_follow_ups" USING btree ("enquiry_id","attempt_number");--> statement-breakpoint
CREATE INDEX "bd_followup_scheduled_idx" ON "bd_follow_ups" USING btree ("scheduled_date");--> statement-breakpoint
CREATE INDEX "bd_followup_actual_idx" ON "bd_follow_ups" USING btree ("actual_date");--> statement-breakpoint
CREATE INDEX "bd_invoices_company_idx" ON "bd_invoices" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "bd_invoices_work_idx" ON "bd_invoices" USING btree ("work_order_id");--> statement-breakpoint
CREATE INDEX "bd_invoices_date_idx" ON "bd_invoices" USING btree ("invoice_date");--> statement-breakpoint
CREATE INDEX "bd_invoices_due_idx" ON "bd_invoices" USING btree ("due_date");--> statement-breakpoint
CREATE UNIQUE INDEX "bd_allocation_reversal_uq" ON "bd_payment_allocations" USING btree ("reverses_allocation_id") WHERE "bd_payment_allocations"."reverses_allocation_id" is not null;--> statement-breakpoint
CREATE INDEX "bd_allocation_payment_idx" ON "bd_payment_allocations" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX "bd_allocation_invoice_idx" ON "bd_payment_allocations" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "bd_allocation_effective_idx" ON "bd_payment_allocations" USING btree ("allocated_at","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "bd_payment_reference_company_uq" ON "bd_payments" USING btree ("company_id","reference") WHERE "bd_payments"."reference" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "bd_payment_reversal_uq" ON "bd_payments" USING btree ("reverses_payment_id") WHERE "bd_payments"."reverses_payment_id" is not null;--> statement-breakpoint
CREATE INDEX "bd_payment_date_idx" ON "bd_payments" USING btree ("payment_date");--> statement-breakpoint
CREATE INDEX "bd_payment_company_idx" ON "bd_payments" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "bd_quote_history_quote_idx" ON "bd_quotation_history" USING btree ("quotation_id");--> statement-breakpoint
CREATE INDEX "bd_quote_history_date_idx" ON "bd_quotation_history" USING btree ("changed_at");--> statement-breakpoint
CREATE INDEX "bd_quotes_company_idx" ON "bd_quotations" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "bd_quotes_date_idx" ON "bd_quotations" USING btree ("quote_date");--> statement-breakpoint
CREATE INDEX "bd_quotes_status_idx" ON "bd_quotations" USING btree ("status");--> statement-breakpoint
CREATE INDEX "bd_work_company_idx" ON "bd_work_orders" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "bd_work_status_idx" ON "bd_work_orders" USING btree ("status");
--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_role_check" CHECK ("role" IS NULL OR "role" IN ('admin', 'manager', 'employee', 'viewer')) NOT VALID;--> statement-breakpoint
ALTER TABLE "bd_companies" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bd_service_types" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bd_lead_sources" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bd_enquiries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bd_follow_ups" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bd_quotations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bd_quotation_history" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bd_work_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bd_invoices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bd_payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bd_payment_allocations" ENABLE ROW LEVEL SECURITY;
