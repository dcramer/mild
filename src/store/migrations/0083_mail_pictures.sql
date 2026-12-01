ALTER TABLE "mail_bodies" ADD COLUMN "pictures" text;--> statement-breakpoint
ALTER TABLE "mail_bodies" ADD COLUMN "pictures_due" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "mail_bodies_pictures_due" ON "mail_bodies" USING btree ("user_id","account_id") WHERE "mail_bodies"."pictures_due";