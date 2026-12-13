CREATE TABLE "bd_followup_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"enquiry_id" uuid NOT NULL,
	"scheduled_date" date NOT NULL,
	"next_action" text NOT NULL,
	"status" text DEFAULT 'Pending' NOT NULL,
	"created_by" text,
	"completed_at" timestamp with time zone,
	"completed_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bd_followup_tasks" ADD CONSTRAINT "bd_followup_tasks_enquiry_id_bd_enquiries_id_fk" FOREIGN KEY ("enquiry_id") REFERENCES "public"."bd_enquiries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_followup_tasks" ADD CONSTRAINT "bd_followup_tasks_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_followup_tasks" ADD CONSTRAINT "bd_followup_tasks_completed_by_user_id_fk" FOREIGN KEY ("completed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bd_followup_tasks_enquiry_idx" ON "bd_followup_tasks" USING btree ("enquiry_id");--> statement-breakpoint
CREATE INDEX "bd_followup_tasks_queue_idx" ON "bd_followup_tasks" USING btree ("status","scheduled_date");
--> statement-breakpoint
ALTER TABLE "bd_followup_tasks" ENABLE ROW LEVEL SECURITY;
