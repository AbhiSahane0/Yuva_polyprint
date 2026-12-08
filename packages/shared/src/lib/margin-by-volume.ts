/**
 * **The margin falls as the order grows.**
 *
 * A small order carries the same setup as a large one over a fraction of the
 * film, so the works asks more of it. The works' own table:
 *
 * | Order | Margin |
 * |---|---|
 * | up to 300 kg | 20% |
 * | 301–500 kg | 17% |
 * | 501–1,000 kg | 15% |
 * | each further 1,000 kg | half a point less |
 * | 17,000 kg and up | 7%, and no lower |
 *
 * Boundaries are inclusive, and deliberately: the works' table reads "less
 * than equal", and 500 kg is quoted at 17% rather than 15%. It is the rule the
 * system has always used at its one old break point, kept as the table grew.
 *
 * It applies **per quantity, not per quotation**. A document priced at 250,
 * 500 and 1,000 kg carries 20%, 17% and 15% — one margin for the whole thing
 * would make at least two of its own columns wrong.
 *
 * **Every figure here is the works', and every figure here is editable**, from
 * the costing master, on the dated settings every other overhead uses. That
 * matters more than it looks: a quotation written in March reprices on March's
 * table, so changing the slabs next year cannot silently rewrite what was
 * quoted last year.
 */

/** One slab of the table: everything up to and including `upToKg`. */
export interface MarginSlab {
  upToKg: number;
  percent: number;
}

/**
 * The whole rule — the named slabs, and what happens past the last of them.
 *
 * The taper is a rule rather than a hundred more rows, because that is how the
 * works says it: "after that, half a point for every thousand kilograms, down
 * to seven". Writing it out as rows would be the same thing said worse, and
 * the office would have to maintain it.
 */
export interface MarginBands {
  /** Smallest first. Each bound is inclusive. */
  slabs: MarginSlab[];
  /** How much more weight buys another step down. */
  taperStepKg: number;
  /** How far the margin falls per step. */
  taperStepPercent: number;
  /** And never below this, however large the order. */
  floorPercent: number;
}

/** The works' table as it stands, and what an unconfigured system uses. */
export const DEFAULT_MARGIN_BANDS: MarginBands = {
  slabs: [
    { upToKg: 300, percent: 20 },
    { upToKg: 500, percent: 17 },
    { upToKg: 1000, percent: 15 },
  ],
  taperStepKg: 1000,
  taperStepPercent: 0.5,
  floorPercent: 7,
};

/**
 * The slabs as one line of text: `300:20, 500:17, 1000:15`.
 *
 * Settings are stored as strings, and this is the shape chosen for them. JSON
 * would survive a round trip just as well and reads far worse in the settings
 * history, which is a list somebody scans to answer "what was the table in
 * March" — `300:20, 500:17, 1000:15` answers that at a glance.
 */
export function formatMarginSlabs(slabs: MarginSlab[]): string {
  return slabs.map((slab) => `${slab.upToKg}:${slab.percent}`).join(', ');
}

/**
 * Reads that line back, and refuses anything it cannot trust.
 *
 * Null rather than a guess on anything malformed, so the caller falls back to
 * the works' own table. A half-parsed margin table is the worst of the three
 * outcomes: it prices quotations, it looks deliberate, and nobody finds out
 * until a customer asks why two similar orders were quoted differently.
 *
 * Sorted on the way out, because a table typed out of order is a table whose
 * first matching slab is not the right one.
 */
export function parseMarginSlabs(value: string): MarginSlab[] | null {
  const parts = value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;

  const slabs: MarginSlab[] = [];
  for (const part of parts) {
    const [left, right, ...rest] = part.split(':');
    if (rest.length > 0 || left === undefined || right === undefined) return null;

    /*
     * Checked as text before it is a number, because `Number('')` is 0 and
     * nought is a margin somebody might genuinely mean. "300:" is a half-typed
     * row, not a row quoted at nothing.
     */
    if (left.trim() === '' || right.trim() === '') return null;

    const upToKg = Number(left.trim());
    const percent = Number(right.trim());
    if (!Number.isFinite(upToKg) || !Number.isFinite(percent)) return null;
    if (upToKg <= 0 || percent < 0 || percent >= 100) return null;

    slabs.push({ upToKg, percent });
  }

  return slabs.sort((a, b) => a.upToKg - b.upToKg);
}

/**
 * What this quantity is quoted at, before any override.
 *
 * A quantity of nothing gets the **highest** margin rather than none: a line
 * being typed has no quantity yet, and starting at the large-order figure
 * would walk the rate up as the office types, which reads as the screen
 * changing its mind about the price.
 */
export function defaultMarginFor(
  quantityKg: number,
  bands: MarginBands = DEFAULT_MARGIN_BANDS,
): number {
  const slabs = bands.slabs.length > 0 ? bands.slabs : DEFAULT_MARGIN_BANDS.slabs;
  const first = slabs[0] as MarginSlab;
  const last = slabs[slabs.length - 1] as MarginSlab;

  if (!Number.isFinite(quantityKg) || quantityKg <= 0) return first.percent;

  for (const slab of slabs) {
    if (quantityKg <= slab.upToKg) return slab.percent;
  }

  /*
   * Past the table. A step is bought by any part of the next `taperStepKg`,
   * not only a whole one — 1,001 kg is into the next thousand and is quoted
   * there, which is what "each further 1,000 kg" means to the works and what
   * keeps the slab bounds above reading the same way.
   */
  if (!(bands.taperStepKg > 0) || !(bands.taperStepPercent > 0)) return last.percent;

  const steps = Math.ceil((quantityKg - last.upToKg) / bands.taperStepKg);
  const tapered = last.percent - steps * bands.taperStepPercent;

  return Math.max(tapered, bands.floorPercent);
}

/**
 * The weight at which the margin stops falling.
 *
 * Only to say so on screen — "7% from 17,000 kg" is a sentence the office can
 * check against the works' own table, where a bare 7% is not.
 */
export function marginFloorReachedAtKg(bands: MarginBands = DEFAULT_MARGIN_BANDS): number {
  const last = bands.slabs[bands.slabs.length - 1];
  if (!last || !(bands.taperStepKg > 0) || !(bands.taperStepPercent > 0)) return 0;

  const toFall = last.percent - bands.floorPercent;
  if (toFall <= 0) return last.upToKg;

  return last.upToKg + Math.ceil(toFall / bands.taperStepPercent) * bands.taperStepKg;
}
