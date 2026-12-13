ALTER TABLE "actions" ADD COLUMN "send_hash" text;--> statement-breakpoint
ALTER TABLE "decisions" ADD COLUMN "forward_revision" integer;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "arrived" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "rules" ADD COLUMN "revision" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "actions_send_once" ON "actions" USING btree ("user_id","account_id","send_hash") WHERE "actions"."send_hash" IS NOT NULL AND "actions"."status" <> 'failed';