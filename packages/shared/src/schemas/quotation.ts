import { z } from 'zod';
import { partialWithoutDefaults } from './partial-update.js';
import {
  ENQUIRY_CHANNELS,
  INK_KINDS,
  JOB_KINDS,
  POUCH_TYPES,
  PRICING_BASES,
  pricingBasisFor,
} from '../constants/job.js';
import { paginationQuerySchema } from './common.js';
import { isMobile, normaliseMobile } from '../lib/phone.js';

/**
 * Where a line's shared cylinders come from.
 *
 * Not a costing question — nothing is charged for any of the three. It is a
 * works question: a set that is not being cut still has to be found, and
 * where it is found differs completely between these.
 */
export const sharedCylinderSourceSchema = z.enum([
  /** Another line on this same quotation. */
  'THIS_QUOTATION',
  /** A design the works already holds from an earlier order. */
  'EXISTING_JOB',
  /** The customer's own, brought in and taken away again. */
  'CUSTOMER',
]);
export type SharedCylinderSource = z.infer<typeof sharedCylinderSourceSchema>;

export const SHARED_CYLINDER_SOURCE_LABELS: Record<SharedCylinderSource, string> = {
  THIS_QUOTATION: 'Another job on this quotation',
  EXISTING_JOB: 'A design we already hold',
  CUSTOMER: "The customer's own",
};

export const quotationStatusSchema = z.enum(['DRAFT', 'SENT', 'ACCEPTED', 'WON', 'LOST']);
export type QuotationStatus = z.infer<typeof quotationStatusSchema>;

export const QUOTATION_STATUS_LABELS: Record<QuotationStatus, string> = {
  DRAFT: 'Draft',
  SENT: 'Sent',
  /*
   * The customer has said yes and the works has not yet acted on it.
   *
   * Not a synonym for Won. Winning creates the customer, their designs, the
   * order and the cylinders that go with it; that cannot be set off by a
   * stranger pressing a button on a link. This is the answer arriving, and the
   * office still has to turn it into work.
   */
  ACCEPTED: 'Accepted',
  WON: 'Won',
  LOST: 'Lost',
};

const positiveNumber = (label: string) =>
  z.coerce.number({ message: `${label} is required` }).positive(`${label} must be more than 0`);

/**
 * An override box the office left empty.
 *
 * `z.coerce.number()` turns '' into 0, which on a margin box would quote every
 * job at cost and look like a deliberate choice. Empty has to mean "follow the
 * works' figure", so it becomes undefined and never reaches the row.
 */
const blankIsUnset = (min: number, max: number) =>
  z
    .union([z.literal(''), z.null(), z.undefined()])
    .transform(() => undefined)
    .or(z.coerce.number().min(min).max(max))
    .optional();

const zeroOrMore = (label: string) =>
  z.coerce.number({ message: `${label} is required` }).min(0, `${label} cannot be negative`);

/** One ply of the laminate, as the office states it on the line. */
export const quotationLayerSchema = z.object({
  /** Null leaves the ply unchosen, which makes the line uncostable — not free. */
  materialId: z.string().min(1).nullable().default(null),
  micron: positiveNumber('Thickness'),
  /**
   * Rupees per kilogram this job's film was agreed at.
   *
   * A film's price is agreed job to job — the works' own quotations carry PET
   * at 185, 175 and 190, every one at 12µ and every one written on the same day
   * — so the line offers the film's rate and lets it be typed over. The gauge
   * has nothing to do with it: one rate covers a film at every thickness.
   *
   * **It does not reach the rates master.** A figure keyed in the middle of
   * quoting is a decision about one document, and letting it edit the price list
   * would mean every quotation is a chance to change what every other quotation
   * costs. Adding `PET 20µm` properly is a job for the Rates screen.
   *
   * Null means "use the film's own rate", which is the ordinary case.
   */
  rateOverride: z
    .union([z.literal(''), z.null(), z.undefined()])
    .transform(() => null)
    .or(z.coerce.number().positive('Rate must be more than 0'))
    .nullable()
    .default(null),
});

/** One quantity a line is priced at. */
/**
 * One cylinder being re-engraved, and what it costs.
 *
 * The cost is typed every time: the master records what a cylinder cost to
 * ENGRAVE, which is not what it costs to put right. The code and colour are
 * snapshotted beside the link so the quotation still reads after the cylinder
 * has been re-engraved, renumbered or scrapped.
 */
export const cylinderRepairSchema = z.object({
  cylinderId: z.string().min(1).nullable().default(null),
  code: z.string().trim().min(1, 'Which cylinder?').max(60),
  colour: z.string().trim().max(60).default('NA'),
  cost: z.coerce
    .number({ message: 'Enter what the repair costs' })
    .min(0, 'Cannot be negative')
    .max(1_000_000, 'That looks wrong — check it'),
  /**
   * What is wrong with it.
   *
   * Optional while the quotation is only an offer — the office may be pricing
   * a repair the works has not looked at closely yet. It stops being optional
   * the moment the quotation is won, because that is when the cylinder is
   * actually sent and the register will not take an event without one.
   */
  reason: z.string().trim().max(300, 'That is too long').default(''),
});

export const quotationQuantitySchema = z.object({
  quantityKg: zeroOrMore('Quantity').default(0),
  ratePerKg: zeroOrMore('Rate').default(0),
  quantityPouches: zeroOrMore('Quantity').default(0),
  ratePerPouch: zeroOrMore('Rate').default(0),
});

/**
 * One ink on a line, snapshotted.
 *
 * The figures travel with the quotation rather than being looked up when it is
 * read, for the same reason a ply's rate does: reopening a document in a year
 * has to show what was quoted, not what it would cost now.
 */
export const quotationColourSchema = z.object({
  name: z.string().trim().min(1).max(60),
  kind: z.enum(INK_KINDS),
  /** Null on a special, which by definition names no ink. */
  materialId: z.string().min(1).nullable().default(null),
  laydownGsm: zeroOrMore('Laydown'),
  solidsPercent: zeroOrMore('Solids'),
  ratePerKg: zeroOrMore('Rate'),
});

export const quotationItemSchema = z
  .object({
    /** Present when editing a line that already exists. */
    id: z.string().min(1).optional(),
    /** Set when the line was prefilled from an existing job. */
    jobId: z.string().min(1).nullable().optional(),

    jobName: z.string().trim().min(1, 'Job name is required').max(200),

    /** Roll or pouch, and for a pouch which style. */
    jobKind: z.enum(JOB_KINDS).default('POUCH'),
    pouchType: z.enum(POUCH_TYPES).nullable().default(null),
    pouchTypeNote: z.string().trim().max(120).default(''),

    /**
     * Whether this line is ordered by weight or by the piece.
     *
     * Chosen on the line. The style suggests it — the trade quotes a standup
     * pouch per piece and a centre-seal one by weight — but the suggestion was
     * the only answer available before, and a customer who orders standup
     * pouches by the kilogram had no way to be quoted the way they buy.
     *
     * Null means "whatever the style conventionally is", which is how a
     * request that predates the choice, or one that simply does not care, gets
     * the old behaviour exactly.
     */
    pricingBasis: z.enum(PRICING_BASES).nullable().default(null),

    /** The finished pouch, before any gusset. */
    widthMm: positiveNumber('Width'),
    heightMm: positiveNumber('Height'),

    /**
     * A gazette pouch gussets at the sides and the base so it stands.
     *
     * Off by default, because most jobs are flat bags. The three depths are
     * film the flat sheet has to carry, so they enlarge both the weight and the
     * cylinder — see `computeItemGeometry`.
     */
    isGazette: z.boolean().default(false),
    /**
     * Finishing, not style.
     *
     * A punched handle or a tear notch can be asked for on any pouch, which is
     * why they are ticks and not entries in the style list. The punch is
     * charged at the works' own rate; the notch is recorded and not charged,
     * because the works has no rate for one.
     */
    hasDPunch: z.boolean().default(false),
    hasVNotch: z.boolean().default(false),
    gazetteBottom: zeroOrMore('Bottom gazette').default(0),
    gazetteLeft: zeroOrMore('Left gazette').default(0),
    gazetteRight: zeroOrMore('Right gazette').default(0),

    /**
     * The structure, outermost ply first. Two or three in practice; the upper
     * bound is four so a foil laminate does not need a release to quote.
     */
    layers: z
      .array(quotationLayerSchema)
      .min(2, 'A laminate needs at least two plies')
      .max(4, 'More than four plies is not something this works produces'),

    /**
     * Which inks the line prints, in the order they are shown.
     *
     * Empty on every line written before colours were chosen at all, and those
     * are priced the way they always were — at the works' blended ink rate over
     * a flat ink GSM. A line that names its colours is priced on them.
     *
     * Eight is the press. A ninth colour is not a job this works can run, so
     * accepting one would only let a quotation describe something undeliverable.
     */
    colours: z.array(quotationColourSchema).max(8, 'The press carries eight stations').default([]),

    /** One to three quantities, smallest first. */
    quantities: z
      .array(quotationQuantitySchema)
      .min(1, 'Enter at least one quantity')
      .max(3, 'Three quantities is the most a quotation can show'),

    repeatWidth: positiveNumber('Repeat width'),
    repeatHeight: positiveNumber('Repeat height'),
    cylinderCount: z.coerce.number().int().min(0, 'Cannot be negative'),
    /**
     * Of those cylinders, how many are already being cut for another job on
     * this same quotation.
     *
     * **This is where colours and cylinders stop being one number.** Two packs
     * in a range print six colours each, and four of the six cylinders carry
     * artwork common to both — the brand block, the barcode panel, the FSSAI
     * mark. The works engraves those four once and mounts them on both jobs.
     * The second line still prints six colours, still takes six stations and
     * still carries six colours of ink; only the engraving is already bought.
     *
     * Before this existed the office had to type a smaller cylinder count to
     * get the right money, and the colour strip follows that box — so two of
     * the six colours were deleted off the line, taking their ink and their
     * stations with them. The quotation came out cheaper than it should and
     * the job sheet came out wrong.
     *
     * The count alone is enough for the costing. It is NOT enough for the
     * works: a set that is not being cut still has to be found and mounted,
     * and "we already have those four" is a different errand depending on
     * whether they are on a shelf here, on another job going out this week, or
     * in a box the customer is bringing. See `sharedCylindersFrom`.
     */
    sharedCylinders: z.coerce.number().int().min(0, 'Cannot be negative').default(0),

    /**
     * Where the shared cylinders come from.
     *
     * The count says the works is not cutting them. This says who has them,
     * which is the question the floor asks next and the one the office was
     * answering on the telephone from memory.
     *
     * - `THIS_QUOTATION` — another line on this same document. The commonest
     *   case: two packs in a range sharing a brand block.
     * - `EXISTING_JOB` — a design the works already holds from an earlier
     *   order. `sharedFromJobId` names it where it is on record.
     * - `CUSTOMER` — the customer's own, brought in and taken away again.
     *
     * Null until somebody shares something, and forced back to null when the
     * count returns to nought — a source without a count is a note about
     * nothing, and it would outlive the decision it was made for.
     */
    sharedCylindersFrom: sharedCylinderSourceSchema.nullable().default(null),

    /**
     * The design the shared cylinders belong to, where it is on record.
     *
     * Only meaningful with `EXISTING_JOB`. A real link rather than a name,
     * so the cylinder register can one day answer "which jobs mount this
     * set?" — which is the question that decides whether a set can be
     * retired.
     */
    sharedFromJobId: z.string().trim().nullable().default(null),

    /**
     * The same thing in words, for everything a link cannot carry.
     *
     * Which line of this quotation it is, or a design the works prints but has
     * never recorded. The office's own description beats a link to nothing.
     */
    sharedFromNote: z.string().trim().max(200).default(''),

    transportCost: zeroOrMore('Transport cost').default(0),

    /**
     * False when this design's cylinders are already in the works. Per design,
     * not per customer — a customer of ten years ordering a new pouch still
     * needs a new set engraved.
     */
    chargeCylinders: z.boolean().default(true),

    /**
     * The customer arrives with their own set, so there is nothing to cut.
     *
     * **Not the same thing as a repeat**, though both charge nothing. A repeat
     * is a design the works engraved itself and still holds on a shelf. This is
     * a set the works has never owned: cut elsewhere, brought in by the
     * customer, and taken away again with them. The line carries the film and
     * the printing alone.
     *
     * Asked as its own question because the office was otherwise forced to
     * mark a brand-new design as a repeat to stop it being charged — after
     * which the quotation claimed the works holds a set it has never seen, and
     * the cylinder register was the thing that had to be wrong.
     */
    customerCylinders: z.boolean().default(false),

    /**
     * A repeat order that needs one of the existing set put right.
     *
     * Separate from `chargeCylinders`, and the two are not opposites: a line
     * may charge for a new set, or quote a repair, or neither. The repair is
     * charged in the cylinder bucket, so it is advance-billed the way an
     * engraving already is.
     */
    repairCylinders: z.boolean().default(false),
    repairs: z.array(cylinderRepairSchema).max(12, 'A set is at most twelve cylinders').default([]),

    /*
     * Who cuts the set, and what it prints.
     *
     * Free text rather than lists. The works deals with a handful of engravers
     * and names them differently on different days, and a design is called
     * whatever the customer calls it — a dropdown would force one of those two
     * to be wrong, and neither is a thing the works keeps a register of.
     */
    cylinderManufacturer: z.string().trim().max(120, 'That name is too long').default(''),
    cylinderDesign: z.string().trim().max(120, 'That name is too long').default(''),
  })
  /*
   * A roll has no pouch style. Rather than reject the combination — which would
   * make switching Pouch to Roll an error the user has to clear — the style is
   * dropped, so the stored line always matches what the form is showing.
   */
  .transform((item) => {
    /*
     * A roll is film on a reel: no pouch style, and no gusset either, because
     * nothing has been converted. Dropping them rather than rejecting the
     * combination means switching Pouch to Roll is not an error the office has
     * to go and clear.
     */
    const rolled =
      item.jobKind === 'ROLL'
        ? {
            ...item,
            pouchType: null,
            pouchTypeNote: '',
            isGazette: false,
            hasDPunch: false,
            hasVNotch: false,
            gazetteBottom: 0,
            gazetteLeft: 0,
            gazetteRight: 0,
          }
        : item;

    /*
     * The depths only mean anything when the box is ticked. Zeroing them when
     * it is not keeps a stored line honest: a quotation cannot carry a 40mm
     * bottom gusset that was never charged for, waiting to confuse whoever
     * reads it next.
     */
    const line = rolled.isGazette
      ? rolled
      : { ...rolled, gazetteBottom: 0, gazetteLeft: 0, gazetteRight: 0 };

    /* Untick the box and the rows go with it, rather than lying in wait to be
       charged the next time somebody ticks it. */
    const repaired = line.repairCylinders ? line : { ...line, repairs: [] };

    /*
     * A set the works never made is a set it cannot charge for making.
     *
     * Settled here rather than left to the two fields to agree on. The screen
     * writes both, but a request need only say whose cylinders they are —
     * and a line that said "the customer brought them" and "charge for cutting
     * them" in the same breath would quote an engraving nobody is doing.
     */
    /*
     * The tick is the quick path to the commonest case, and it writes the same
     * answer the long way round would.
     *
     * "The customer is bringing the cylinders" means every one of them is
     * shared, and shared from the customer. Leaving the tick to live in its own
     * field would give the works two ways to say one thing — and nothing to
     * stop a line saying the customer brought the set while its shared count
     * says nought came from anywhere.
     *
     * Written as one object rather than two branches on purpose: a ternary
     * here infers a union of two literal shapes, and the input type then
     * refuses an ordinary `SharedCylinderSource | null` from anywhere else.
     */
    const wholeSetBrought = repaired.customerCylinders;
    const owned = {
      ...repaired,
      chargeCylinders: wholeSetBrought ? false : repaired.chargeCylinders,
      sharedCylinders: wholeSetBrought ? repaired.cylinderCount : repaired.sharedCylinders,
      sharedCylindersFrom: (wholeSetBrought
        ? 'CUSTOMER'
        : repaired.sharedCylindersFrom) as SharedCylinderSource | null,
      sharedFromJobId: wholeSetBrought ? null : repaired.sharedFromJobId,
    };

    /*
     * More shared than there are cylinders is not an opinion to preserve. It
     * would bill a negative number of cylinders — money OFF the quotation —
     * so it is capped here, where every path into a line goes through.
     */
    const capped = Math.min(owned.sharedCylinders, owned.cylinderCount);

    /*
     * Nothing shared means nothing to say about where it came from.
     *
     * A source left behind by a count the office took back to nought is a
     * note about a decision that no longer exists — and it would be printed,
     * filed and acted on by somebody reading the line a month later.
     */
    const sharesSomething = capped > 0;
    const shared = {
      ...owned,
      sharedCylinders: sharesSomething ? capped : 0,
      /* A count with no source still has to answer the question, and the
         commonest answer by far is the other line on the page. */
      sharedCylindersFrom: (sharesSomething
        ? (owned.sharedCylindersFrom ?? 'THIS_QUOTATION')
        : null) as SharedCylinderSource | null,
      /* The link only means anything against a design we hold. */
      sharedFromJobId:
        sharesSomething && owned.sharedCylindersFrom === 'EXISTING_JOB'
          ? owned.sharedFromJobId
          : null,
      sharedFromNote: sharesSomething ? owned.sharedFromNote : '',
    };

    /*
     * A roll is film on a reel: there are no pouches to count, so the choice is
     * not offered and cannot be smuggled in through the API either. Everything
     * else takes what the office chose, falling back to the trade convention.
     */
    return {
      ...shared,
      pricingBasis:
        line.jobKind === 'ROLL'
          ? ('PER_KG' as const)
          : (line.pricingBasis ?? pricingBasisFor(line.jobKind, line.pouchType)),
    };
  })
  .refine((item) => item.jobKind !== 'POUCH' || item.pouchType !== null, {
    message: 'Choose the pouch type',
    path: ['pouchType'],
  })
  .refine((item) => item.pouchType !== 'OTHER' || item.pouchTypeNote.length > 0, {
    message: 'Describe the pouch type',
    path: ['pouchTypeNote'],
  })
  /*
   * A gazette with no depth anywhere is not a gazette. Caught here rather than
   * left to price as an ordinary pouch, because the tick says the office meant
   * to enter something and then did not.
   */
  .refine(
    (item) => !item.isGazette || item.gazetteBottom + item.gazetteLeft + item.gazetteRight > 0,
    {
      message: 'Enter at least one gazette depth, or untick Gazette pouch',
      path: ['gazetteBottom'],
    },
  )
  /*
   * Whichever pair a line is priced on has to be filled in, at every quantity.
   * Checked here rather than on the fields themselves because a per-pouch line
   * legitimately leaves the kilogram pair at zero and a per-kg line the pouch
   * pair — requiring both would make every line fail. superRefine rather than
   * refine so the message lands on the quantity that is actually short, not on
   * the first one.
   */
  .superRefine((item, ctx) => {
    const perPouch = item.pricingBasis === 'PER_POUCH';

    item.quantities.forEach((quantity, index) => {
      const checks: [boolean, string, string][] = perPouch
        ? [
            [quantity.quantityPouches > 0, 'quantityPouches', 'Enter how many pouches'],
            [quantity.ratePerPouch > 0, 'ratePerPouch', 'Enter the rate per pouch'],
          ]
        : [
            [quantity.quantityKg > 0, 'quantityKg', 'Enter the quantity in kg'],
            [quantity.ratePerKg > 0, 'ratePerKg', 'Enter the rate per kg'],
          ];

      for (const [ok, field, message] of checks) {
        if (!ok) {
          ctx.addIssue({ code: 'custom', message, path: ['quantities', index, field] });
        }
      }
    });
  });

export const DEFAULT_TERMS = [
  'Cylinder charges are one-time and reusable for repeat orders (same design).',
  'Each job/design requires a separate cylinder.',
  'Quotation valid for 15 days.',
  '18% GST applicable on total value.',
  'Delivery within 25 working days after PO confirmation.',
  'Payment Terms: 100% advance for cylinders, 70% advance for material.',
];

const createQuotationBaseSchema = z.object({
  /** ISO date (yyyy-mm-dd) shown on the document. */
  date: z.string().min(1, 'Date is required'),

  customerId: z.string().min(1).nullable().optional(),
  /**
   * Set when the form was filled in as a new company rather than picked from
   * the list. The customer master gains the company as the quotation saves, so
   * the next enquiry finds it under "Existing company" instead of being retyped.
   */
  saveAsCustomer: z.boolean().default(false),
  /**
   * Who sent this enquiry the works' way.
   *
   * Business arrives through people, and the works wants that on the record.
   * Free text and nothing more: not printed on the quotation, not emailed, not
   * searched, not totalled. What it is eventually FOR is the works' decision to
   * make once they have a year of it, and guessing at that now — a referrer
   * master, commission rates — would be building a shape nobody has asked for
   * around data nobody has yet.
   */
  referredBy: z.string().trim().max(200).default(''),

  /**
   * Who asked, and how they got in touch.
   *
   * Beside `referredBy` rather than instead of it: the person who enquired and
   * the person who sent them are often not the same, and the office wants both.
   *
   * The channel is nullable and has no default. Every quotation written before
   * the question was asked has no answer, and defaulting one — to Phone, say —
   * would put a figure in next year's "where does the work come from" that
   * nobody ever typed.
   */
  enquiryFrom: z.string().trim().max(200).default(''),
  /** What the whole document is for. Blank leaves the line off the PDF. */
  title: z.string().trim().max(160, 'That title is too long').default(''),
  generatedThrough: z.enum(ENQUIRY_CHANNELS).nullable().default(null),
  /* "Required" is untrue once a single character has been typed, which is what
   * this rule actually rejects — so the message says what to do instead. */
  customerName: z.string().trim().min(2, 'Enter the company name').max(200),
  addressLine1: z.string().trim().max(200).default(''),
  addressLine2: z.string().trim().max(200).default(''),
  addressLine3: z.string().trim().max(200).default(''),
  mobile: z
    .string()
    .trim()
    .min(1, 'Enter Valid Mobile Number')
    .regex(/^\d{10}$/, 'Enter Valid Mobile Number'),
  /** GSTIN. Upper-cased, because it is printed and read back over the phone. */
  gstNumber: z.string().trim().toUpperCase().max(20).default(''),
  email: z
    .string()
    .trim()
    .min(1, 'Enter Valid Email')
    .regex(/.*?@?[^@]*\.+.*/, 'Enter Valid Email'),

  /**
   * Which quantity the printed quotation is for, counting from 1.
   *
   * The office may price a job at two or three quantities to see what volume
   * does to the margin, but the customer is quoted **one**. This says which,
   * and the document, its totals and the advance are all built from that one
   * alone; the others stay on the wizard as working.
   *
   * Clamped rather than validated against the number of quantities, because the
   * two arrive together and a quotation trimmed from three quantities to one
   * would otherwise be rejected for pointing at a column that had just gone.
   * See `resolveSelectedQuantity`.
   */
  selectedQuantity: z.coerce.number().int().min(1).max(3).default(1),

  /**
   * Costing figures this quotation overrides. Omitted means "use the works' own".
   *
   * The client's own sheets set all three by hand, job to job: margins of 5%,
   * 9% and 10% across seven quotations, transport at Rs 5 and Rs 10, and pouch
   * making at 0, 11.04 and 15 — nothing on a job sold as a reel. Holding one
   * figure for the works made their own history unreproducible.
   */
  marginPercent: blankIsUnset(0, 100),
  transportPerKg: blankIsUnset(0, 10000),
  pouchMakingPerKg: blankIsUnset(0, 10000),
  wastagePercent: blankIsUnset(0, 100),

  /** Rates may be overridden per quotation; omitted means "use the settings". */
  cylinderRate: z.coerce.number().positive().optional(),
  gstPercent: z.coerce.number().min(0).max(100).optional(),
  materialAdvancePercent: z.coerce.number().min(0).max(100).optional(),
  cylinderAdvancePercent: z.coerce.number().min(0).max(100).optional(),

  status: quotationStatusSchema.default('DRAFT'),
  terms: z.array(z.string().trim().max(400)).max(20).default(DEFAULT_TERMS),
  notes: z.string().trim().max(2000).default(''),

  items: z.array(quotationItemSchema).min(1, 'Add at least one job').max(20),
});

export const createQuotationSchema = createQuotationBaseSchema
  /*
   * Every line has to be priced at the same number of quantities, because the
   * quantities are columns on one document. A line with three and a line with
   * two would leave a hole in the third column that no total could describe.
   */
  .refine((q) => new Set(q.items.map((item) => item.quantities.length)).size <= 1, {
    message: 'Every job must be priced at the same quantities',
    path: ['items'],
  });

/*
 * `.partial()` cannot be called on a schema carrying a refinement, and the
 * refinement above is one. The update shape is therefore the object without it:
 * a partial update may legitimately omit `items` entirely, and when it does
 * carry them the item schema still validates each one.
 */
export const updateQuotationSchema = partialWithoutDefaults(createQuotationBaseSchema);

/**
 * The columns the list can be ordered by.
 *
 * A closed set rather than a free string: the value reaches Prisma's `orderBy`,
 * and anything the office can type there is a column name it could guess at.
 * Only these four are offered because only these four are on the table as
 * sortable columns — sorting by a figure nobody can see is not a feature.
 */
export const QUOTATION_SORT_FIELDS = ['number', 'customerName', 'date', 'status'] as const;
export const quotationSortFieldSchema = z.enum(QUOTATION_SORT_FIELDS);
export type QuotationSortField = (typeof QUOTATION_SORT_FIELDS)[number];

export const sortDirectionSchema = z.enum(['asc', 'desc']);
export type SortDirection = z.infer<typeof sortDirectionSchema>;

export const listQuotationsQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().max(200).optional(),
  status: quotationStatusSchema.optional(),
  /**
   * Absent means the work queue — see `listQuotations`. That default is not
   * expressed here because it is two columns, not one, and a caller asking for
   * no particular order should get the useful order rather than a column.
   */
  sort: quotationSortFieldSchema.optional(),
  dir: sortDirectionSchema.optional(),
});

export type QuotationItemInput = z.infer<typeof quotationItemSchema>;
export type QuotationItemFormValues = z.input<typeof quotationItemSchema>;
export type CreateQuotationInput = z.infer<typeof createQuotationSchema>;
export type CreateQuotationFormValues = z.input<typeof createQuotationSchema>;
export type UpdateQuotationInput = z.infer<typeof updateQuotationSchema>;
export type ListQuotationsQuery = z.infer<typeof listQuotationsQuerySchema>;

/** Editable system settings. */
export const settingsSchema = z.object({
  /**
   * Where the quotation series begins. The client's existing paper series is
   * already past 118, so numbering has to continue it rather than restart.
   */
  quotationStartNumber: z.coerce.number().int().min(1),
  cylinderRate: z.coerce.number().positive(),
  gstPercent: z.coerce.number().min(0).max(100),
  materialAdvancePercent: z.coerce.number().min(0).max(100),
  cylinderAdvancePercent: z.coerce.number().min(0).max(100),

  /**
   * Costing inputs. Ink and adhesive are laid down by weight rather than
   * thickness, so their GSM is a setting instead of something derived from a
   * micron figure. The three material names say which rate to cost each
   * component against; the film itself is chosen per quotation line.
   */
  inkGsm: z.coerce.number().min(0).max(50),
  /**
   * And what a pouch-workbook laminate is weighed with.
   *
   * The works has two documents and they disagree: the Estimation sheet holds
   * 1.8, the pouch workbook 1.2. It decides what a pouch WEIGHS, so it moves
   * the count per kilogram and the price each, not only the ink cost.
   */
  pouchInkGsm: z.coerce.number().min(0).max(50),
  /**
   * And the adhesive a pouch-workbook laminate carries.
   *
   * The same split again, and the same reason. The Estimation sheet works the
   * coat out from the structure — heavier under a thick ply, one coat per
   * lamination, so a three-ply reaches 6. The pouch workbook does not: every
   * one of its blocks writes a flat 2 on its ADHESIVE row whether the laminate
   * is two plies or three, and the client has confirmed that is what the works
   * lays. It decides what a pouch WEIGHS as well as what the glue costs.
   */
  pouchAdhesiveGsm: z.coerce.number().min(0).max(50),
  /**
   * Adhesive is worked out from the structure, not stated — the sheet takes a
   * heavier coat under a thick ply and one coat per lamination. These three
   * are its numbers; `adhesiveGsm` is no longer used for costing.
   */
  adhesiveGsm: z.coerce.number().min(0).max(50),
  adhesiveCoatThinGsm: z.coerce.number().min(0).max(50),
  adhesiveCoatThickGsm: z.coerce.number().min(0).max(50),
  adhesiveThickPlyMicron: z.coerce.number().min(0).max(1000),
  defaultPetMaterial: z.string().trim().max(80),
  /** The metallised ply of a 3-layer structure, costed on its own rate. */
  defaultMetpetMaterial: z.string().trim().max(80),
  defaultInkMaterial: z.string().trim().max(80),
  defaultAdhesiveMaterial: z.string().trim().max(80),

  /**
   * What the FLAT method prices ink and adhesive at.
   *
   * Deliberately not the purchase rates above. The works' Estimation sheet
   * costs the whole ink laydown at Rs 800/kg and the adhesive at Rs 400/kg —
   * blended figures that already carry the solvent, the dilution and the
   * losses. Its Costing sheet buys the same ink at Rs 202-235 and the same
   * adhesive at Rs 165, and prices the solvent and hardener separately.
   *
   * Both are right, for their own method. Pointing the flat model at a
   * purchase rate mixed the two and understated ink by a quarter — so each
   * names its own material, and the two can be priced independently.
   */
  defaultFlatInkMaterial: z.string().trim().max(80),
  defaultFlatAdhesiveMaterial: z.string().trim().max(80),

  /**
   * Rate costing — the works' own overheads.
   *
   * These build a rate up from every expense rather than starting from one
   * somebody remembers. Machines and wages are rows of their own; what is left
   * is a handful of figures that belong to the works rather than to any job.
   */
  workingDaysPerMonth: z.coerce.number().min(1).max(31),
  hoursPerDay: z.coerce.number().min(1).max(24),
  transportPerKg: z.coerce.number().min(0).max(10_000),
  packingPerKg: z.coerce.number().min(0).max(10_000),
  /** Sundries the works does not itemise, charged once on the job. */
  otherPerJob: z.coerce.number().min(0).max(1_000_000),
  emiPerMonth: z.coerce.number().min(0).max(10_000_000),

  /*
   * What the quantity adds to, or takes off, a kilogram — see `volume-pricing`.
   * Either figure at 0 switches that band off, which is how a works that has
   * not set its minimum order still carries the bulk discount.
   */
  moqKg: z.coerce.number().min(0).max(1_000_000),
  belowMoqPerKg: z.coerce.number().min(0).max(10_000),
  bulkBreakKg: z.coerce.number().min(0).max(1_000_000),
  bulkDiscountPerKg: z.coerce.number().min(0).max(10_000),
  /** Machine hours a month the EMI is spread over. */
  emiHoursPerMonth: z.coerce.number().min(1).max(744),
  /**
   * Which minutes the EMI is recovered over. The works' sheet uses running
   * time alone; charging the setup as well is truer but does not tie out.
   */
  emiBasis: z.enum(['RUN_TIME', 'OCCUPIED']),

  /**
   * **How the works' own time is recovered.**
   *
   * `PER_MINUTE` bills each operator for the minutes of the machine they stand
   * at. Everything in it scales with the kilograms, so a job's only fixed cost
   * is `otherPerJob` — and between 1,000 kg and 2,000 kg the rate falls by
   * twenty paise where the works says it should fall by about ten rupees.
   *
   * `PER_DAY` bills the whole crew and the bank for the days the job occupies
   * the works: `makeReadyDays + kg / kgPerDay`. The make-ready is the same
   * whatever the order, and spreading it is the entire effect.
   *
   * Default `PER_MINUTE`, and settings read as at the quotation's own date —
   * so switching this today leaves every quotation already written alone.
   */
  rateModel: z.enum(['PER_MINUTE', 'PER_DAY']),
  /** One day of the works: the whole crew and the bank. Not electricity. */
  worksDayCost: z.coerce.number().min(0).max(10_000_000),
  /** Days before the job makes anything sellable. The same whatever the order. */
  makeReadyDays: z.coerce.number().min(0).max(30),
  /**
   * Machine minutes the works gets through in an elapsed day.
   *
   * Not minutes in a shift — printing, lamination and slitting run at once, so
   * a day absorbs several machines' worth. The works' own sheets fit about
   * 1,600, which is a 480-minute shift roughly three times over.
   */
  machineMinutesPerDay: z.coerce.number().min(1).max(100_000),
  /** Kilograms a day, for a line with no costed structure. A fallback only. */
  kgPerDay: z.coerce.number().min(1).max(1_000_000),
  /**
   * Making one pouch — forming, sealing and cutting. **Per pouch, not per
   * kilogram**: the same charge reads between Rs 11 and Rs 64 a kilogram across
   * the works' own nine costed pouches, depending on nothing but how big the
   * pouch is.
   */
  pouchMakingPerPouch: z.coerce.number().min(0).max(1_000),
  /**
   * Pouch making by the KILOGRAM, in the three bands the works gave in
   * October 2026 — see `pouchMakingPerKgFor` for which line falls in which.
   *
   * These supersede `pouchMakingPerPouch` for every pouch line. The per-pouch
   * figure stays on the master because every quotation written before the
   * change was priced from it, and reopening one of those has to show what it
   * was sold at rather than what it would cost today.
   */
  pouchMakingPlainPerKg: z.coerce.number().min(0).max(10_000),
  pouchMakingGussetPerKg: z.coerce.number().min(0).max(10_000),
  pouchMakingGussetHandlePerKg: z.coerce.number().min(0).max(10_000),
  /** The zipper, by the metre, charged across the pouch's mouth. */
  zipperRatePerMetre: z.coerce.number().min(0).max(10_000),
  /**
   * Whether making is charged by the works' per-kilogram bands or by the
   * style's own figure. See `POUCH_MAKING_MODELS`.
   */
  pouchMakingModel: z.enum(['BANDS', 'PER_STYLE']),
  /* The works' per-style making rates, November 2026. Each is the WHOLE
     making charge for its style; the four below are per metre of the pouch's
     mouth except the spout, which is flat per pouch. */
  zipperStyleRatePerMetre: z.coerce.number().min(0).max(10_000),
  standupZipperRatePerMetre: z.coerce.number().min(0).max(10_000),
  standupRatePerMetre: z.coerce.number().min(0).max(10_000),
  spoutPerPouch: z.coerce.number().min(0).max(1_000),
  /** What a D punch costs to make — a flat charge instead of the making rate. */
  dPunchPerPouch: z.coerce.number().min(0).max(1_000),
  /** And a wide one, the punch being made across the top. */
  dPunchLargePerPouch: z.coerce.number().min(0).max(1_000),
  /** The width at which a D punch becomes the larger job, millimetres. */
  dPunchLargeAboveMm: z.coerce.number().min(0).max(5_000),
  /*
   * --- the job card's own figures ----------------------------------------
   *
   * The card is a plan for the floor, not a price, so these decide how long a
   * job stands on a machine rather than what it costs. Read off the works'
   * Job Sheet, dated like everything else here because the works has said
   * these move — and a card already printed must go on saying what the
   * operator was actually told.
   */
  /** Minutes to change one cylinder over, and to change its rubber. */
  cylinderChangeoverMinutes: z.coerce.number().min(0).max(600),
  rubberChangeMinutes: z.coerce.number().min(0).max(600),
  /** Everything else the setter does before a run — the card's 40 minutes. */
  jobSetupMinutes: z.coerce.number().min(0).max(1_440),
  /** What a press pulls when nobody has said otherwise, metres a minute. */
  printingSpeedMPerMin: z.coerce.number().min(0).max(1_000),
  /**
   * What each ply is drawn over, as a percentage. The card's bare `110%`.
   *
   * Film spoiled setting up and running, same as wastage — a DIFFERENT figure
   * from the quotation's, because the works' two documents say different
   * things and both are theirs.
   */
  jobCardAllowancePercent: z.coerce.number().min(0).max(100),
  /** Days from the customer's order to the promised despatch. The card's +15. */
  dispatchLeadDays: z.coerce.number().min(0).max(365),

  /** What the sixth, seventh and eighth printing stations each add, per kg. */
  stationSurcharge6: z.coerce.number().min(0).max(10_000),
  stationSurcharge7: z.coerce.number().min(0).max(10_000),
  stationSurcharge8: z.coerce.number().min(0).max(10_000),
  /** Edge trim added to the web width, millimetres. */
  defaultTrimMm: z.coerce.number().min(0).max(500),
  /**
   * Millimetres of cylinder face beyond the printed web.
   *
   * The engraver's mounting margin: a cylinder is wider than the film it
   * carries, and the whole face is what the works pays for. It multiplies
   * straight into the cylinder charge — on a 700 mm job at seven stations it is
   * Rs 8,400 of an Rs 81,900 charge — and was a literal `+ 80` in the geometry,
   * with nothing on any screen to show it, let alone change it.
   *
   * The client's workbook does not reach cylinders at all, so unlike the rest
   * of these there is no sheet to reconcile it against. It is what their
   * engraver charges for, and it is theirs to set.
   */
  cylinderMountingMm: z.coerce.number().min(0).max(500),
  /** Film spoiled setting up and running, on everything but a pouch job. */
  defaultWastagePercent: z.coerce.number().min(0).max(100),
  /**
   * And on a pouch job, which the works runs at a different figure.
   *
   * Two numbers because the works has two documents: its Estimation sheet
   * carries 8%, and the pouch workbook that costs its standup, zipper and
   * D punch work carries 7%. One figure could hold only one of them, and the
   * seven 2022 quotations verified against the Estimation sheet are pouches —
   * so a single rule keyed on "is it a pouch" would have moved all seven.
   */
  pouchWastagePercent: z.coerce.number().min(0).max(100),
  defaultMarginPercent: z.coerce.number().min(0).max(100),

  /**
   * The margin table, as one line: `300:20, 500:17, 1000:15`.
   *
   * Everything up to and including the weight, at that margin. Boundaries are
   * inclusive, so 500 kg is quoted at 17% — see `margin-by-volume.ts`, which
   * holds the rule and the reasoning.
   *
   * A string rather than a set of numbered fields because the works may want
   * four slabs next year, or two. Anything this cannot read falls back to the
   * works' own table rather than being half-applied: a margin rule that is
   * three-quarters right prices quotations and looks deliberate.
   */
  marginSlabs: z.string().trim().min(1).max(200),
  /** Past the last slab, how much more weight buys another step down. */
  marginTaperStepKg: z.coerce.number().min(0).max(100_000),
  /** And how far the margin falls at each of those steps. */
  marginTaperStepPercent: z.coerce.number().min(0).max(100),
  /** The margin never goes below this, however large the order. */
  marginFloorPercent: z.coerce.number().min(0).max(100),

  /**
   * What the engraver can cut, and therefore what the works can print.
   *
   * Out of the code and into here because they are the works' numbers, not
   * this system's: a second engraver, or a new press, moves them. They bound
   * the **cylinder**, and the pouch size is checked against them too — a
   * design wider than the widest face less its mounting cannot be printed
   * however many lanes it is run at, and one taller than the biggest
   * circumference cannot fit a single repeat around.
   */
  cylinderFaceMinMm: z.coerce.number().min(0).max(5_000),
  cylinderFaceMaxMm: z.coerce.number().min(0).max(5_000),
  cylinderCircumferenceMinMm: z.coerce.number().min(0).max(5_000),
  cylinderCircumferenceMaxMm: z.coerce.number().min(0).max(5_000),
  /**
   * What the margin is taken on. Their sheet uses the material cost alone,
   * which recovers labour and power at cost and earns nothing on them.
   */
  marginBasis: z.enum(['TOTAL_COST', 'MATERIAL_ONLY']),
  /**
   * How ink and adhesive are costed. The works' workbook does each two ways
   * and they disagree by 2x on ink, so both are here and the works chooses.
   *
   * FLAT_GSM is the Estimation sheet — GSM times one blended rate — and is
   * what its headline figure is built from. PER_COLOUR and BATCH are the
   * Costing sheet: wet weights, solids and solvent, priced part by part.
   */
  inkCostModel: z.enum(['PER_COLOUR', 'FLAT_GSM']),
  adhesiveCostModel: z.enum(['BATCH', 'FLAT_GSM']),
  /** Ink to solvent at the press, and how the solvent splits. */
  inkSolventParts: z.coerce.number().min(0).max(1000),
  /**
   * Which rates price the solvents and the hardener.
   *
   * Names, like the film and adhesive defaults beside them — not hardcoded
   * strings in the costing. They were hardcoded, and the catalogue calls its
   * row "Solvent — Ethyl Acetate", so every lookup missed and the solvent cost
   * nothing on every quotation.
   */
  defaultEthylAcetateMaterial: z.string().trim().max(80),
  defaultTolueneMaterial: z.string().trim().max(80),
  defaultHardenerMaterial: z.string().trim().max(80),
  ethylAcetatePercent: z.coerce.number().min(0).max(100),
  defaultAdhesiveRatio: z.string().trim().max(20),
  /**
   * How the adhesive batch splits into adhesive, ethyl acetate and hardener.
   *
   * The works' sheet takes the SOLIDS from the ratio the office picks and the
   * SPLIT from a fixed row of the same table, so the two can differ. Set this
   * to match `defaultAdhesiveRatio` to split on whatever is chosen.
   */
  adhesiveSplitRatio: z.string().trim().max(20),

  /*
   * ---- Job sheets ---------------------------------------------------------
   *
   * What a NEW job sheet starts with. A sheet copies these onto itself the
   * moment it is opened and then keeps its own copy, because a sheet is a
   * record of what the works decided that week: electricity was Rs 4,000 a day
   * on the March tabs of the works' own workbook and Rs 6,000 on the September
   * ones. A record that repriced itself when a setting changed would not be one.
   */

  /** A day on the meter for the whole works, shared out by machine. */
  jobSheetElectricityPerDay: z.coerce.number().min(0).max(1_000_000),
  /**
   * Rupees a kilogram of material brought IN — not of finished goods going out.
   * The works' own sheets run it between 3.20 and 7.00 and type the figure per
   * job; this is the one a new sheet starts at.
   */
  jobSheetTransportPerKg: z.coerce.number().min(0).max(1000),
  /** What pouching costs a kilogram. Zero on a roll job, which is what makes it one. */
  jobSheetPouchingPerKg: z.coerce.number().min(0).max(1000),
  jobSheetEmiPerDay: z.coerce.number().min(0).max(1_000_000),
  /**
   * The margin, and what it is taken on.
   *
   * Ten per cent of the MATERIAL, which is the works' own rule and reads like
   * an oversight until you see what the alternative does: charging it on the
   * electricity and the wages as well takes a margin on the cost of being open,
   * and on the works' fourteen September jobs that is 12% to 19% more profit
   * than they believe they are making.
   */
  jobSheetProfitPercent: z.coerce.number().min(0).max(100),
  /** What the works allows itself to lose between the laminator and the pack. */
  jobSheetWastagePercent: z.coerce.number().min(0).max(100),
  /**
   * What a new sheet suggests as final output, as a percentage of good laminate.
   *
   * A suggestion only. The works' own sheets run 96% on some jobs and 97% on
   * others because the packed weight is weighed, not assumed — so the app
   * offers this and then keeps whatever the office actually put on the scale.
   */
  jobSheetOutputYieldPercent: z.coerce.number().min(0).max(100),
});

export type AppSettings = z.infer<typeof settingsSchema>;
export const updateSettingsSchema = settingsSchema.partial();

export const DEFAULT_SETTINGS: AppSettings = {
  quotationStartNumber: 119,
  cylinderRate: 2.5,
  gstPercent: 18,
  materialAdvancePercent: 70,
  cylinderAdvancePercent: 100,
  // Averages of what the imported jobs actually record.
  inkGsm: 1.8,
  pouchInkGsm: 1.2,
  /* The flat figure every block of the works' pouch workbook carries. */
  pouchAdhesiveGsm: 2,
  adhesiveGsm: 2.5,
  adhesiveCoatThinGsm: 2,
  adhesiveCoatThickGsm: 3,
  adhesiveThickPlyMicron: 40,
  defaultPetMaterial: 'PET 12µm',
  defaultMetpetMaterial: 'MET PET 12µm',
  defaultInkMaterial: 'Ink — Black',
  defaultAdhesiveMaterial: 'Adhesive — PU',
  defaultFlatInkMaterial: 'Ink — Blended (Estimation)',
  defaultFlatAdhesiveMaterial: 'Adhesive — Blended (Estimation)',

  /* Rate costing. Taken from the works' own sheets; edit on the Costing screen. */
  workingDaysPerMonth: 26,
  hoursPerDay: 8,
  transportPerKg: 10,
  packingPerKg: 5,
  otherPerJob: 250,
  /*
   * The bank, as the works stated it in October 2026. Under PER_DAY it is
   * recovered inside `worksDayCost` rather than here — see the Costing screen,
   * which checks the two against each other.
   */
  emiPerMonth: 600000,
  emiHoursPerMonth: 24,

  /*
   * The bulk discount is the works' own figure: a rupee a kilogram at four
   * tons. The minimum order is NOT — it starts at 0, which switches the
   * premium off, because quoting a premium against a weight nobody has agreed
   * would move every small quotation on a number this system invented.
   */
  moqKg: 0,
  belowMoqPerKg: 3,
  bulkBreakKg: 4000,
  bulkDiscountPerKg: 1,
  emiBasis: 'RUN_TIME',
  /*
   * PER_MINUTE is what the works held until they asked for the day model, and
   * a default is what an undated quotation falls back to. Switching it on the
   * Costing screen dates the change, so nothing already quoted moves.
   */
  rateModel: 'PER_MINUTE',
  /*
   * Fitted against the works' own fourteen September 2026 job sheets:
   * days = 0.751 + kg / 1,945, and a day of crew plus bank is about Rs 20,000.
   * All three are theirs to change on the Costing screen.
   */
  worksDayCost: 20000,
  makeReadyDays: 0.75,
  /*
   * Fitted against the works' own fourteen job sheets: their recorded days
   * against the machine minutes their metres and passes demand, at the speeds
   * on their Costing screen. R2 0.95, and it puts Amruta Family Tea at three
   * days where kilograms alone said two.
   */
  machineMinutesPerDay: 1606,
  kgPerDay: 1945,
  /*
   * Read off the works' pouch workbook and confirmed with them: a standup is
   * 0.25 to make, a D punch 0.60 flat, and the zipper 3.60 a metre. The
   * workbook shows 3.80 on one of its two zipper sheets; 3.60 is the rate.
   */
  pouchMakingPerPouch: 0.25,
  /*
   * **Zero on purpose, and the real figures live in the history.**
   *
   * The works gave these in October 2026 — plain 20, gusset 25, gusset with
   * handle 30 — and they are written as dated rows rather than as defaults
   * here. A quotation from 2022 asks what the works held THEN, finds a band
   * whose only change is dated after it, and falls back to this zero — which
   * sends it down the per-pouch path it was actually priced on.
   *
   * A default of 20 would have repriced every historical document at today's
   * figures the moment somebody opened one, which is the one thing the dated
   * costing exists to prevent.
   */
  pouchMakingPlainPerKg: 0,
  pouchMakingGussetPerKg: 0,
  pouchMakingGussetHandlePerKg: 0,
  dPunchPerPouch: 0.6,
  dPunchLargePerPouch: 0.8,
  /*
   * The works' own cut-off. The workbook shows the two rates — 0.60 on a 190 mm
   * pouch and 0.80 on a 485 mm one — without saying where the step is; 450 is
   * the answer they gave, and it sits between the two so both still reproduce.
   */
  dPunchLargeAboveMm: 450,
  zipperRatePerMetre: 3.6,
  /*
   * **Zero on purpose, and BANDS on purpose, for the usual reason.**
   *
   * The works gave these in November 2026 — a zipper pouch 3.5 paise a
   * centimetre of mouth, a standup zipper 4.5, a standup 30, a spout Rs 2.70
   * flat — and they are written as dated rows rather than as defaults here.
   * A quotation from October asks what the works held THEN, finds a model
   * whose only change is dated after it, and falls back to `BANDS` — which
   * reprices it exactly as it was sold.
   *
   * A default of PER_STYLE would have repriced every pouch document in the
   * system the moment somebody opened one, which is the one thing the dated
   * costing exists to prevent.
   */
  pouchMakingModel: 'BANDS',
  zipperStyleRatePerMetre: 0,
  standupZipperRatePerMetre: 0,
  standupRatePerMetre: 0,
  spoutPerPouch: 0,
  /* The job card's own, off the works' Job Sheet. */
  cylinderChangeoverMinutes: 15,
  rubberChangeMinutes: 10,
  jobSetupMinutes: 40,
  printingSpeedMPerMin: 80,
  jobCardAllowancePercent: 10,
  dispatchLeadDays: 15,
  stationSurcharge6: 5.5,
  stationSurcharge7: 7.5,
  stationSurcharge8: 9,
  defaultTrimMm: 15,
  /* Read off the works' own jobs: width × lanes + 80 fits their press on 95%. */
  cylinderMountingMm: 80,
  defaultWastagePercent: 8,
  pouchWastagePercent: 7,
  defaultMarginPercent: 9,
  /* The works' table. See `DEFAULT_MARGIN_BANDS`, which this must match. */
  marginSlabs: '300:20, 500:17, 1000:15',
  marginTaperStepKg: 1000,
  marginTaperStepPercent: 0.5,
  marginFloorPercent: 7,
  /* What the engraver can cut; 1060 is their limit, not the 800 the works
     actually runs. See `MAX_CYLINDER_FACE_MM` for that other figure. */
  cylinderFaceMinMm: 450,
  cylinderFaceMaxMm: 1060,
  cylinderCircumferenceMinMm: 400,
  cylinderCircumferenceMaxMm: 600,
  marginBasis: 'MATERIAL_ONLY',
  inkCostModel: 'FLAT_GSM',
  adhesiveCostModel: 'FLAT_GSM',
  inkSolventParts: 80,
  defaultEthylAcetateMaterial: 'Solvent — Ethyl Acetate',
  defaultTolueneMaterial: 'Solvent — Toluene',
  defaultHardenerMaterial: 'Adhesive — Hardener',
  ethylAcetatePercent: 50,
  defaultAdhesiveRatio: '100:146:15',
  adhesiveSplitRatio: '100:189:15',

  /* Job sheets. Read off the works' September 2026 workbook. */
  jobSheetElectricityPerDay: 6000,
  jobSheetTransportPerKg: 6.8,
  jobSheetPouchingPerKg: 10,
  jobSheetEmiPerDay: 10000,
  jobSheetProfitPercent: 10,
  jobSheetWastagePercent: 5,
  jobSheetOutputYieldPercent: 97,
};

/*
 * Sending a quotation by email.
 *
 * Addresses are trimmed and lower-cased so the same person typed two ways does
 * not become two recipients, and duplicates are collapsed for the same reason.
 * The cap is a guard against a paste going wrong, not a business rule — a
 * quotation goes to a handful of people.
 */
const emailAddress = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, 'Enter an email address')
  .email('That does not look like an email address');

const recipients = z
  .array(emailAddress)
  .max(20, 'That is more recipients than a quotation needs')
  .transform((values) => [...new Set(values)]);

/**
 * Mobile numbers a send is also addressed to, normalised to E.164 here.
 *
 * Normalising in the schema rather than in the caller means the stored number
 * is the same shape however it was typed — `9545390337`, `+91 95453 90337` and
 * `09545390337` are one number, and a history that recorded three would make
 * "did we send this to him" unanswerable.
 *
 * A number that is not a mobile is rejected rather than dropped. Silently
 * discarding it would leave the office believing a message was addressed to a
 * landline that can never receive one.
 */
const mobiles = z
  .array(z.string().trim())
  .max(10, 'Ten numbers is the most one send can carry')
  .default([])
  .transform((values) => values.map((value) => normaliseMobile(value) ?? value))
  .refine(
    (values) => values.every((value) => isMobile(value)),
    'Every number must be a ten-digit Indian mobile',
  )
  .transform((values) => [...new Set(values)]);

export const sendQuotationSchema = z.object({
  /**
   * Email is required even when WhatsApp numbers are given.
   *
   * The PDF is the deliverable and email is what carries it; a send with no
   * address would mean pressing Send and nothing leaving the building.
   */
  to: recipients.refine((values) => values.length > 0, 'Add at least one recipient'),
  cc: recipients.default([]),
  subject: z.string().trim().min(1, 'Enter a subject').max(200),
  /** Free text above the standard body. Plain text — it is escaped, never HTML. */
  message: z.string().trim().max(4000).default(''),
  /** Recorded against the send; delivery follows when WhatsApp is wired up. */
  whatsappTo: mobiles,
});

export type SendQuotationInput = z.infer<typeof sendQuotationSchema>;

/*
 * Recording the customer's answer.
 *
 * A reason is required on a loss and refused on a win. "We lost it" teaches
 * nothing a year later; "price was 8% over the incumbent" is the whole reason
 * for asking. Three characters is not a quality bar — it only stops an empty
 * box being submitted by reflex.
 */
export const recordOutcomeSchema = z
  .object({
    outcome: z.enum(['WON', 'LOST']),
    lostReason: z.string().trim().max(500).default(''),
  })
  .refine((value) => value.outcome !== 'LOST' || value.lostReason.length >= 3, {
    message: 'Say briefly why it was turned down',
    path: ['lostReason'],
  })
  .transform((value) => (value.outcome === 'WON' ? { ...value, lostReason: '' } : value));

export type RecordOutcomeInput = z.infer<typeof recordOutcomeSchema>;

/* -------------------------------------------------------------------------- */
/* The customer's own answer, given on a link rather than at a desk            */
/* -------------------------------------------------------------------------- */

/**
 * The token in an accept link.
 *
 * 32 random bytes as hex. Checked for shape before it reaches the database so
 * a scan for `/q/admin` and friends is turned away by the router rather than
 * by a query — and so the error the customer sees is the same whether the
 * token is malformed or simply unknown.
 */
export const quotationTokenParamSchema = z.object({
  token: z
    .string()
    .trim()
    .regex(/^[a-f0-9]{64}$/, 'That link is not valid'),
});

/**
 * Accepting or declining, as the customer fills it in.
 *
 * The name and the designation are both required, on both answers. "The
 * company accepted" is not a person, and the whole worth of this record a year
 * later is that it names one and says what they were: a purchase assistant and
 * a director agreeing to the same figure are not the same event, and the office
 * has to know which it was before it starts buying film.
 *
 * Answers recorded before the works asked for a designation carry an empty one,
 * so everything that displays it still copes with a blank. Required here
 * governs what gets written from now on; it does not rewrite what was.
 *
 * A declining customer must say why, on the same reasoning as the office's own
 * outcome form: "they said no" teaches nothing, and the reason is the only
 * part of a loss worth keeping.
 */
export const respondToQuotationSchema = z
  .object({
    decision: z.enum(['ACCEPTED', 'DECLINED']),
    /*
     * The `error` on each is for the field arriving missing rather than empty.
     * Zod's own words for that are "expected string, received undefined",
     * which is a sentence for a developer; a customer reads these on the page
     * beside the box, so both cases have to say the same plain thing.
     */
    personName: z
      .string({ error: 'Please give your name' })
      .trim()
      .min(2, 'Please give your name')
      .max(120, 'That name is too long'),
    personRole: z
      .string({ error: 'Please give your designation' })
      .trim()
      .min(2, 'Please give your designation')
      .max(120, 'That designation is too long'),
    /** A note with an acceptance; the reason with a refusal. */
    note: z.string().trim().max(1000).default(''),
  })
  .refine((value) => value.decision !== 'DECLINED' || value.note.length >= 3, {
    message: 'Please say briefly why, so we can quote you better next time',
    path: ['note'],
  });

export type RespondToQuotationInput = z.infer<typeof respondToQuotationSchema>;
