import { describe, expect, it } from 'vitest';
import { displayMicron, totalMicron } from './quotation-math.js';

/**
 * **The thickness as the customer is told it.**
 *
 * The works quotes laminates in round numbers, the way the trade does: 65,
 * 75, 100. The arithmetic does not oblige — PET 12µ over a 72µ poly, plus the
 * 2µ of adhesive, comes to 86 — and "86 micron" on a quotation reads as a
 * specification nobody ordered.
 *
 * What is pinned here is that only the printed figure moves. `totalMicron`
 * sets the weight of every pouch whose plies have no density on record, so
 * rounding at the source would move money, not wording.
 */
describe('the thickness on the quotation', () => {
  it('rounds to the nearest five', () => {
    expect(displayMicron(86)).toBe(85);
    expect(displayMicron(64)).toBe(65);
    expect(displayMicron(51)).toBe(50);
    expect(displayMicron(99)).toBe(100);
  });

  it('leaves a figure that is already round alone', () => {
    for (const exact of [50, 65, 75, 100, 120]) {
      expect(displayMicron(exact)).toBe(exact);
    }
  });

  /* The case the works brought: a 72 micron poly on two layers. */
  it('turns the works’ own example into 85', () => {
    expect(totalMicron(2, 72)).toBe(86);
    expect(displayMicron(totalMicron(2, 72))).toBe(85);
  });

  /* A line with no thickness has nothing to round; 5 would be a lie. */
  it('answers zero for a line with no thickness', () => {
    expect(displayMicron(0)).toBe(0);
    expect(displayMicron(-3)).toBe(0);
    expect(displayMicron(Number.NaN)).toBe(0);
  });

  /*
   * The number that prices the job is untouched. If this ever fails, a
   * quotation's weights have moved because of a change meant for its wording.
   */
  it('does not disturb the figure the costing uses', () => {
    expect(totalMicron(2, 72)).toBe(86);
    expect(totalMicron(3, 25)).toBe(51);
    expect(totalMicron(2, 50)).toBe(64);
  });
});
