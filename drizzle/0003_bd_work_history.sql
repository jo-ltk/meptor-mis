CREATE TABLE "bd_work_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"work_order_id" uuid NOT NULL,
	"from_status" text,
	"to_status" text NOT NULL,
	"actor_id" text,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bd_work_history" ADD CONSTRAINT "bd_work_history_work_order_id_bd_work_orders_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."bd_work_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bd_work_history" ADD CONSTRAINT "bd_work_history_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bd_work_history_order_idx" ON "bd_work_history" USING btree ("work_order_id");--> statement-breakpoint
CREATE INDEX "bd_work_history_date_idx" ON "bd_work_history" USING btree ("changed_at");
--> statement-breakpoint
ALTER TABLE "bd_work_history" ENABLE ROW LEVEL SECURITY;
