-- Background jobs (Step 20): a unique key per scheduled notification makes
-- every job safe to run twice (INSERT ... ON CONFLICT DO NOTHING).
-- NULL for event notifications: NULLs never conflict in a UNIQUE index.

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "dedupe_key" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "notifications_dedupe_key_key" ON "notifications"("dedupe_key");
