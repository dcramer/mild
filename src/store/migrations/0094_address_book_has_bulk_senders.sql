-- The address book now holds who only sends in bulk, for the search to suggest: the pass goes through the record again (`fillAddresses`).
ALTER TABLE "mailboxes" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "mailboxes" SET "addresses_from" = '';--> statement-breakpoint
ALTER TABLE "mailboxes" FORCE ROW LEVEL SECURITY;
