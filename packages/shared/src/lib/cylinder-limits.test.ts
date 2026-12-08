import { describe, expect, it } from 'vitest';
import {
  CYLINDER_CIRCUMFERENCE,
  CYLINDER_FACE,
  MAX_CYLINDER_FACE_MM,
  cylinderWarnings,
  type CylinderLimits,
} from './quotation-math.js';

/**
 * **What the engraver can cut, said on the screen rather than on the phone.**
 *
 * Both cylinder sizes are worked out from the design and the repeats, so a
 * cylinder the works cannot have engraved is something the office would
 * otherwise discover from the engraver — after the quotation went out, at a
 * price built on a cylinder that does not exist.
 *
 * The limits are the works' own: **450 to 1060 mm** across the face, **400 to
 * 600 mm** around. Both are warnings and neither blocks. An enquiry is allowed
 * to describe something the works cannot make — that is half of what an enquiry
 * is for — and the fix is two boxes above, the lanes and the repeats.
 *
 * Measured against the imported register on 2026-09-14, which is why this is
 * worth having:
 *
 *   46 of 395 jobs with a height (12%) have NO repeat 1..12 inside 400–600;
 *      43 of those sit between 301 and 399 mm, where one repeat is short of
 *      400 and two is already past 600
 *   29 of 411 implied faces are under 450 mm, and 1 is over 1060
 */
describe('cylinder limits', () => {
  const ok = { cylinderWidth: 780, cylinderCircumference: 460 };

  it('says nothing about a cylinder that can be cut', () => {
    expect(cylinderWarnings(ok)).toEqual([]);
  });

  it.each([
    ['a face under the minimum', { cylinderWidth: 280 }, 'width'],
    ['a face over the maximum', { cylinderWidth: 1200 }, 'width'],
    ['a circumference under the minimum', { cylinderCircumference: 350 }, 'circumference'],
    ['a circumference over the maximum', { cylinderCircumference: 700 }, 'circumference'],
  ])('warns about %s', (_label, override, field) => {
    const warnings = cylinderWarnings({ ...ok, ...override });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.field).toBe(field);
  });

  it('warns about both at once, each under its own box', () => {
    const warnings = cylinderWarnings({ cylinderWidth: 200, cylinderCircumference: 900 });
    expect(warnings.map((w) => w.field)).toEqual(['width', 'circumference']);
  });

  /*
   * The message has to name the box that fixes it. Neither size is typed — they
   * are worked out — so "450 to 1060" under a figure nobody can edit leaves the
   * office looking for the control.
   */
  it('names the figure and the box that changes it', () => {
    const [face] = cylinderWarnings({ ...ok, cylinderWidth: 1200 });
    expect(face?.message).toContain('1200');
    expect(face?.message).toContain('450');
    expect(face?.message).toContain('1060');
    expect(face?.message).toContain('lanes across');

    const [around] = cylinderWarnings({ ...ok, cylinderCircumference: 700 });
    expect(around?.message).toContain('700');
    expect(around?.message).toContain('repeats around');
  });

  /*
   * A line still being typed has no size yet. A form that complains before
   * anything has been entered is one people learn to click past, and by then it
   * is not warning about anything.
   */
  it('stays quiet on a line with no size yet', () => {
    expect(cylinderWarnings({ cylinderWidth: 0, cylinderCircumference: 0 })).toEqual([]);
  });

  /**
   * **`CYLINDER_FACE.MAX` and `MAX_CYLINDER_FACE_MM` are different numbers on
   * purpose**, and merging them would move the price of every job.
   *
   * 800 is what the works actually runs, and the lane suggestion is built on
   * it — `floor((800 − 80) ÷ width)` reproduces the lanes the works chose on
   * 82% of the imported jobs. 1060 is what the engraver can cut. Raising the
   * suggestion to 1060 would put more lanes across every web, which changes the
   * running metres, the machine minutes and therefore the rate.
   */
  it('keeps what the works runs apart from what the engraver can cut', () => {
    expect(MAX_CYLINDER_FACE_MM).toBeLessThan(CYLINDER_FACE.MAX);
    // So a suggested face is never itself a warning.
    expect(MAX_CYLINDER_FACE_MM).toBeGreaterThan(CYLINDER_FACE.MIN);
    expect(CYLINDER_CIRCUMFERENCE.PREFERRED).toBeGreaterThanOrEqual(CYLINDER_CIRCUMFERENCE.MIN);
    expect(CYLINDER_CIRCUMFERENCE.PREFERRED).toBeLessThanOrEqual(CYLINDER_CIRCUMFERENCE.MAX);
  });
});

/**
 * **The limits are the works', not this file's.**
 *
 * They were constants in a source file that nobody at the works could reach,
 * and they are figures that move: a second engraver, a new press. They now
 * come from the costing master, and the constants above are only the fallback
 * — so what matters is that a caller handing in different numbers gets
 * different answers.
 */
describe('limits the works has changed', () => {
  const tight: CylinderLimits = {
    faceMinMm: 500,
    faceMaxMm: 800,
    circumferenceMinMm: 450,
    circumferenceMaxMm: 520,
    mountingMm: 60,
  };

  it('judges the cylinder against the works’ own range', () => {
    /* 900 is fine on the shipped 450–1060 and too wide on this engraver. */
    const fine = cylinderWarnings({ cylinderWidth: 900, cylinderCircumference: 500 });
    const wide = cylinderWarnings({ cylinderWidth: 900, cylinderCircumference: 500 }, tight);

    expect(fine).toHaveLength(0);
    expect(wide.map((w) => w.field)).toEqual(['width']);
    expect(wide[0]?.message).toContain('500–800');
  });

  it('judges the circumference the same way', () => {
    const warnings = cylinderWarnings({ cylinderWidth: 700, cylinderCircumference: 560 }, tight);
    expect(warnings.map((w) => w.field)).toEqual(['circumference']);
    expect(warnings[0]?.message).toContain('450–520');
  });
});

/**
 * **And the design itself, which changing the lanes cannot rescue.**
 *
 * The cylinder warnings are answered by running more lanes or more repeats
 * around. These two cannot be: a pouch wider than the widest face less its
 * mounting will not fit at one lane, let alone several, and one taller than
 * the biggest circumference will not fit a single repeat. The job needs a
 * different size or a different works — and it was only being found out when
 * the engraver turned the job down.
 */
describe('a design too big for any cylinder', () => {
  it('says so about the width, and says what the limit is', () => {
    const warnings = cylinderWarnings({
      cylinderWidth: 1000,
      cylinderCircumference: 500,
      filmWidthMm: 1200,
    });

    const width = warnings.find((w) => w.field === 'actualWidth');
    /* 1060 less 80 of mounting. The arithmetic is in the message because the
       office cannot be expected to do it from two other screens. */
    expect(width?.message).toContain('980');
    expect(width?.message).toContain('No number of lanes will fit it.');
  });

  it('says so about the height', () => {
    const warnings = cylinderWarnings({
      cylinderWidth: 700,
      cylinderCircumference: 500,
      filmHeightMm: 700,
    });
    expect(warnings.find((w) => w.field === 'actualHeight')?.message).toContain('600');
  });

  /* Measured on the FILM, not the pouch: a gusset is part of what the
     cylinder carries, and the office does not add it up in its head. */
  it('lets a design that fits through without comment', () => {
    expect(
      cylinderWarnings({
        cylinderWidth: 720,
        cylinderCircumference: 540,
        filmWidthMm: 320,
        filmHeightMm: 180,
      }),
    ).toHaveLength(0);
  });

  /* A caller with only the cylinder figures still gets the cylinder
     warnings, and no invented ones about a size it never supplied. */
  it('says nothing about a size it was not given', () => {
    expect(cylinderWarnings({ cylinderWidth: 720, cylinderCircumference: 540 })).toHaveLength(0);
  });
});
