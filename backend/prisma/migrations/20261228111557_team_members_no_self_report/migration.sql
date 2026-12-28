-- Written by hand: Prisma's schema language has no CHECK constraints.
-- A person can never report to themselves, guaranteed by the database itself,
-- even if application code has a bug. (Longer loops such as A -> B -> A are
-- prevented in the service, inside a serializable transaction.)
ALTER TABLE "team_members"
  ADD CONSTRAINT "team_members_not_self_report"
  CHECK ("reports_to_user_id" IS NULL OR "reports_to_user_id" <> "user_id");
