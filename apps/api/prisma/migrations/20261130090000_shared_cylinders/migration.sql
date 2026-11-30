-- Cylinders a line shares with another job on the same quotation.
--
-- Charged once, on the line that was quoted first. Defaulted to nought, which
-- is what every existing line means: nothing was shared because there was no
-- way to say so.
ALTER TABLE "quotation_items"
  ADD COLUMN "shared_cylinders" INTEGER NOT NULL DEFAULT 0;
