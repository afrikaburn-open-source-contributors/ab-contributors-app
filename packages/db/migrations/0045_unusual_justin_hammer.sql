ALTER TYPE "public"."security_event_kind" ADD VALUE 'afrikaburn_connected';--> statement-breakpoint
ALTER TYPE "public"."security_event_kind" ADD VALUE 'afrikaburn_disconnected';--> statement-breakpoint
ALTER TYPE "public"."security_event_kind" ADD VALUE 'account_reclaimed';--> statement-breakpoint
CREATE UNIQUE INDEX "account_provider_account_unique" ON "account" USING btree ("provider_id","account_id");