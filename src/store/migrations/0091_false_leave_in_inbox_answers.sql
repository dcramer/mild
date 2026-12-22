-- From 2026-11-23 to 2026-12-22, Archive and Spam in Inbox recorded Leave in inbox as the person's answer about mail
-- Mild had left there. Those answers go, with the example each kept and the decision some wrote (David, 2026-12-22).
--
-- One is told by: agreeing with Mild's own Leave in inbox (a press only repeated what the row said, so an answer that
-- corrected Mild is never one), and a change by hand that took the mail out within the five minutes a request may run.
-- An answer the person picked was carried out, so left a decision of theirs that says so. Where picking it changed nothing
-- it left none, and the press after it wrote over its time: a row whose time is later than rows after it is such a one,
-- and stays. Until 2026-12-09 the reader's pick was not carried out either, so one with a decision of its own stays too.
--
-- Every person's rows at once, so the tables' owner is let past their policies until the end of the migration.
ALTER TABLE "feedback" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "examples" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "decisions" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "actions" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
WITH pressed AS (
  SELECT f."id", f."user_id", f."account_id", d."message_id", f."created_at"
  FROM "feedback" f
  JOIN "decisions" d ON d."user_id" = f."user_id" AND d."id" = f."decision_id"
  WHERE f."label_id" = 'everything_else' AND f."via" = 'dashboard' AND f."verdict" = 'right' AND f."disposition" = 'keep'
    AND d."label_id" = 'everything_else'
    AND f."created_at" >= 1795467524000 AND f."created_at" < 1797960600000
    AND EXISTS (
      SELECT 1 FROM "actions" a
      WHERE a."user_id" = f."user_id" AND a."account_id" = f."account_id" AND a."message_id" = d."message_id"
        AND a."type" IN ('archive', 'spam') AND a."decision_id" IS NULL AND a."alongside" IS NULL
        AND a."created_at" BETWEEN f."created_at" AND f."created_at" + 300000
    )
    AND NOT EXISTS (
      SELECT 1 FROM "decisions" own
      WHERE own."user_id" = f."user_id" AND own."account_id" = f."account_id" AND own."message_id" = d."message_id"
        AND own."by_user" AND own."rule_id" IS NULL AND own."label_id" = 'everything_else'
        AND (own."carry_out" OR own."decided_at" <> f."created_at" OR f."created_at" < 1796774400000)
    )
    AND NOT EXISTS (
      SELECT 1 FROM "feedback" later
      WHERE later."user_id" = f."user_id" AND later."id" > f."id" AND later."created_at" < f."created_at" - 60000
    )
), answers AS (
  DELETE FROM "feedback" f USING pressed p WHERE f."user_id" = p."user_id" AND f."id" = p."id"
), kept AS (
  DELETE FROM "examples" e USING pressed p
  WHERE e."user_id" = p."user_id" AND e."account_id" = p."account_id" AND e."message_id" = p."message_id"
    AND e."label_id" = 'everything_else' AND e."marked_at" = p."created_at"
)
DELETE FROM "decisions" own USING pressed p
WHERE own."user_id" = p."user_id" AND own."account_id" = p."account_id" AND own."message_id" = p."message_id"
  AND own."by_user" AND own."rule_id" IS NULL AND NOT own."carry_out" AND own."label_id" = 'everything_else' AND own."decided_at" = p."created_at"
  AND NOT EXISTS (SELECT 1 FROM "actions" a WHERE a."user_id" = own."user_id" AND a."decision_id" = own."id")
  AND NOT EXISTS (SELECT 1 FROM "feedback" f WHERE f."user_id" = own."user_id" AND f."decision_id" = own."id");--> statement-breakpoint
ALTER TABLE "feedback" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "examples" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "decisions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "actions" FORCE ROW LEVEL SECURITY;
