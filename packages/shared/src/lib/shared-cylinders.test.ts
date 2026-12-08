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

/**
 * **Where a shared set comes from.**
 *
 * The count says the works is not cutting them, and that is all the costing
 * needs. It is not what the floor needs: a set that is not being cut still
 * has to be found and mounted, and "we already have those four" is a
 * different errand depending on whether they are on another job going out
 * this week, on a shelf here from last year, or in a box the customer is
 * bringing on the day.
 */
describe('who has the shared cylinders', () => {
  it('answers with the other line on the page unless told otherwise', () => {
    const item = quotationItemSchema.parse({ ...LINE, sharedCylinders: 4 });
    expect(item.sharedCylindersFrom).toBe('THIS_QUOTATION');
  });

  it('keeps the answer the office gave', () => {
    for (const source of ['THIS_QUOTATION', 'EXISTING_JOB', 'CUSTOMER'] as const) {
      const item = quotationItemSchema.parse({
        ...LINE,
        sharedCylinders: 4,
        sharedCylindersFrom: source,
      });
      expect(item.sharedCylindersFrom).toBe(source);
    }
  });

  /*
   * A source left behind by a count taken back to nought is a note about a
   * decision that no longer exists — and it would be printed, filed, and
   * acted on by somebody reading the line a month later.
   */
  it('forgets all of it when nothing is shared after all', () => {
    const item = quotationItemSchema.parse({
      ...LINE,
      sharedCylinders: 0,
      sharedCylindersFrom: 'EXISTING_JOB',
      sharedFromJobId: 'job-1',
      sharedFromNote: 'Lokratna Besan 500gm',
    });

    expect(item.sharedCylinders).toBe(0);
    expect(item.sharedCylindersFrom).toBeNull();
    expect(item.sharedFromJobId).toBeNull();
    expect(item.sharedFromNote).toBe('');
  });

  /*
   * The link means "this design's set". Against any other source it is a
   * pointer to a design that has nothing to do with the line, left behind by
   * an earlier answer.
   */
  it('keeps the design link only where it stands for something', () => {
    const held = quotationItemSchema.parse({
      ...LINE,
      sharedCylinders: 4,
      sharedCylindersFrom: 'EXISTING_JOB',
      sharedFromJobId: 'job-1',
    });
    expect(held.sharedFromJobId).toBe('job-1');

    const brought = quotationItemSchema.parse({
      ...LINE,
      sharedCylinders: 4,
      sharedCylindersFrom: 'CUSTOMER',
      sharedFromJobId: 'job-1',
    });
    expect(brought.sharedFromJobId).toBeNull();
  });

  /* The words survive where the link cannot: a design the works prints and
     has never put on record is still the true answer. */
  it('keeps a typed name with no design behind it', () => {
    const item = quotationItemSchema.parse({
      ...LINE,
      sharedCylinders: 4,
      sharedCylindersFrom: 'EXISTING_JOB',
      sharedFromNote: 'The old Bhadang block',
    });
    expect(item.sharedFromNote).toBe('The old Bhadang block');
    expect(item.sharedFromJobId).toBeNull();
  });
});

/**
 * The tick is the quick path to the commonest case, and it has to write the
 * same answer the long way round writes — or the works has two ways to say
 * one thing and nothing stopping them disagreeing.
 */
describe('the whole set, by the tick', () => {
  it('shares every cylinder, from the customer', () => {
    const item = quotationItemSchema.parse({ ...LINE, customerCylinders: true });

    expect(item.sharedCylinders).toBe(item.cylinderCount);
    expect(item.sharedCylindersFrom).toBe('CUSTOMER');
    expect(item.chargeCylinders).toBe(false);
  });

  it('overrules a count and a source that say something else', () => {
    const item = quotationItemSchema.parse({
      ...LINE,
      customerCylinders: true,
      sharedCylinders: 2,
      sharedCylindersFrom: 'EXISTING_JOB',
      sharedFromJobId: 'job-1',
    });

    expect(item.sharedCylinders).toBe(6);
    expect(item.sharedCylindersFrom).toBe('CUSTOMER');
    expect(item.sharedFromJobId).toBeNull();
  });

  /* Nothing charged either way, so the money cannot disagree with the words. */
  it('bills nothing, the same as it always did', () => {
    const item = quotationItemSchema.parse({ ...LINE, customerCylinders: true });
    const line = computeItemGeometry(
      {
        ...GEOMETRY,
        chargeCylinders: item.chargeCylinders,
        sharedCylinders: item.sharedCylinders,
      } as never,
      RATE,
    );
    expect(line.totalCylinderCost).toBe(0);
  });
});
