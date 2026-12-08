CREATE TABLE "muted_threads" (
	"user_id" integer DEFAULT current_setting('sift.user')::integer NOT NULL,
	"account_id" text NOT NULL,
	"thread_id" text NOT NULL,
	"muted_at" bigint NOT NULL,
	CONSTRAINT "muted_threads_user_id_account_id_thread_id_pk" PRIMARY KEY("user_id","account_id","thread_id")
);
--> statement-breakpoint
ALTER TABLE "muted_threads" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "decisions" DROP CONSTRAINT "decisions_stage";--> statement-breakpoint
ALTER TABLE "muted_threads" ADD CONSTRAINT "muted_threads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "muted_threads" ADD CONSTRAINT "muted_threads_user_id_account_id_mailboxes_user_id_id_fk" FOREIGN KEY ("user_id","account_id") REFERENCES "public"."mailboxes"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decisions" ADD CONSTRAINT "decisions_stage" CHECK ("decisions"."stage" IN ('muted', 'rules', 'classifier', 'model', 'fallback'));--> statement-breakpoint
CREATE POLICY "own" ON "muted_threads" AS PERMISSIVE FOR ALL TO "sift_app" USING (user_id = nullif(current_setting('sift.user', true), '')::integer) WITH CHECK (user_id = nullif(current_setting('sift.user', true), '')::integer);