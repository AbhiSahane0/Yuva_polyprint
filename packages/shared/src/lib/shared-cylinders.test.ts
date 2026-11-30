import { describe, expect, it } from 'vitest';
import { quotationItemSchema } from '../schemas/quotation.js';
import { computeItemGeometry } from './quotation-math.js';

/**
 * **Two jobs, one set of cylinders.**
 *
 * Two packs in a range print six colours each, and four of the six cylinders
 * carry artwork common to both — the brand block, the barcode panel, the
 * FSSAI mark. The works engraves those four once and mounts them on both
 * jobs. The second job still prints six colours, on six stations, with six
 * colours' worth of ink. Only the engraving is already bought.
 *
 * Before this there was one number for both facts. The office wanting the
 * right money had to type 2 into the cylinder box — and that box drives the
 * colour strip, so two colours were deleted off the line, taking their ink
 * and their stations with them. The quotation came out cheaper than it should
 * have and the job sheet came out wrong.
 */

/** Enough of a line for the schema to accept, six colours on six cylinders. */
const LINE = {
  jobName: 'Samadhan Papad Brown',
  jobKind: 'POUCH',
  pouchType: 'THREE_SIDE_SEAL',
  widthMm: 320,
  heightMm: 180,
  layers: [
    { materialId: 'm1', micron: 12 },
    { materialId: 'm2', micron: 54 },
  ],
  pricingBasis: 'PER_KG',
  quantities: [{ quantityKg: 300, ratePerKg: 305 }],
  repeatWidth: 2,
  repeatHeight: 2,
  cylinderCount: 6,
} as const;

describe('saying how many cylinders are shared', () => {
  it('shares none unless somebody says so', () => {
    expect(quotationItemSchema.parse(LINE).sharedCylinders).toBe(0);
  });

  it('keeps the count the office typed', () => {
    const item = quotationItemSchema.parse({ ...LINE, sharedCylinders: 4 });
    expect(item.sharedCylinders).toBe(4);
    /* And the line still prints six. That is the whole point. */
    expect(item.cylinderCount).toBe(6);
  });

  /*
   * More shared than exist would bill a negative number of cylinders — money
   * OFF the quotation — so it is capped rather than kept as typed.
   */
  it('never shares more cylinders than the line has', () => {
    const item = quotationItemSchema.parse({ ...LINE, sharedCylinders: 9 });
    expect(item.sharedCylinders).toBe(6);
  });

  it('refuses a negative count outright', () => {
    expect(quotationItemSchema.safeParse({ ...LINE, sharedCylinders: -1 }).success).toBe(false);
  });
});

/** ₹2.50 a square centimetre, as the works' settings have it. */
const RATE = 2.5;

const GEOMETRY = {
  layerCount: 2,
  micron: 66,
  gsm: 90,
  widthMm: 320,
  heightMm: 180,
  makesPouches: true,
  repeatWidth: 2,
  repeatHeight: 2,
  cylinderCount: 6,
  mountingMm: 80,
} as const;

describe('what the second job is billed', () => {
  it('charges for the two it is having cut, not the six it prints', () => {
    const all = computeItemGeometry({ ...GEOMETRY } as never, RATE);
    const shared = computeItemGeometry({ ...GEOMETRY, sharedCylinders: 4 } as never, RATE);

    expect(all.cylindersCharged).toBe(6);
    expect(shared.cylindersCharged).toBe(2);

    /* The per-cylinder figure is a property of the size, so it does not move;
       only how many of them are being paid for. */
    expect(shared.costPerCylinder).toBe(all.costPerCylinder);
    expect(shared.totalCylinderCost).toBe(all.costPerCylinder * 2);
  });

  it('charges nothing when every cylinder is already on another job', () => {
    const line = computeItemGeometry({ ...GEOMETRY, sharedCylinders: 6 } as never, RATE);

    expect(line.cylindersCharged).toBe(0);
    expect(line.totalCylinderCost).toBe(0);
  });

  /*
   * Freight follows the engraving. A set that is not being cut for this line
   * is not being delivered for it either — the same rule a line with no
   * cylinders at all already follows.
   */
  it('bills no delivery when nothing is being cut for this line', () => {
    const line = computeItemGeometry(
      { ...GEOMETRY, sharedCylinders: 6, transportCost: 1500 } as never,
      RATE,
    );
    expect(line.totalCylinderCost).toBe(0);
  });

  it('still bills delivery when some of the set is being cut', () => {
    const line = computeItemGeometry(
      { ...GEOMETRY, sharedCylinders: 4, transportCost: 1500 } as never,
      RATE,
    );
    expect(line.totalCylinderCost).toBe(line.costPerCylinder * 2 + 1500);
  });

  /* A repeat charges nothing for its set whatever is shared, and sharing
     cannot resurrect a charge the repeat already removed. */
  it('leaves a repeat charging nothing', () => {
    const line = computeItemGeometry(
      { ...GEOMETRY, chargeCylinders: false, sharedCylinders: 4 } as never,
      RATE,
    );
    expect(line.cylindersCharged).toBe(0);
    expect(line.totalCylinderCost).toBe(0);
  });

  /* The arithmetic refusing to produce nonsense, whatever it is handed —
     the schema caps it, and this is the second line of defence. */
  it('cannot be made to take money off a quotation', () => {
    const line = computeItemGeometry({ ...GEOMETRY, sharedCylinders: 99 } as never, RATE);

    expect(line.cylindersCharged).toBe(0);
    expect(line.totalCylinderCost).toBe(0);
    expect(line.totalCylinderCost).toBeGreaterThanOrEqual(0);
  });

  it('leaves a line that shares nothing exactly as it was', () => {
    const before = computeItemGeometry({ ...GEOMETRY } as never, RATE);
    const after = computeItemGeometry({ ...GEOMETRY, sharedCylinders: 0 } as never, RATE);
    expect(after).toEqual(before);
  });
});
