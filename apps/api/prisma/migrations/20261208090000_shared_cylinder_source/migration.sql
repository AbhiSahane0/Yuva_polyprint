-- Where a line's shared cylinders come from.
--
-- The count already said the works is not cutting them. This says who has
-- them: another line on the same quotation, a design already on a shelf here,
-- or a box the customer is bringing. Three different errands for the floor.
--
-- Null on every existing line, which is honest: nothing was shared, because
-- until last week there was no way to say so.
CREATE TYPE "SharedCylinderSource" AS ENUM ('THIS_QUOTATION', 'EXISTING_JOB', 'CUSTOMER');

ALTER TABLE "quotation_items"
  ADD COLUMN "shared_cylinders_from" "SharedCylinderSource",
  ADD COLUMN "shared_from_job_id" TEXT,
  ADD COLUMN "shared_from_note" TEXT NOT NULL DEFAULT '';

-- SetNull rather than Cascade: deleting a design must never delete the
-- quotation line that printed from it. The line keeps its count and its
-- note, and loses only the link.
ALTER TABLE "quotation_items"
  ADD CONSTRAINT "quotation_items_shared_from_job_id_fkey"
  FOREIGN KEY ("shared_from_job_id") REFERENCES "jobs"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "quotation_items_shared_from_job_id_idx"
  ON "quotation_items"("shared_from_job_id");
