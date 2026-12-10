import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MARGIN_BANDS,
  defaultMarginFor,
  formatMarginSlabs,
  marginFloorReachedAtKg,
  parseMarginSlabs,
  type MarginBands,
} from './margin-by-volume.js';

/**
 * **The boundaries are the whole of this rule, and the works' own document
 * contradicted itself about one of them.**
 *
 * A table and a worked example said the boundary weight takes the higher
 * margin; a later line said the lower. Three points of margin on a 500 kg
 * order is not a rounding question, so every boundary is pinned here rather
 * than left to whoever reads the code next.
 */
describe('the works’ own table', () => {
  it('asks the most of the smallest orders', () => {
    for (const kg of [1, 100, 299, 300]) {
      expect(defaultMarginFor(kg), `${kg} kg`).toBe(20);
    }
  });

  it('steps down at each boundary, the boundary taking the higher margin', () => {
    expect(defaultMarginFor(300)).toBe(20);
    expect(defaultMarginFor(300.001)).toBe(17);
    expect(defaultMarginFor(500)).toBe(17);
    expect(defaultMarginFor(500.001)).toBe(15);
    expect(defaultMarginFor(1000)).toBe(15);
  });

  /*
   * "Each further 1,000 kg" — and any part of the next thousand buys the
   * step, which is what keeps this reading the same way as the slabs above
   * it: 1,001 kg is into the next thousand and is quoted there.
   */
  it('falls half a point for every further thousand kilograms', () => {
    expect(defaultMarginFor(1000.001)).toBe(14.5);
    expect(defaultMarginFor(2000)).toBe(14.5);
    expect(defaultMarginFor(2001)).toBe(14);
    expect(defaultMarginFor(3000)).toBe(14);
    expect(defaultMarginFor(5000)).toBe(13);
  });

  it('stops at seven per cent and stays there', () => {
    expect(defaultMarginFor(16_000)).toBe(7.5);
    expect(defaultMarginFor(17_000)).toBe(7);
    /* However large. A 50-tonne order is not quoted at a loss. */
    expect(defaultMarginFor(50_000)).toBe(7);
    expect(defaultMarginFor(1_000_000)).toBe(7);
  });

  it('says where the floor is reached, for the screen to print', () => {
    expect(marginFloorReachedAtKg()).toBe(17_000);
  });

  it('gives a line being typed the highest figure, not nothing', () => {
    /* Starting low would walk the rate UP as the quantity is typed, which
       reads as the screen changing its mind about the price. */
    for (const nothing of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(defaultMarginFor(nothing)).toBe(20);
    }
  });
});

/**
 * The works can change the table, so the table has to come from somewhere
 * other than this file — and anything it is given has to produce a price.
 */
describe('a table the works has edited', () => {
  const flat: MarginBands = {
    slabs: [{ upToKg: 1000, percent: 12 }],
    taperStepKg: 500,
    taperStepPercent: 1,
    floorPercent: 9,
  };

  it('is used in place of the works’ own', () => {
    expect(defaultMarginFor(900, flat)).toBe(12);
    expect(defaultMarginFor(1500, flat)).toBe(11);
    expect(defaultMarginFor(2000, flat)).toBe(10);
    expect(defaultMarginFor(10_000, flat)).toBe(9);
  });

  /* A table with no taper is a table that stops: the last slab's margin
     applies to everything above it rather than falling to nothing. */
  it('holds the last slab when there is no taper', () => {
    const noTaper: MarginBands = { ...flat, taperStepKg: 0, taperStepPercent: 0 };
    expect(defaultMarginFor(1_000_000, noTaper)).toBe(12);
  });

  /* An empty table is not an instruction to quote at nothing. */
  it('falls back to the works’ own when handed no slabs at all', () => {
    const empty: MarginBands = { ...DEFAULT_MARGIN_BANDS, slabs: [] };
    expect(defaultMarginFor(100, empty)).toBe(20);
  });
});

/**
 * The table is stored as one line of text, because the settings history is a
 * list somebody scans to answer "what was the table in March" — and
 * `300:20, 500:17, 1000:15` answers that at a glance where JSON does not.
 */
describe('the table, written down and read back', () => {
  it('survives the round trip', () => {
    const written = formatMarginSlabs(DEFAULT_MARGIN_BANDS.slabs);
    expect(written).toBe('300:20, 500:17, 1000:15');
    expect(parseMarginSlabs(written)).toEqual(DEFAULT_MARGIN_BANDS.slabs);
  });

  it('is forgiving about spacing, because a person types it', () => {
    expect(parseMarginSlabs('300:20,500:17 , 1000:15')).toEqual(DEFAULT_MARGIN_BANDS.slabs);
  });

  /* A table typed out of order is a table whose first matching slab is the
     wrong one — 20% would be handed to a 1,000 kg order. */
  it('puts a table typed out of order back into order', () => {
    expect(parseMarginSlabs('1000:15, 300:20, 500:17')).toEqual(DEFAULT_MARGIN_BANDS.slabs);
  });

  /*
   * Null, not a guess. A half-read margin table prices quotations, looks
   * deliberate, and is found out when a customer asks why two similar orders
   * were quoted differently.
   */
  it('refuses anything it cannot trust', () => {
    for (const bad of [
      '',
      '   ',
      'three hundred:20',
      '300',
      '300:20:17',
      '300:',
      '-5:20',
      '300:120',
      '0:20',
    ]) {
      expect(parseMarginSlabs(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});
