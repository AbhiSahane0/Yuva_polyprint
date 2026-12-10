import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  useFieldArray,
  useForm,
  useWatch,
  type Control,
  type UseFormRegister,
  type UseFormGetValues,
  type UseFormSetValue,
} from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  Copy,
  Palette,
  Plus,
  Trash2,
  UserPlus,
} from 'lucide-react';
import {
  ENQUIRY_CHANNEL_LABELS,
  ENQUIRY_CHANNELS,
  type QuotationCylinderRepair,
  needsWhiteBase,
  WHITE_BASE_NAME,
  type CreateQuotationFormValues,
  type CustomerJob,
  type CreateQuotationInput,
  type QuotationSummary,
  MAX_PAGE_SIZE,
  type AppSettings,
  type ItemGeometry,
  type Material,
  type MaterialCostResult,
  JOB_KINDS,
  JOB_KIND_LABELS,
  POUCH_TYPES_OFFERED,
  POUCH_TYPE_LABELS,
  SHARED_CYLINDER_SOURCE_LABELS,
  type SharedCylinderSource,
  type JobColour,
  type PouchType,
  type PricingBasis,
  computeItemGeometry,
  cylinderWarnings,
  type CylinderLimits,
  type CylinderWarning,
  type MarginBands,
  parseMarginSlabs,
  defaultJobColours,
  inkGsmFor,
  isWorkbookPouch,
  resizeColours,
  specialColourFrom,
  structureGsm,
  workbookStructureGsm,
  adhesiveGsmFor,
  computeMargin,
  computeMaterialCostPerKg,
  plyRatePerKg,
  defaultMarginFor,
  pouchExpense,
  pouchMakingInForce,
  resolveSelectedQuantity,
  round,
  suggestRepeatHeight,
  suggestRepeatWidth,
  computeTier,
  computeTotals,
  createQuotationSchema,
  formatNumber,
  formatRs,
  totalMicronForLayers,
} from '@yuva/shared';
import { Button } from '@/components/ui/Button';
import { IconButton } from '@/components/ui/IconButton';
import { LoadingState } from '@/components/ui/LoadingState';
import {
  Field,
  FieldSection,
  Input,
  ReadOnlyValue,
  Select,
  NumberInput,
  Textarea,
} from '@/components/ui/Field';
import { Combobox } from '@/components/ui/Combobox';
import { cn } from '@/lib/utils';
import { toast } from '@/lib/toast';
import { ApiClientError } from '@/lib/api-client';
import {
  useCustomer,
  useCustomers,
  useSaveCustomerJob,
  useUpdateCustomer,
} from '@/features/customers/api/customer-api';
import { useMaterials } from '@/features/rates/api/rate-api';
import {
  useCreateQuotation,
  useNextQuotationNumber,
  useQuotation,
  useSettings,
  useUpdateQuotation,
} from '../api/quotation-api';
import { GstinField } from '@/features/gstin/components/GstinField';
import {
  baselineFromCustomer,
  changedCustomerFields,
  customerDetailsFromForm,
  normalise,
  designFingerprint,
  fingerprintFromSavedJob,
  isSaveableDesign,
  jobPayloadFromLine,
  type CustomerDetails,
} from '../lib/step-save';
import { QuotationPreview } from '../components/QuotationPreview';
import { SendQuotationModal } from '../components/SendQuotationModal';
import { CostingBreakdownModal } from '@/features/costing/components/CostingBreakdownModal';
import {
  MIN_COSTABLE_KG,
  useRateCosting,
  type RateCostingLine,
  type RateCostingOverrides,
} from '@/features/costing/api/use-rate-costing';
import { ColourFields } from '../components/ColourFields';
import { itemFormValues } from '../lib/item-form-values';
import {
  BLANK_DESIGN,
  copyOfJob,
  designValues,
  jobOptions,
  nameJob,
  setNumber,
} from '../lib/saved-job';
import {
  CostingOverrides,
  strippedCosting,
  type CostingMasters,
} from '../components/CostingOverrides';
import { LayerFields } from '../components/LayerFields';
import { CylinderRepair } from '../components/CylinderRepair';
import { JobPicker } from '../components/JobPicker';
import { QuantityFields, type QuantityResult } from '../components/QuantityFields';
import { StepIndicator, type Step } from '../components/StepIndicator';

/**
 * Making a quotation, one step at a time.
 *
 * The old single page put customer, jobs, terms and totals on one scroll. It
 * worked, but it never said how much was left or what still needed doing, and
 * the costing strip sat a long way from the rates that drove it.
 *
 * The steps are genuinely sequential — a job cannot be priced before the
 * customer is known, and nothing can be reviewed before there are jobs — so
 * each validates only its own fields before letting you on. Going back is
 * always free, and nothing is submitted until the last step.
 */

/** A blank override box means "follow the works' figure", which is not zero. */
function numOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

const STEPS: Step[] = [
  { id: 'customer', label: 'Customer' },
  { id: 'details', label: 'Details' },
  { id: 'jobs', label: 'Jobs' },
  { id: 'review', label: 'Review' },
];

/** Which fields each step owns, so Next checks that step and nothing else. */
const STEP_FIELDS: (keyof CreateQuotationFormValues)[][] = [
  ['customerName', 'date', 'referredBy'],
  ['addressLine1', 'addressLine2', 'addressLine3', 'mobile', 'email', 'gstNumber'],
  ['items'],
  [],
];

/**
 * Today, as the office's calendar has it.
 *
 * Not `toISOString().slice(0, 10)`, which is the date in UTC: this works runs a
 * night shift, and between midnight and half past five in the morning IST that
 * reads yesterday. A quotation dated the day before it was written is the kind
 * of error nobody catches until a customer queries it.
 */
function today(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

type ItemValues = NonNullable<CreateQuotationFormValues['items']>[number];

/** A two-ply structure, which is what most enquiries turn out to be. */
const BLANK_ITEM = {
  ...BLANK_DESIGN,
  jobKind: 'POUCH',
  /* Nothing chosen. A style that defaults is a style that goes out unread —
     and the one that used to default was a standup, which also decided the ink
     laydown and the wastage the line was costed at. */
  pouchType: null,
  pouchTypeNote: '',
  // The trade convention for a standup pouch, which the office can change on
  // the line — see the switch in the Quantities panel.
  pricingBasis: 'PER_KG',
  quantities: [{ quantityKg: '', ratePerKg: '', quantityPouches: '', ratePerPouch: '' }],
} as unknown as ItemValues;

/**
 * How a line is sold — what the office chose, or the convention if they never
 * touched the switch.
 *
 * One place, because the live costing and the form controls have to agree on
 * it: if they disagreed, the margin shown while choosing a price would not be
 * the one that gets stored.
 */
function basisOf(): PricingBasis {
  /*
   * Every line this form writes is priced per kilogram.
   *
   * It used to follow the style — a standup quoted per piece, everything else
   * by weight — with a switch on the Quantities panel to override it. But the
   * switch decided which PAIR of boxes existed, so whichever unit was picked,
   * the other was off screen: quoting per piece hid the weight the film is
   * bought in, quoting per kilo hid the count the customer asks for.
   *
   * The panel now shows both from one typed pair, and the typed pair is the
   * kilograms — because that is what the film is bought in and what every line
   * of the costing is worked out from. The pouch figures are the same money
   * read the other way round, and they are derived rather than typed.
   *
   * `pricingBasisFor` stays in the shared package: the schema still uses it to
   * fill the field in for a request that omits it.
   */
  return 'PER_KG';
}

/**
 * The warning for one cylinder dimension, or nothing.
 *
 * Rendered through `Field`'s `error` slot, which is already the red line under
 * a box — this is the same kind of message about the same kind of problem, and
 * giving it a second style would only make the office learn two.
 *
 * It does **not** block the quotation. An enquiry is allowed to describe
 * something the works cannot make; the office answers it by changing the lanes
 * or the repeat, and a blocked form with no figure on it helps nobody.
 */
function cylinderWarning(
  cost: ItemCosting | undefined,
  field: CylinderWarning['field'],
  limits: CylinderLimits | undefined,
): string | undefined {
  if (!cost) return undefined;
  return cylinderWarnings(cost.geometry, limits).find((warning) => warning.field === field)
    ?.message;
}

/**
 * What the engraver can cut, as the works has it today.
 *
 * Undefined while the settings are still loading, which leaves the shared
 * defaults in charge — the right answer for a second, and the same numbers
 * the system used before any of this was editable.
 */
function limitsFrom(settings: AppSettings | undefined): CylinderLimits | undefined {
  if (!settings) return undefined;
  return {
    faceMinMm: settings.cylinderFaceMinMm,
    faceMaxMm: settings.cylinderFaceMaxMm,
    circumferenceMinMm: settings.cylinderCircumferenceMinMm,
    circumferenceMaxMm: settings.cylinderCircumferenceMaxMm,
    mountingMm: settings.cylinderMountingMm,
  };
}

/** The margin table the works has in force, for this quotation's own date. */
function bandsFrom(settings: AppSettings | undefined): MarginBands | undefined {
  if (!settings) return undefined;
  const slabs = parseMarginSlabs(settings.marginSlabs);
  /* An unreadable table is not half-applied: see `parseMarginSlabs`. */
  if (!slabs) return undefined;
  return {
    slabs,
    taperStepKg: settings.marginTaperStepKg,
    taperStepPercent: settings.marginTaperStepPercent,
    floorPercent: settings.marginFloorPercent,
  };
}

const num = (value: unknown): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

interface Film {
  id: string;
  name: string;
  density: number | null;
  /** What the works usually buys it at, where the name does not say. */
  usualMicron: number | null;
  currentRate: number | null;
}

/**
 * Writes a number onto a form field that the schema will coerce.
 *
 * The form holds these as strings while they are being typed, so the value goes
 * in as one — setting a raw number leaves react-hook-form and the input element
 * disagreeing about the field's type.
 */
/** Everything the screen works out about one line, mirroring the server. */
interface ItemCosting {
  basis: PricingBasis;
  material: MaterialCostResult;
  geometry: ItemGeometry;
  quantities: QuantityResult[];
}

export default function QuotationFormPage() {
  const { id } = useParams<{ id: string }>();
  const isEdit = Boolean(id);
  const navigate = useNavigate();

  const [step, setStep] = useState(0);
  const [furthest, setFurthest] = useState(0);
  const [customerMode, setCustomerMode] = useState<'existing' | 'new'>('existing');
  const [previewId, setPreviewId] = useState<string | null>(null);
  /**
   * The saved quotation the office asked to send, or null.
   *
   * Two pieces of state rather than one because they answer different
   * questions: `previewId` is what is on screen, and this is whether Send
   * belongs on it. Saving as a draft opens the same preview with no Send.
   */
  const [reviewing, setReviewing] = useState<QuotationSummary | null>(null);
  const [sending, setSending] = useState<QuotationSummary | null>(null);

  // Only asked for on a new quotation; an existing one already has its number.
  const { data: nextNumber } = useNextQuotationNumber(!isEdit);
  const { data: existing, isPending: loadingExisting } = useQuotation(id ?? null);

  const createQuotation = useCreateQuotation();
  const updateQuotation = useUpdateQuotation();
  const updateCustomer = useUpdateCustomer();
  const saveJob = useSaveCustomerJob();

  /*
   * What the server already holds, so a step can tell whether anything moved.
   *
   * A ref rather than state: nothing renders from it, and making it state would
   * re-render the whole wizard every time a step advanced. The customer's
   * details live under `customer`; each line's design lives under its job id,
   * so a design edited after it was saved is recognised and one that was only
   * looked at is not written again.
   */
  const saved = useRef<{
    customer: CustomerDetails | null;
    /**
     * What the form was last filled in with, by `reset` or by the prefill.
     *
     * Separate from `customer` because they are different questions. `customer`
     * is what the record holds; `shown` is what the office was looking at. Only
     * a difference from `shown` is something they decided.
     */
    shown: CustomerDetails | null;
    designs: Map<string, string>;
  }>({
    customer: null,
    shown: null,
    designs: new Map(),
  });

  const form = useForm<CreateQuotationFormValues>({
    resolver: zodResolver(createQuotationSchema),
    mode: 'onBlur',
    defaultValues: {
      date: today(),
      customerId: null,
      saveAsCustomer: false,
      selectedQuantity: 1,
      /* Blank follows the works' figures on the Costing screen. */
      marginPercent: '',
      transportPerKg: '',
      pouchMakingPerKg: '',
      customerName: '',
      title: '',
      referredBy: '',
      generatedThrough: null,
      addressLine1: '',
      addressLine2: '',
      addressLine3: '',
      mobile: '',
      email: '',
      gstNumber: '',
      status: 'DRAFT',
      // Terms are the company's standard set and no longer editable per
      // document — the schema supplies them when the field is left out.
      notes: '',
      /*
       * Empty, not one blank line.
       *
       * The jobs are chosen on the first step now, and a line that exists
       * before anybody has named it is a line the Jobs step would show as
       * "Unnamed" and the save would refuse. The office adds the first one the
       * same way they add the fourth.
       */
      items: [],
    },
  });

  const { control, register, handleSubmit, setValue, getValues, trigger, formState, reset } = form;
  const items = useFieldArray({ control, name: 'items' });
  const watched = useWatch({ control });

  /*
   * Everything is priced on the quotation's OWN date.
   *
   * The server always did — it reads the rates and the overheads in force on
   * that day — and the screen did not, so opening a quotation written for an
   * older date showed today's rates against a line the server had priced at
   * that date's. On a new quotation the date is today and the two are the same.
   */
  const pricingDate = (watched.date as string | undefined) || today();
  const { data: settings } = useSettings(pricingDate);
  /* Retired films included — see `films` below, and `useMaterials`. */
  const { data: materials } = useMaterials(pricingDate, true);

  /*
   * Which quantity the customer is quoted, 1-based.
   *
   * Clamped against the quantities that exist, using the same rule the server
   * applies on save — removing the quantity that was ticked must fall back to
   * one that is there rather than leave the document pointing at nothing.
   */
  const selectedQuantity = resolveSelectedQuantity(
    Number(watched.selectedQuantity ?? 1),
    watched.items?.[0]?.quantities?.length ?? 1,
  );

  /*
   * Searched on the server, not filtered in the browser.
   *
   * This asked for 200 in a page — over MAX_PAGE_SIZE, so the request was
   * rejected and the suggestions list was silently empty: typing a company name
   * offered nothing at all. Capping it at 100 would have fixed today's symptom
   * and reintroduced it the day the works passes a hundred customers, so the
   * typed name goes to the API as a search term instead.
   */
  const { data: customerPage } = useCustomers({
    page: 1,
    pageSize: MAX_PAGE_SIZE,
    q: customerMode === 'existing' ? (watched.customerName ?? '') : '',
  });

  const customerId = (watched.customerId ?? null) as string | null;
  const { data: chosenCustomer } = useCustomer(customerMode === 'existing' ? customerId : null);

  /**
   * **The jobs this quotation is for, chosen on the first step.**
   *
   * The office knows what the enquiry is about before it knows anything else
   * about it, and it is usually more than one thing: an enquiry arrives as
   * "the 200gm, the 500gm and the 1kg for Amol Foods" — a company and three
   * designs in one breath. For a customer the works already prints for, some
   * or all of them are already on record.
   *
   * **These are not fields of their own.** Each one is a line of `items` — the
   * very lines the Jobs step prices — so there is no copy to keep in step and
   * no way for a name chosen here to disagree with the one priced there. That
   * step prices the jobs and no longer names them.
   */
  const customerJobs = chosenCustomer?.jobs ?? [];

  /** One line of the picker, for each line of the quotation. */
  const jobLines = (watched.items ?? []).map((item) => ({
    jobName: (item?.jobName as string | undefined) ?? '',
    jobId: (item?.jobId as string | null | undefined) ?? null,
    /*
     * Keyed on `chargeCylinders`, not on whether the line has an id. Stepping
     * past the Jobs step records a new design against the customer, so a
     * brand-new line acquires an id within moments of being named — and keying
     * the badge on that would have called every new design a repeat.
     */
    repeat: item?.chargeCylinders === false && item?.customerCylinders !== true,
    ownCylinders: item?.customerCylinders === true,
  }));

  /** Puts one of the customer's designs on the quotation as its own line. */
  function addSavedJob(jobId: string) {
    const job = customerJobs.find((candidate) => candidate.id === jobId);
    if (!job) return;
    items.append({ ...BLANK_ITEM, ...designValues(job) } as ItemValues);
  }

  /** A design the works has never printed, named and nothing more. */
  function addNewJob(name: string) {
    items.append({ ...BLANK_ITEM, jobName: name } as ItemValues);
  }

  /**
   * Renaming a line.
   *
   * Through `nameJob`, so renaming a line off one of the customer's designs
   * unlinks it: it is a new design now, and it is quoted for its own cylinders
   * rather than borrowing the ones the old name's set accounted for.
   */
  /**
   * The same job again, to price a variant of it.
   *
   * A works quoting four sizes of one pack fills in the structure, the
   * colours, the plies and the cylinder figures four times, changing two
   * numbers each time. This copies the line whole and drops it in beside the
   * original, where the office changes what differs.
   *
   * Three things are deliberately NOT copied:
   *
   * - **`id`**, or the save would write both lines over one stored row.
   * - **`jobId`**, because the copy is not the design it came from. A 500gm
   *   pack copied to make the 1kg is a different design with its own
   *   cylinders, and leaving the link on would quote the new size as a repeat
   *   of the old one — free cylinders on a set nobody has cut.
   * - **the repeat discount**, for the same reason: a copy starts out as a
   *   new design and is charged for its own set until somebody says
   *   otherwise. Where it genuinely shares cylinders with the original, that
   *   is what the shared-cylinders box is for.
   */
  function duplicateJob(index: number) {
    /*
     * From the form, not from `watched`.
     *
     * `watch()` hands back a snapshot that lags behind a nested array written
     * with `setValue` — and the colour strip is exactly that. Cloning the
     * snapshot copied a six-colour job as a four-colour one: the two specials
     * the office had added were simply not in it, and the copy came out two
     * cylinders and two stations short with nothing on screen to say so.
     * `getValues` is the live state.
     */
    const source = getValues(`items.${index}`) as ItemValues | undefined;
    if (!source) return;

    items.insert(index + 1, copyOfJob(source as Record<string, unknown>) as ItemValues);
    toast.success('Job copied — change what differs');
  }

  /**
   * The lines whose repeats the office has typed for itself.
   *
   * **Held here, not in the card, because the card does not live long
   * enough.** The Jobs step renders only while it is the step on screen, so
   * every job card unmounts the moment Next is pressed — and a decision kept
   * in the card's own state went with it. Coming back, the suggestion saw a
   * line nobody had decided and wrote over the figure the office had typed:
   * ups of 4 became ups of 2 again, which is a different cylinder, a
   * different size and a different price.
   *
   * Keyed by the field array's own id rather than by position, so inserting
   * or removing a line above does not hand one line's decision to another.
   * A ref rather than state: nothing on screen depends on it changing, and a
   * re-render for every typed digit is a re-render of the whole step.
   */
  const repeatsTaken = useRef(new Set<string>());

  function renameJob(index: number, name: string) {
    nameJob(setValue, index, customerJobs, name, jobLines[index]?.jobId ?? null);
  }

  /* ---------------------------------------------- prefill from the customer */

  /*
   * Seeded from the customer as they are loaded, and from every design they
   * already hold. Without this the first Next would rewrite rows that nobody
   * touched, purely because the wizard had nothing to compare against.
   */
  useEffect(() => {
    if (!chosenCustomer) {
      saved.current = { customer: null, shown: null, designs: new Map() };
      return;
    }
    saved.current = {
      customer: baselineFromCustomer(chosenCustomer),
      // Filled in by whichever effect populates the form last — see below.
      shown: saved.current.shown,
      designs: new Map(
        chosenCustomer.jobs.map((job) => [job.id, fingerprintFromSavedJob(job)] as const),
      ),
    };
  }, [chosenCustomer]);

  /** Set when the office picks a company, as opposed to one merely loading. */
  const pickedByHand = useRef(false);

  /**
   * Prefill from the customer record — and ONLY when their record is what the
   * office is asking for.
   *
   * This effect runs whenever `chosenCustomer` resolves, which is not the same
   * thing as somebody choosing a customer. Opening a saved quotation loads its
   * customer a moment after the quotation itself, and this then overwrote the
   * contact details the quotation had snapshotted with whatever the customer
   * record holds. On a record where those are the importer's 'NA' that meant
   * a mobile and an email typed onto quotation 131, saved correctly, and gone
   * the next time it was opened — replaced by two empty boxes and two
   * validation errors.
   *
   * Picking a customer by hand still fills everything in, which is the whole
   * point of the prefill. A quotation already written keeps what it says.
   */
  useEffect(() => {
    if (!chosenCustomer) return;

    // 'NA' is the importer's placeholder; showing it as if it were an address
    // is worse than showing nothing.
    const real = (value: string | null | undefined) => (value && value !== 'NA' ? value : '');

    /*
     * On an existing quotation the document's own snapshot wins **where it has
     * one**, and the customer's record fills the gaps.
     *
     * A value typed onto a quotation was a decision about that document and
     * must not be replaced by the company's general one. A blank is not a
     * decision — it is a quotation written before anybody knew the number. The
     * send dialog already works to this rule; the form did not, and made
     * quotation 130 open with six empty boxes while its customer had a mobile,
     * an email and an address on record. Retyping them there looked like the
     * write-back was broken when it had worked the first time.
     */
    if (isEdit && !pickedByHand.current) {
      const gaps: [keyof CreateQuotationFormValues, keyof CustomerDetails, string][] = [
        ['addressLine1', 'address', real(chosenCustomer.address)],
        ['addressLine2', 'city', real(chosenCustomer.city)],
        ['addressLine3', 'district', real(chosenCustomer.district)],
        ['mobile', 'mobile', real(chosenCustomer.mobile)],
        ['email', 'email', real(chosenCustomer.email)],
        ['gstNumber', 'gstNumber', real(chosenCustomer.gstNumber)],
      ];

      for (const [field, baselineKey, value] of gaps) {
        /* Only where the document has nothing of its own to say. */
        if (normalise(getValues(field) as string) !== '') continue;
        if (value === '') continue;
        setValue(field, value);
        /*
         * And what is on screen is what the office is looking at, so a later
         * Next does not read the fill as an edit and write it straight back.
         */
        if (saved.current.shown) saved.current.shown[baselineKey] = value;
      }
      return;
    }
    setValue('customerName', chosenCustomer.companyName);
    setValue('addressLine1', real(chosenCustomer.address));
    setValue('addressLine2', real(chosenCustomer.city));
    setValue('addressLine3', real(chosenCustomer.district));
    setValue('mobile', real(chosenCustomer.mobile));
    setValue('email', real(chosenCustomer.email));
    setValue('gstNumber', real(chosenCustomer.gstNumber));

    // What the office is now looking at. Anything that differs from this later
    // is something they typed.
    saved.current.shown = customerDetailsFromForm({
      customerName: chosenCustomer.companyName,
      addressLine1: real(chosenCustomer.address),
      addressLine2: real(chosenCustomer.city),
      addressLine3: real(chosenCustomer.district),
      mobile: real(chosenCustomer.mobile),
      email: real(chosenCustomer.email),
      gstNumber: real(chosenCustomer.gstNumber),
    });
  }, [chosenCustomer, setValue, isEdit]);

  /* ------------------------------------------------------- editing a draft */

  useEffect(() => {
    if (!existing) return;
    setCustomerMode(existing.customerId ? 'existing' : 'new');
    reset({
      date: existing.date,
      customerId: existing.customerId,
      saveAsCustomer: false,
      selectedQuantity: existing.selectedQuantity,
      customerName: existing.customerName,
      /* Snapshotted on the quotation — these belong to the enquiry rather than
         to the customer — so they come straight back. */
      referredBy: existing.referredBy,
      enquiryFrom: existing.enquiryFrom,
      title: existing.title,
      generatedThrough: existing.generatedThrough,
      addressLine1: existing.addressLine1,
      addressLine2: existing.addressLine2,
      addressLine3: existing.addressLine3,
      mobile: existing.mobile,
      email: existing.email,
      gstNumber: existing.gstNumber,
      status: existing.status,
      terms: existing.terms,
      notes: existing.notes,
      /* Null on the row means the quotation follows the works', so show blank.
         All FOUR — wastage was missing here, so opening a quotation that set
         its own wastage read it back as blank, and saving anything at all
         wrote that blank over the figure and repriced the document on the
         works' wastage instead. */
      marginPercent: existing.marginPercent ?? '',
      transportPerKg: existing.transportPerKg ?? '',
      pouchMakingPerKg: existing.pouchMakingPerKg ?? '',
      wastagePercent: existing.wastagePercent ?? '',
      items: existing.items.map(itemFormValues) as CreateQuotationFormValues['items'],
    });
    /*
     * The document's own snapshot is what the office sees on an edit, and it
     * may legitimately differ from the customer's record — that is history, not
     * a correction. Recording it here stops the next Next from writing the
     * quotation's old address back over their current one.
     */
    saved.current.shown = customerDetailsFromForm({
      customerName: existing.customerName,
      addressLine1: existing.addressLine1,
      addressLine2: existing.addressLine2,
      addressLine3: existing.addressLine3,
      mobile: existing.mobile,
      email: existing.email,
      gstNumber: existing.gstNumber,
    });

    // An existing quotation is complete, so every step is already reachable.
    setFurthest(STEPS.length - 1);
  }, [existing, reset]);

  /* ----------------------------------------------------------- live costing */

  /*
   * The films already named on this document, as a stable key.
   *
   * A string rather than a Set so `films` below only rebuilds when the set
   * genuinely changes — it is watched off the form, which moves on every
   * keystroke, and `films` feeds the costing memo.
   */
  const filmsInUse = useMemo(
    () =>
      [
        ...new Set(
          (watched.items ?? [])
            .flatMap((item) => item?.layers ?? [])
            .map((layer) => layer?.materialId)
            .filter((id): id is string => typeof id === 'string' && id.length > 0),
        ),
      ]
        .sort()
        .join(','),
    [watched.items],
  );

  /*
   * The films the form may show: the ones the works stocks, plus any this
   * document already names.
   *
   * Retiring a film must not reach back into quotations written against it.
   * The ply is resolved through this list — by FAMILY, which is read off the
   * names in it — so a retired film missing here does not leave the ply alone:
   * its family stops existing, the box reads "— Choose a film —", and saving
   * writes that blank back over a structure somebody quoted. Retiring
   * "LDPE Milky" for the new LDPE catalogue did exactly that to the five lines
   * that name it.
   *
   * Keyed on the ids in use rather than on every film, so a retired one
   * reappears only on the documents that actually carry it and stays out of
   * the dropdown on a new quotation.
   */
  const films: Film[] = useMemo(() => {
    const used = new Set(filmsInUse.split(',').filter(Boolean));
    return (materials ?? [])
      .filter((material) => material.category === 'FILM')
      .filter((material) => material.isActive || used.has(material.id))
      .map((material) => ({
        id: material.id,
        name: material.name,
        density: material.density,
        usualMicron: material.usualMicron,
        currentRate: material.currentRate,
      }));
  }, [materials, filmsInUse]);

  const filmById = useMemo(() => new Map(films.map((film) => [film.id, film])), [films]);
  const byName = useMemo(
    () => new Map((materials ?? []).map((material) => [material.name, material])),
    [materials],
  );

  const cylinderRate = settings?.cylinderRate ?? 2.5;

  /**
   * The same arithmetic the server runs, so the margin shown while choosing a
   * price is the one that gets stored.
   */
  const costed: ItemCosting[] = useMemo(() => {
    return (watched.items ?? []).map((item) => {
      const basis = basisOf();

      const layers = (item?.layers ?? []).map((layer) => {
        const film = layer?.materialId ? filmById.get(String(layer.materialId)) : undefined;
        const override = num(layer?.rateOverride);
        return {
          name: film?.name ?? 'Not chosen',
          micron: num(layer?.micron),
          density: film?.density ?? null,
          /*
           * Shared, so the margin shown while a price is being chosen is the
           * one the quotation is saved with. A film is priced per kilogram at
           * one rate for every gauge, so the micron above changes what the ply
           * weighs and never what it costs.
           */
          ratePerKg: plyRatePerKg({
            materialName: film?.name ?? null,
            stockRate: film?.currentRate ?? null,
            override: override > 0 ? override : null,
          }),
        };
      });

      /*
       * The works weighs a laminate with two different ink figures, depending
       * on which of its two costing documents the style belongs to — 1.8 on the
       * Estimation sheet, 1.2 in the pouch workbook. It decides what a pouch
       * weighs, so it moves the count per kilogram as well as the ink cost, and
       * both the material cost and the geometry below have to agree on it.
       */
      const pouchTypeOfItem = (item?.pouchType || null) as PouchType | null;
      const hasDPunch = item?.hasDPunch === true;
      const coatGsm = adhesiveGsmFor({
        pouchType: pouchTypeOfItem,
        hasDPunch,
        plies: layers,
        thinGsm: settings?.adhesiveCoatThinGsm ?? 2,
        thickGsm: settings?.adhesiveCoatThickGsm ?? 3,
        thickPlyMicron: settings?.adhesiveThickPlyMicron ?? 40,
        pouchAdhesiveGsm: settings?.pouchAdhesiveGsm ?? 2,
      });
      const inkGsm = inkGsmFor({
        pouchType: pouchTypeOfItem,
        hasDPunch,
        inkGsm: settings?.inkGsm ?? 1.8,
        pouchInkGsm: settings?.pouchInkGsm ?? 1.2,
      });

      const material = computeMaterialCostPerKg({
        layers,
        inkGsm,
        adhesiveGsm: settings?.adhesiveGsm ?? 2.5,
        inkRate: byName.get(settings?.defaultInkMaterial ?? 'Ink — Black')?.currentRate ?? null,
        adhesiveRate:
          byName.get(settings?.defaultAdhesiveMaterial ?? 'Adhesive — PU')?.currentRate ?? null,
      });

      const geometry = computeItemGeometry(
        {
          layerCount: layers.length,
          micron: totalMicronForLayers(layers),
          /* Each ply at its own density, as the works' sheet weighs it. */
          gsm: structureGsm(layers, { inkGsm, adhesiveGsm: coatGsm }),
          /*
             And, on a style the pouch workbook costs, the basis that workbook
             counts pouches on — see `workbookStructureGsm`. It runs about ten
             per cent heavy against the real GSM above, which is the works'
             long-standing arithmetic and what they asked to keep. The physical
             figure stays in `gsm`, because that is what the material cost and
             production's film reservation are built from.
          */
          workbookGsm: isWorkbookPouch(pouchTypeOfItem, { hasDPunch })
            ? workbookStructureGsm(layers, { inkGsm, adhesiveGsm: coatGsm })
            : 0,
          widthMm: num(item?.widthMm),
          heightMm: num(item?.heightMm),
          makesPouches: (item?.jobKind ?? 'POUCH') !== 'ROLL',
          gazette: item?.isGazette
            ? {
                bottom: num(item?.gazetteBottom),
                left: num(item?.gazetteLeft),
                right: num(item?.gazetteRight),
              }
            : undefined,
          repeatWidth: num(item?.repeatWidth),
          repeatHeight: num(item?.repeatHeight),
          cylinderCount: num(item?.cylinderCount),
          /* Reduces what is charged, not what is printed — see the schema. */
          sharedCylinders: num(item?.sharedCylinders),
          transportCost: num(item?.transportCost),
          chargeCylinders: item?.chargeCylinders !== false,
          /* Charged whether or not a new set is, so the panel's total is on the
             cylinder line while the office is still typing it. */
          repairs: item?.repairCylinders ? ((item?.repairs ?? []) as { cost: number }[]) : [],
          /* The engraver's mounting margin, from the Costing screen. */
          mountingMm: settings?.cylinderMountingMm,
        },
        cylinderRate,
      );

      const quantities: QuantityResult[] = (item?.quantities ?? []).map((quantity) => {
        const tier = computeTier(geometry.pouchesPerKg, {
          pricingBasis: basis,
          quantityKg: num(quantity?.quantityKg),
          ratePerKg: num(quantity?.ratePerKg),
          quantityPouches: num(quantity?.quantityPouches),
          ratePerPouch: num(quantity?.ratePerPouch),
        });
        return {
          ...tier,
          marginPercent: computeMargin(tier.ratePerKg, material.costPerKg),
          materialCostPerKg: material.costPerKg,
        };
      });

      return { basis, material, geometry, quantities };
    });
  }, [watched.items, filmById, byName, settings, cylinderRate]);

  /*
   * What the works would charge for making, per kilogram, on this quotation.
   *
   * There is no such figure on the Costing screen and there cannot be. Making
   * is charged two ways and neither lands on a single number: the works' three
   * bands are per kilogram but are chosen by the two ticks on the line, and the
   * older per-pouch rate reads between Rs 11 and Rs 64 a kilogram across the
   * works' own nine costed pouches, on nothing but how big the pouch is. So it
   * is worked out here from the style, the ticks and the size.
   *
   * **It must equal to the paisa what the engine charges when nothing is
   * overridden**, and that is not a tidiness point — it is the whole safety of
   * the fold. Opening the section writes this figure into the box, which makes
   * it an override; if it differs by so much as a hundredth from what the line
   * was already costed at, the cost moves, the suggested rate moves with it,
   * and a saved quotation is silently repriced by somebody who only wanted to
   * look. It did: a Rs 335 line re-rated itself to Rs 365.02 on a tick.
   *
   * So the rule below is `rate-costing.ts`'s own, in the same order and at the
   * same four places — band if the works has set one, with the zipper by the
   * metre on top of it, and the per-pouch rate otherwise.
   *
   * Null where no single figure applies: before a job has a size to derive one
   * from, on a document whose jobs disagree, and on one that makes no pouches
   * at all — a roll pays nothing for making and ignores the override entirely.
   */
  const pouchMakingMaster = useMemo(() => {
    if (!settings) return null;
    const rates = {
      makingPerPouch: settings.pouchMakingPerPouch,
      dPunchPerPouch: settings.dPunchPerPouch,
      dPunchLargePerPouch: settings.dPunchLargePerPouch,
      dPunchLargeAboveMm: settings.dPunchLargeAboveMm,
      zipperRatePerMetre: settings.zipperRatePerMetre,
      zipperStyleRatePerMetre: settings.zipperStyleRatePerMetre,
      standupZipperRatePerMetre: settings.standupZipperRatePerMetre,
      standupRatePerMetre: settings.standupRatePerMetre,
      spoutPerPouch: settings.spoutPerPouch,
    };
    const bands = {
      plainPerKg: settings.pouchMakingPlainPerKg,
      gussetPerKg: settings.pouchMakingGussetPerKg,
      gussetHandlePerKg: settings.pouchMakingGussetHandlePerKg,
    };

    const figures: number[] = [];
    for (const [index, item] of (watched.items ?? []).entries()) {
      if ((item?.jobKind ?? 'POUCH') === 'ROLL') continue;

      /* The tick is part of what a pouch costs to make, so it is part of what
         it costs to punch one too — the engine passes it and so must this. */
      const hasDPunch = item?.hasDPunch === true;
      const expense = pouchExpense(
        (item?.pouchType || null) as PouchType | null,
        num(item?.widthMm),
        rates,
        hasDPunch,
        /* The engine reads the model too. If this box and the rate it fills
           in disagree, merely opening the costing section moves the cost. */
        settings.pouchMakingModel,
      );
      const pouchesPerKg = costed[index]?.geometry.pouchesPerKg ?? 0;
      if (pouchesPerKg <= 0) return null;

      const line = { isGazette: item?.isGazette === true, hasDPunch };
      const figure = pouchMakingInForce(line, expense, bands, pouchesPerKg);
      if (figure <= 0) return null;

      figures.push(figure);
    }

    if (figures.length === 0) return null;
    return figures.every((figure) => figure === figures[0]) ? (figures[0] ?? null) : null;
  }, [watched.items, costed, settings]);

  /*
   * The margin this document is actually being costed at, where it has one.
   *
   * The margin follows the VOLUME — the works' table, 20% to 300 kg down to
   * 7% past 17 tonnes — and is chosen per quantity, so a document priced at
   * 250, 500 and 1,000 kg carries 20%, 17% and 15% and no single figure
   * describes it. Null then, and the box says "by quantity" rather than
   * picking one of the three.
   *
   * Read from the settings for this quotation's own date, so a quotation
   * written in March carries March's table however the works edits it later.
   *
   * Quantities too small to cost do not vote: nothing is in force on a row the
   * engine skips, and a blank box would otherwise claim the top band.
   */
  const marginBands = useMemo(() => bandsFrom(settings), [settings]);
  const marginMaster = useMemo(() => {
    const figures = (watched.items ?? [])
      .flatMap((item) => item?.quantities ?? [])
      .map((quantity) => num(quantity?.quantityKg))
      .filter((kg) => kg >= MIN_COSTABLE_KG)
      .map((kg) => defaultMarginFor(kg, marginBands));

    if (figures.length === 0) return null;
    return figures.every((figure) => figure === figures[0]) ? (figures[0] ?? null) : null;
  }, [watched.items, marginBands]);

  /*
   * The works' own four, for the section that folds them away.
   *
   * Read for this quotation's date like everything else on the screen, so the
   * figures it offers are the ones the server would price it at — and equal to
   * them, which is what keeps opening the section from repricing the document.
   */
  const costingMasters: CostingMasters = {
    marginPercent: marginMaster,
    transportPerKg: settings?.transportPerKg ?? 10,
    defaultWastagePercent: settings?.defaultWastagePercent ?? 8,
    pouchWastagePercent: settings?.pouchWastagePercent ?? 7,
    pouchMakingPerKg: pouchMakingMaster,
  };

  /* Which wastage applies is decided by the STYLE, job by job — so the section
     can offer a figure only where every job on the document agrees. */
  const pouchTypesOnThisQuotation = (watched.items ?? []).map(
    (item) => (item?.pouchType || null) as PouchType | null,
  );

  /** Totals per quantity column, for the review step. */
  const tierTotals = useMemo(() => {
    const columns = Math.max(1, ...costed.map((entry) => entry.quantities.length));
    return Array.from({ length: columns }, (_, index) =>
      computeTotals(
        costed.map((entry, itemIndex) => ({
          quantityKg: entry.quantities[index]?.quantityKg ?? 0,
          cylinderCount: num(watched.items?.[itemIndex]?.cylinderCount),
          totalAmount: entry.quantities[index]?.totalAmount ?? 0,
          totalCylinderCost: entry.geometry.totalCylinderCost,
        })),
        {
          gstPercent: settings?.gstPercent ?? 18,
          materialAdvancePercent: settings?.materialAdvancePercent ?? 70,
          cylinderAdvancePercent: settings?.cylinderAdvancePercent ?? 100,
        },
      ),
    );
  }, [costed, watched.items, settings]);

  /* -------------------------------------------------------------- movement */

  /**
   * Empties every box on the customer step.
   *
   * Switching between Existing and New is a statement that this quotation is
   * for somebody else, so nothing typed for the last one should survive it.
   * Only the company name used to be cleared, and only in one direction —
   * which left a chosen customer's address, mobile, GSTIN and brand sitting
   * under a New company heading, ready to be saved onto a firm they belong to
   * no part of.
   */
  function clearCustomerFields() {
    setValue('customerId', null);
    for (const field of [
      'customerName',
      'addressLine1',
      'addressLine2',
      'addressLine3',
      'mobile',
      'email',
      'gstNumber',
    ] as const) {
      setValue(field, '', { shouldDirty: false });
    }
    // The baseline goes with them: it described a customer this quotation is
    // no longer for, and keeping it would make the next Next diff against the
    // wrong record.
    saved.current = { customer: null, shown: null, designs: new Map() };
  }

  /**
   * Pushes this quotation's corrections back onto the customer record.
   *
   * Only what changed, and only for an existing customer — a new company has no
   * record to correct until the quotation saves and creates one. The two rules
   * that keep it safe are in `changedCustomerFields`: a field is written only
   * if it differs from what the form was FILLED IN with, and a blank never
   * overwrites a stored value.
   */
  async function persistCustomerDetails() {
    const id = customerId;
    const baseline = saved.current.customer;
    if (customerMode !== 'existing' || !id || !baseline) return;

    const current: CustomerDetails = {
      companyName: watched.customerName ?? '',
      address: watched.addressLine1 ?? '',
      city: watched.addressLine2 ?? '',
      district: watched.addressLine3 ?? '',
      mobile: watched.mobile ?? '',
      email: watched.email ?? '',
      gstNumber: watched.gstNumber ?? '',
    };

    /*
     * Only what somebody actually typed in. The form is filled in from the
     * customer's own record, so a value that nobody touched can only ever
     * match what is already stored — or be a value the form had not received
     * yet, which must never be written back over them.
     */
    /*
     * Against what the form was filled in with, not just against the record.
     * A value nobody changed on this screen is never written — see
     * changedCustomerFields for the address this rule exists to protect.
     */
    const changes = changedCustomerFields(baseline, current, saved.current.shown ?? current);
    if (!changes) return;

    await updateCustomer.mutateAsync({ id, input: changes });
    // Only after it lands. Moving the baseline first would swallow the change
    // on a failure, and the next Next would think there was nothing to send.
    saved.current.customer = { ...baseline, ...changes };
    saved.current.shown = current;
    toast.success('Customer details updated');
  }

  /**
   * Records each line's design against the customer.
   *
   * A line with no `jobId` is a new design: it is created and its id written
   * back onto the line, which is what links the quotation to the job from then
   * on. A line that already has one is only updated if its design actually
   * moved. Either way the line ends up carrying the id, so stepping back and
   * forward again writes nothing.
   */
  async function persistDesigns() {
    const id = customerId;
    if (customerMode !== 'existing' || !id) return;

    let created = 0;
    let updated = 0;

    for (const [index, item] of (watched.items ?? []).entries()) {
      const line = {
        jobName: (item?.jobName as string) ?? '',
        jobKind: (item?.jobKind as string) ?? 'POUCH',
        pouchType: (item?.pouchType as string | null) ?? null,
        widthMm: num(item?.widthMm),
        heightMm: num(item?.heightMm),
        cylinderCount: num(item?.cylinderCount),
        microns: (item?.layers ?? []).map((layer) => num(layer?.micron)),
        pouchesPerKg: costed[index]?.geometry.pouchesPerKg ?? 0,
      };

      // A half-typed line is not a design. Saving one would leave the customer
      // holding something nameless for somebody to find and delete later.
      if (!isSaveableDesign(line)) continue;

      const payload = jobPayloadFromLine(line);
      const jobId = (item?.jobId as string | null) ?? null;
      const fingerprint = designFingerprint(payload);

      // Unchanged since it was last seen — nothing to send.
      if (jobId && saved.current.designs.get(jobId) === fingerprint) continue;

      const job = await saveJob.mutateAsync({ customerId: id, jobId, input: payload });

      /*
       * The id comes back and goes onto the line. This is the mapping: from
       * here on the quotation points at a real job, the cylinder section knows
       * it is a repeat, and winning the quotation will not create a second copy.
       */
      if (job.id !== jobId) {
        setValue(`items.${index}.jobId`, job.id, { shouldDirty: true });
        created += 1;
      } else {
        updated += 1;
      }
      saved.current.designs.set(job.id, fingerprint);
    }

    if (created > 0) toast.success(`${created} design${created > 1 ? 's' : ''} saved`);
    else if (updated > 0) toast.success('Design updated');
  }

  /** What each step writes on the way out. Steps not listed write nothing. */
  async function persistStep(leaving: number) {
    /*
     * Corrections made here go back to the customer, so the next quotation
     * starts from the right details rather than the same wrong ones.
     *
     * This was off for a long time because it ERASED customer records: correct
     * a district, press Next, and the address, city, mobile and brand were all
     * stored as 'NA'. Three attempts to fix it on this side failed, and they
     * failed because nothing on this side was wrong — the form sent exactly the
     * one field that had changed.
     *
     * `updateCustomerSchema` was `createCustomerSchema.partial()`, and Zod's
     * `.partial()` makes a field optional WITHOUT removing its `.default()`.
     * A default fires precisely when a key is absent, so the server filled in
     * every field the form had deliberately left out — with 'NA' — and the
     * service spread that into `prisma.update`. See `partialWithoutDefaults`,
     * which now covers all eleven update schemas; seven of them had it.
     */
    if (leaving === 0 || leaving === 1) await persistCustomerDetails();
    if (leaving === 2) await persistDesigns();
  }

  async function goNext() {
    const fields = STEP_FIELDS[step] ?? [];
    if (fields.length > 0 && !(await trigger(fields))) return;

    /*
     * A quotation with no job on it has nothing to price.
     *
     * Checked here rather than through the schema, which validates the whole of
     * a line — width, style, quantities — and would mark six boxes in error on
     * a step that has not asked about any of them yet. The schema still refuses
     * an empty quotation on save; this says so at the point it can be fixed.
     */
    if (step === 0 && items.fields.length === 0) {
      toast.error('Add at least one job before going on');
      return;
    }

    /*
     * Saving must never cost the office their place in the form. If the network
     * is down the step still advances with a warning: everything typed is still
     * in the form, the final Save writes the whole quotation regardless, and
     * winning it creates any design that never made it. Blocking here would
     * strand somebody mid-quotation over a record they can fix later.
     */
    try {
      await persistStep(step);
    } catch (cause) {
      toast.error(
        cause instanceof ApiClientError
          ? `Could not save yet: ${cause.message}`
          : 'Could not save that yet — it will be saved with the quotation.',
      );
    }

    const next = Math.min(step + 1, STEPS.length - 1);
    setStep(next);
    setFurthest((seen) => Math.max(seen, next));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function goBack() {
    setStep((current) => Math.max(0, current - 1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /**
   * Save, then show what the customer would get.
   *
   * **Nothing is sent from here.** `intent` decides only what happens after the
   * save: either back to the list, or the printed quotation on screen with a
   * Send button on it.
   *
   * The status is not touched. It used to be set to SENT by this button, which
   * made every quotation say it had been sent whether or not an email ever left
   * — and the office's own work queue is ordered by that status. Sending is what
   * advances it, and that happens once the provider accepts the message.
   */
  /**
   * Where a refused field lives, so Save can take somebody to it.
   *
   * Saving used to do NOTHING when an earlier step was invalid — no toast, no
   * scroll, no red field on the page in front of you. On this works' own data
   * that happened the first time it was tried: a customer record carrying a
   * mobile number the form will not accept blocks the save from two steps
   * away, and the office clicks Save and watches nothing happen.
   */
  function stepOf(field: string): number {
    const root = field.split('.')[0] ?? field;
    const found = STEP_FIELDS.findIndex((fields) => (fields as string[]).includes(root));
    return found === -1 ? step : found;
  }

  async function save(intent: 'CLOSE' | 'REVIEW') {
    await handleSubmit(
      async (values) => {
        const payload = {
          ...values,
          /*
           * Anything still equal to the works' own figure goes blank.
           *
           * The costing section now opens with those figures filled in, so
           * "the office read them and closed it again" would otherwise reach
           * the server as four deliberate overrides and freeze this quotation
           * against a Costing screen it never meant to leave.
           */
          ...strippedCosting(values, costingMasters, pouchTypesOnThisQuotation),
          saveAsCustomer: customerMode === 'new',
          customerId: customerMode === 'existing' ? values.customerId : null,
        } as CreateQuotationInput;

        try {
          const saved = isEdit
            ? await updateQuotation.mutateAsync({ id: id!, input: payload })
            : await createQuotation.mutateAsync(payload);
          toast.success(`Quotation ${saved.number} saved`);
          setPreviewId(saved.id);
          setReviewing(intent === 'REVIEW' ? saved : null);
        } catch (cause) {
          toast.error(cause instanceof ApiClientError ? cause.message : 'Could not save.');
        }
      },
      /*
       * The half that was missing. `handleSubmit` swallows a failed validation
       * silently, which is right for a form on one page and wrong for a wizard:
       * the field it is objecting to may be two steps back and entirely off
       * screen.
       */
      (invalid) => {
        const first = Object.keys(invalid)[0];
        if (first === undefined) return;

        const target = stepOf(first);
        const message =
          (invalid as Record<string, { message?: string } | undefined>)[first]?.message ??
          'Something on an earlier step needs fixing';

        if (target !== step) {
          setStep(target);
          toast.error(`${message} — taken back to ${STEPS[target]?.label ?? 'that step'}`);
          return;
        }
        toast.error(message);
      },
    )();
  }

  if (isEdit && loadingExisting) return <LoadingState label="Loading quotation…" />;

  const busy = createQuotation.isPending || updateQuotation.isPending;
  const customers = customerPage?.items ?? [];

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:py-8">
      <header className="mb-6 flex flex-col gap-4">
        <div>
          <button
            type="button"
            onClick={() => navigate('/quotations')}
            className="text-ink-500 hover:text-ink-800 mb-1 inline-flex items-center gap-1 text-sm"
          >
            <ArrowLeft className="size-4" />
            Quotations
          </button>
          <h1 className="text-ink-900 text-xl font-bold sm:text-2xl">
            {isEdit ? `Quotation ${existing?.number ?? ''}` : 'New quotation'}
          </h1>
          {!isEdit && nextNumber ? (
            <p className="text-ink-500 mt-0.5 text-sm">Will be number {nextNumber.number}</p>
          ) : null}
        </div>

        <div className="border-ink-200 rounded-[var(--radius-lg)] border bg-white p-4 shadow-[var(--shadow-card)]">
          <StepIndicator steps={STEPS} current={step} furthest={furthest} onGoTo={setStep} />
        </div>
      </header>

      <form onSubmit={(event) => event.preventDefault()} className="flex flex-col gap-5">
        {step === 0 ? (
          <FieldSection title="Who is this for?">
            {/* FieldSection stacks its children, so the grid has to be here. */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
              <div className="flex flex-wrap gap-2 sm:col-span-12">
                {(
                  [
                    ['existing', 'Existing company', Building2],
                    ['new', 'New company', UserPlus],
                  ] as const
                ).map(([mode, label, Icon]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => {
                      if (mode === customerMode) return;
                      setCustomerMode(mode);
                      clearCustomerFields();
                    }}
                    className={cn(
                      'focus-visible:ring-brand-500 inline-flex items-center gap-2 rounded-[var(--radius-md)] border px-3.5 py-2 text-sm font-medium transition focus-visible:ring-2 focus-visible:outline-none',
                      customerMode === mode
                        ? 'border-brand-500 bg-brand-50 text-brand-700'
                        : 'border-ink-200 text-ink-600 hover:bg-ink-50 bg-white',
                    )}
                  >
                    <Icon className="size-4" />
                    {label}
                  </button>
                ))}
              </div>

              {/* Half the row. A company name is a line of text, not a
                  paragraph, and at seven columns the box ran most of the way
                  across the step with nothing in it — but the jobs below now
                  take a row of their own, so six is what is left to share. */}
              <div className="sm:col-span-6">
                {customerMode === 'existing' ? (
                  <>
                    <Field
                      label="Company"
                      htmlFor="customerName"
                      error={formState.errors.customerName?.message}
                    >
                      <Combobox
                        id="customerName"
                        options={customers.map((customer) => customer.companyName)}
                        registration={register('customerName')}
                        value={watched.customerName ?? ''}
                        invalid={Boolean(formState.errors.customerName)}
                        placeholder="Search company…"
                        /*
                         * The list is already what the server matched. Filtering
                         * it again by company name here would discard anything
                         * the API found another way.
                         */
                        filterLocally={false}
                        onPick={(name) => {
                          /* A deliberate choice, so the prefill may run. */
                          pickedByHand.current = true;
                          setValue('customerName', name, { shouldValidate: true });
                          // The name is what the office types; the link to the
                          // customer record follows from it.
                          setValue(
                            'customerId',
                            customers.find((customer) => customer.companyName === name)?.id ?? null,
                          );
                        }}
                      />
                    </Field>
                  </>
                ) : (
                  <Field
                    label="Company name"
                    htmlFor="customerName"
                    error={formState.errors.customerName?.message}
                  >
                    <Input
                      id="customerName"
                      invalid={Boolean(formState.errors.customerName)}
                      {...register('customerName')}
                    />
                  </Field>
                )}
              </div>

              {/*
                What the whole document is for.

                The jobs below name each line, which answers what a LINE is
                and not what the quotation is: four lines across a product
                range are one proposal, and the customer knows it by the range.
                Optional, and the printed document leaves the line out rather
                than inventing one from the first job's name.
              */}
              <div className="sm:col-span-6">
                <Field
                  label="Quotation title"
                  htmlFor="title"
                  hint="Printed on the quotation — leave blank to leave it off"
                >
                  <Input
                    id="title"
                    autoComplete="off"
                    placeholder="e.g. Green Peas Packaging Range"
                    {...register('title')}
                  />
                </Field>
              </div>

              {/*
                What the enquiry is for, asked beside the company it is for.

                This is the first thing the office knows, and it is usually
                more than one thing: an enquiry arrives as "the 200gm, the
                500gm and the 1kg for Amol Foods" — a company and three designs
                in one breath. So it is answered here rather than two steps
                later, where the question only came up once the costing did.

                Each job added here IS a line of the quotation — the very lines
                the Jobs step prices, which is why that step no longer asks for
                a name of its own. See `JobPicker`.
              */}
              <div className="sm:col-span-12">
                <Field
                  label="Jobs on this quotation"
                  htmlFor="addJob"
                  hint={
                    customerJobs.length > 0
                      ? 'Pick the designs the works already prints, or type new ones'
                      : 'A new company, so every design here is a new one'
                  }
                >
                  <JobPicker
                    jobs={customerJobs}
                    lines={jobLines}
                    errorFor={(index) => formState.errors.items?.[index]?.jobName?.message}
                    onPickSaved={addSavedJob}
                    onAddNew={addNewJob}
                    onRename={renameJob}
                    onRemove={(index) => items.remove(index)}
                  />
                </Field>
              </div>

              {/*
                Where the work came from.
                
                Two questions the office is asked and has been answering from
                memory: who enquired, and how they got in touch. Beside
                "Referred by" rather than instead of it — the person who asked
                and the person who sent them are often not the same.
              */}
              <div className="sm:col-span-4">
                <Field label="Enquiry from" htmlFor="enquiryFrom" hint="Who asked">
                  <Input
                    id="enquiryFrom"
                    autoComplete="off"
                    placeholder="e.g. Dipak Gunjal"
                    {...register('enquiryFrom')}
                  />
                </Field>
              </div>

              {/* Four of twelve, not two. At two the placeholder was cut off
                  mid-word — "— not recorde" — and a box that clips its own
                  default reads as broken before anybody has touched it. */}
              <div className="sm:col-span-4">
                {/* "Enquiry Source" is the client's own name for it, and the
                    one the works uses out loud. "Generated through" was ours. */}
                <Field label="Enquiry source" htmlFor="generatedThrough" hint="How it reached us">
                  {/* "— Choose —" is the empty string in the DOM, and the
                      schema's channel enum refuses that — saving with nothing
                      chosen failed with "Invalid option". Unanswered is null. */}
                  <Select
                    id="generatedThrough"
                    {...register('generatedThrough', {
                      setValueAs: (value: unknown) => (value === '' ? null : value),
                    })}
                  >
                    {/* Nothing chosen is a real answer here: a quotation whose
                        channel nobody recorded should not claim one. Worded the
                        same as the pouch type's, so the two unanswered boxes on
                        this wizard read alike. */}
                    <option value="">— Choose —</option>
                    {ENQUIRY_CHANNELS.map((channel) => (
                      <option key={channel} value={channel}>
                        {ENQUIRY_CHANNEL_LABELS[channel]}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>

              {/*
                The date the quotation is written for, which is today unless
                somebody says otherwise.

                It is not only what gets printed: everything is costed on the
                rates and overheads in force that day, so an older job entered
                now is priced as it would have been then rather than at
                today's film prices.
              */}
              <div className="sm:col-span-4">
                <Field
                  label="Date"
                  htmlFor="date"
                  hint="Rates and overheads of this day are what price it"
                  error={formState.errors.date?.message}
                >
                  <Input id="date" type="date" {...register('date')} />
                </Field>
              </div>

              {/*
                Who sent this enquiry the works' way.

                Recorded and nothing else: it is not printed on the quotation
                and not emailed, which is why the hint says so on the screen
                rather than leaving somebody to find out by sending one.

                It belongs to the QUOTATION rather than to the customer, so it
                survives switching between an existing company and a new one —
                which is why it is not in `clearCustomerFields`. Two enquiries
                from one company can come through different people.
              */}
              <div className="sm:col-span-6">
                <Field
                  label="Referred by"
                  htmlFor="referredBy"
                  hint="Kept on the record only — not printed or emailed"
                >
                  <Input
                    id="referredBy"
                    placeholder="Who sent this enquiry"
                    {...register('referredBy')}
                  />
                </Field>
              </div>
            </div>
          </FieldSection>
        ) : null}

        {step === 1 ? (
          <FieldSection
            title="Where it goes"
            description={
              customerMode === 'existing'
                ? 'Filled in from the customer list. Corrections apply to this quotation only — edit the customer to change their record.'
                : 'Typed once — the company joins the customer list when this saves.'
            }
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
              {/* The address is the one genuinely long field here; everything
                  else is a phone number or a code, and a box the width of the
                  page invites the eye to expect far more than it should. */}
              <div className="sm:col-span-8">
                <Field label="Address" htmlFor="addressLine1">
                  <Input id="addressLine1" {...register('addressLine1')} />
                </Field>
              </div>
              <div className="sm:col-span-4">
                <Field label="City" htmlFor="addressLine2">
                  <Input id="addressLine2" {...register('addressLine2')} />
                </Field>
              </div>
              <div className="sm:col-span-4">
                <Field label="District" htmlFor="addressLine3">
                  <Input id="addressLine3" {...register('addressLine3')} />
                </Field>
              </div>
              <div className="sm:col-span-3">
                <Field label="Mobile" htmlFor="mobile" error={formState.errors.mobile?.message}>
                  <Input id="mobile" inputMode="tel" {...register('mobile')} />
                </Field>
              </div>
              <div className="sm:col-span-5">
                <Field label="Email" htmlFor="email" error={formState.errors.email?.message}>
                  <Input id="email" type="email" {...register('email')} />
                </Field>
              </div>
              <div className="sm:col-span-8">
                {/*
                  Verify is offered here too, not only on the customer screen.
                  A new company is created from this form, and asking the office
                  to go and add them properly somewhere else first is how a
                  quotation ends up addressed to a name nobody checked.
                */}
                <GstinField
                  registration={register('gstNumber')}
                  value={(watched.gstNumber as string | undefined) ?? ''}
                  error={formState.errors.gstNumber?.message}
                  onApply={(lookup) => {
                    const set = (
                      field: 'customerName' | 'addressLine1' | 'addressLine2' | 'addressLine3',
                      value: string | null,
                    ) => {
                      // An empty answer from the registry is not a correction —
                      // never blank something the office already typed.
                      if (value)
                        setValue(field, value, { shouldDirty: true, shouldValidate: true });
                    };
                    /*
                     * The company name is only taken for a new company. On an
                     * existing one it is the link to their customer record, and
                     * rewriting it would quietly point the quotation at a name
                     * that no longer matches anything in the list.
                     */
                    if (customerMode === 'new') {
                      // Trade name first — see the customer form. A
                      // proprietorship's legal name is a person's name.
                      set('customerName', lookup.tradeName ?? lookup.legalName);
                    }
                    set('addressLine1', lookup.address);
                    set('addressLine2', lookup.city);
                    set('addressLine3', lookup.district);
                    toast.success('Filled in from the GST registry');
                  }}
                />
              </div>
            </div>
          </FieldSection>
        ) : null}

        {step === 2 ? (
          <div className="flex flex-col gap-5">
            {items.fields.length === 0 ? (
              <div className="border-ink-200 rounded-[var(--radius-lg)] border border-dashed bg-white p-6 text-center">
                <p className="text-ink-600 text-sm">
                  No jobs on this quotation yet. They are chosen on the Customer step.
                </p>
              </div>
            ) : null}

            {items.fields.map((field, index) => (
              <JobCard
                key={field.id}
                index={index}
                control={control}
                register={register}
                setValue={setValue}
                getValues={getValues}
                films={films}
                materials={materials ?? []}
                isEdit={isEdit}
                customerName={watched.customerName ?? ''}
                quotationNumber={existing?.number ?? null}
                item={watched.items?.[index] as Partial<ItemValues> | undefined}
                /* The customer's designs, for a line sharing an existing
                   set, and the other lines on this document for one sharing
                   with a job on the same page. */
                customerJobs={customerJobs}
                siblingJobs={jobLines
                  .map((line, position) => ({ position, name: line.jobName }))
                  .filter((line) => line.position !== index && line.name.trim() !== '')}
                cost={costed[index]}
                errors={formState.errors.items?.[index] as JobErrors | undefined}
                canRemove={items.fields.length > 1}
                onRemove={() => items.remove(index)}
                onDuplicate={() => duplicateJob(index)}
                fieldId={field.id}
                takenRepeats={repeatsTaken.current}
                costingOverrides={{
                  marginPercent: numOrNull(watched.marginPercent),
                  transportPerKg: numOrNull(watched.transportPerKg),
                  pouchMakingPerKg: numOrNull(watched.pouchMakingPerKg),
                  wastagePercent: numOrNull(watched.wastagePercent),
                  /*
                    The quotation's own date, which is what everything else on
                    this page is already read at — the film rates above, the
                    works' four figures below.

                    Without it the job card costed on TODAY: today's wages,
                    today's power, today's wastage and today's pouch-making
                    bands, against film rates from the day the quotation was
                    written. Opening a document from last week showed a rate
                    the server would never have stored, and the costing
                    section's own figures disagreed with the costing beside
                    them — which is the other half of what made ticking that
                    section reprice a saved line.
                  */
                  onDate: pricingDate,
                }}
                selectedQuantity={selectedQuantity}
                onSelectQuantity={(position) =>
                  setValue('selectedQuantity', position as never, { shouldDirty: true })
                }
              />
            ))}

            {/*
              Four figures the works varies job to job, folded away.

              Held on the Costing screen as the works' own, and overridden here
              when a job is not the ordinary case — the client's own sheets set
              them by hand, with margins of 5%, 9% and 10% across seven
              quotations and nothing charged for pouch making on the two sold as
              reels. That is the rare job, so four empty boxes stood above every
              ordinary one.

              **Below the jobs**, not above them. It is the last thing read
              rather than the first thing walked past: the office came here to
              price a job, and the works' own figures are already right for it.
              See `CostingOverrides`.
            */}
            <CostingOverrides
              register={register}
              setValue={setValue}
              values={{
                marginPercent: watched.marginPercent,
                transportPerKg: watched.transportPerKg,
                pouchMakingPerKg: watched.pouchMakingPerKg,
                wastagePercent: watched.wastagePercent,
              }}
              masters={costingMasters}
              pouchTypes={pouchTypesOnThisQuotation}
            />

            {/*
              Another job is another job on the enquiry, so it is added where
              the rest of them were — beside the company, on the first step.
              This button goes there rather than appending a nameless line here
              that only that step can name.
            */}
            <div>
              <Button variant="secondary" onClick={() => setStep(0)}>
                <Plus className="size-4" />
                Add another job
              </Button>
              <p className="text-ink-400 mt-2 text-sm">
                Jobs are chosen on the Customer step, beside the company.
              </p>
              {typeof formState.errors.items?.message === 'string' ? (
                <p className="text-danger-600 mt-2 text-sm">{formState.errors.items.message}</p>
              ) : null}
            </div>
          </div>
        ) : null}

        {/*
          There is no terms step. The terms were the same six lines on every
          quotation this works has ever sent, and a seven-row textarea asking to
          confirm them was a step the office had to walk past to reach the
          totals. They are the company's standard set now, printed from the
          schema, and the date is simply today.
        */}
        {step === 3 ? (
          <ReviewStep
            items={(watched.items ?? []) as Partial<ItemValues>[]}
            costed={costed}
            tierTotals={tierTotals}
            gstPercent={settings?.gstPercent ?? 18}
            register={register}
            selectedQuantity={selectedQuantity}
          />
        ) : null}

        <div className="border-ink-200 flex flex-wrap items-center justify-between gap-3 border-t pt-5">
          <Button variant="ghost" onClick={goBack} disabled={step === 0 || busy}>
            <ArrowLeft className="size-4" />
            Back
          </Button>

          {step < STEPS.length - 1 ? (
            <Button onClick={() => void goNext()} disabled={busy}>
              Next
              <ArrowRight className="size-4" />
            </Button>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => void save('CLOSE')} loading={busy}>
                Save as draft
              </Button>
              <Button onClick={() => void save('REVIEW')} loading={busy}>
                <Check className="size-4" />
                Save and send
              </Button>
            </div>
          )}
        </div>
      </form>

      {/*
       * The saved quotation, exactly as it prints, with Send on it.
       *
       * `onSend` is passed only when the office asked to send — pressing Save
       * as draft opens the same preview without it, because offering Send there
       * would make "draft" and "send" the same button with different wording.
       */}
      <QuotationPreview
        id={previewId}
        onSend={
          reviewing
            ? () => {
                /*
                 * The preview closes before the dialog opens, matching the list.
                 * `Modal` installs its own Escape handler and focus trap, so two
                 * at once fight over both — Escape would dismiss whichever
                 * bound last rather than the one on top.
                 */
                setPreviewId(null);
                setSending(reviewing);
              }
            : undefined
        }
        onClose={() => {
          setPreviewId(null);
          setReviewing(null);
          navigate('/quotations');
        }}
      />

      {/*
       * Who it goes to, asked after the document has been looked at rather than
       * before. The dialog owns the actual send; this screen never sends.
       *
       * Closing it leaves for the list either way. The quotation is saved by
       * this point, so staying on a wizard whose work is already recorded would
       * invite a second save of the same document.
       */}
      <SendQuotationModal
        quotation={sending}
        onClose={() => {
          setSending(null);
          setReviewing(null);
          navigate('/quotations');
        }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ pieces */

type JobErrors = Record<string, { message?: string } | undefined>;

function JobCard({
  index,
  control,
  register,
  setValue,
  getValues,
  films,
  materials,
  isEdit,
  customerName,
  quotationNumber,
  item,
  customerJobs,
  siblingJobs,
  cost,
  errors,
  canRemove,
  onRemove,
  onDuplicate,
  fieldId,
  takenRepeats,
  costingOverrides,
  selectedQuantity,
  onSelectQuantity,
}: {
  index: number;
  control: Control<CreateQuotationFormValues>;
  register: UseFormRegister<CreateQuotationFormValues>;
  setValue: UseFormSetValue<CreateQuotationFormValues>;
  getValues: UseFormGetValues<CreateQuotationFormValues>;
  films: Film[];
  /** The full rate catalogue — the costing panel needs inks and solvents too. */
  materials: Material[];
  /**
   * Whether this is an existing quotation.
   *
   * Only so a NEW line can be seeded with the four process colours. An existing
   * one is left exactly as it was stored, colours or none.
   */
  isEdit: boolean;
  /** Only for naming the downloaded costing sheet. */
  customerName: string;
  quotationNumber: number | null;
  item: Partial<ItemValues> | undefined;
  /** The customer's designs on record, for naming a shared set. */
  customerJobs: CustomerJob[];
  /** The other named lines of this quotation, by position. */
  siblingJobs: { position: number; name: string }[];
  cost: ItemCosting | undefined;
  errors: JobErrors | undefined;
  canRemove: boolean;
  onRemove: () => void;
  onDuplicate: () => void;
  /** This line's stable id, which survives the card being unmounted. */
  fieldId: string;
  /** The lines whose repeats the office has taken over. See the page. */
  takenRepeats: Set<string>;
  /** Quotation-wide costing the office has overridden; blank follows the works'. */
  costingOverrides: RateCostingOverrides;
  /** Quotation-wide: which quantity the customer is quoted, 1-based. */
  selectedQuantity: number;
  onSelectQuantity: (position: number) => void;
}) {
  const jobKind = (item?.jobKind ?? 'POUCH') as 'POUCH' | 'ROLL';
  const pouchType = (item?.pouchType || null) as PouchType | null;

  /*
   * Whether the office has taken the repeats over.
   *
   * Not in the form, because it is about how this screen is being used and
   * not about the quotation: a saved document records the repeats it was
   * priced with, and nothing about who typed them.
   *
   * Kept in the page's own set as well as here, because **the card does not
   * live as long as the decision does**. Leaving the Jobs step unmounts it,
   * and when it came back the suggestion wrote over a typed ups of 4 with
   * its own 2 — a different cylinder at a different price, changed by
   * pressing Next.
   *
   * It starts taken for a line that already carries a repeat on an existing
   * quotation. Those figures are what the document was priced with; working
   * them out again from the size on screen would reprice a quotation by
   * opening it. A line added to that same quotation still gets its
   * suggestion, because it has no repeat yet to respect.
   */
  const [repeatsTaken, setRepeatsTakenHere] = useState(
    () => takenRepeats.has(fieldId) || (isEdit && num(item?.repeatWidth) > 0),
  );

  /** Remembers the decision past this card's own lifetime. */
  const setRepeatsTaken = (taken: boolean) => {
    if (taken) takenRepeats.add(fieldId);
    else takenRepeats.delete(fieldId);
    setRepeatsTakenHere(taken);
  };

  /** The inks the works can price, and what a colour chip costs from them. */
  const inkOptions = useMemo(
    () =>
      materials
        .filter((material) => material.category === 'INK')
        .map((material) => ({
          id: material.id,
          name: material.name,
          inkKind: material.inkKind,
          laydownGsm: material.laydownGsm,
          solidsPercent: material.solidsPercent,
          currentRate: material.currentRate,
        })),
    [materials],
  );

  const processPalette = useMemo(() => defaultJobColours(inkOptions), [inkOptions]);
  const special = useMemo(() => specialColourFrom(inkOptions), [inkOptions]);
  const colours = useMemo(() => (item?.colours ?? []) as JobColour[], [item?.colours]);

  /*
   * A NEW line starts with the four process colours, once the rates list has
   * arrived to price them from.
   *
   * Only a new one. A quotation written before colours were chosen at all has
   * none stored, and seeding it on open would silently reprice a document that
   * has already gone to a customer — it would move off the works' blended ink
   * rate and onto whatever its inks cost today. Those keep the method they were
   * priced with until somebody chooses colours deliberately.
   */
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || isEdit) return;
    /*
     * The live colours, not the `item` prop.
     *
     * The prop comes off `watch()` and lags a render behind a card that has
     * only just been mounted — so a line inserted WITH colours already on it
     * looked empty for exactly one render, and this effect seeded the four
     * process colours straight over them. Duplicating a six-colour job gave a
     * four-colour copy, two cylinders and two stations short, with nothing on
     * screen to say what had happened.
     */
    const live = (getValues(`items.${index}.colours`) ?? []) as unknown[];
    if (live.length > 0 || colours.length > 0 || processPalette.length === 0) return;
    seeded.current = true;
    setValue(`items.${index}.colours`, processPalette as never, { shouldDirty: false });
    setNumber(setValue, `items.${index}.cylinderCount`, processPalette.length);
  }, [isEdit, colours.length, processPalette, index, setValue, getValues]);

  /*
   * The colour strip and the Cylinders box are one fact told twice, so they move
   * together in BOTH directions.
   *
   * Taking a colour off drops a cylinder. Typing 7 fills the four process
   * colours first and then adds three specials — the order the works fills a
   * press in — because a station carrying something nobody has named yet is
   * exactly what a special is, and it is what the office means when they type a
   * bigger number than the colours they have listed.
   */
  const setColours = (next: JobColour[]) => {
    setValue(`items.${index}.colours`, next as never, { shouldDirty: true });
    setNumber(setValue, `items.${index}.cylinderCount`, next.length);
  };

  /*
   * A clear film pulls a white onto the press.
   *
   * Printing on natural film without a white behind it gives a washed-out pack,
   * so the works always runs one — it takes a station and a cylinder like any
   * other colour. It used to be remembered or not, because the rate master
   * carried milky and natural as a single row and the question never appeared
   * on screen.
   *
   * Added once and then left alone. Taking it off is the office's decision —
   * this is not a rule that fights them — so the ref remembers that it has
   * offered, rather than putting it back on the next keystroke.
   */
  const whiteOffered = useRef(false);
  const plyNames = (item?.layers ?? []).map(
    (layer) => films.find((film) => film.id === layer?.materialId)?.name ?? null,
  );
  const wantsWhite = needsWhiteBase(plyNames);

  useEffect(() => {
    if (!wantsWhite || whiteOffered.current || !special) return;
    if (
      colours.some((colour) => colour.name.trim().toLowerCase() === WHITE_BASE_NAME.toLowerCase())
    )
      return;
    whiteOffered.current = true;
    const next = [...colours, { ...special, name: WHITE_BASE_NAME }];
    setValue(`items.${index}.colours`, next as never, { shouldDirty: true });

    /*
     * The cylinder count follows only if it was already following.
     *
     * Colours and cylinders normally move together, and that is right when the
     * office is clicking colours. This addition is not something they clicked —
     * so on a line where they typed 6 cylinders without listing any colours,
     * taking the count to 1 would quietly throw away their own figure. It grows
     * by one where the two were in step, and is left alone where they were not.
     */
    if (num(item?.cylinderCount) === colours.length) {
      setNumber(setValue, `items.${index}.cylinderCount`, next.length);
    }
  }, [wantsWhite, colours, special, index, setValue, item?.cylinderCount]);

  const setCylinderCount = (count: number) => {
    const next = resizeColours(colours, count, special, processPalette);
    setValue(`items.${index}.colours`, next as never, { shouldDirty: true });
    /* Resizing floors at one, so the box is corrected to what actually applies
       rather than left showing a figure nothing was done with. */
    if (next.length !== count) setNumber(setValue, `items.${index}.cylinderCount`, next.length);
  };

  /** False on a repeat order, whose cylinders already exist. */
  const charged = item?.chargeCylinders !== false;

  /*
   * How many of this line's cylinders somebody else is paying for, and who.
   *
   * The source only has a question to answer once there is a count: see the
   * block that draws it, and the schema, which clears the source when the
   * count goes back to nought so a stale answer cannot be printed.
   */
  const sharedCount = num(item?.sharedCylinders);
  const sharedFrom = (item?.sharedCylindersFrom ?? 'THIS_QUOTATION') as SharedCylinderSource;

  /*
   * The film the cylinder actually carries — the pouch plus any gusset.
   *
   * Read from the costed geometry rather than recomputed, so the suggestion and
   * the cylinder size it produces cannot disagree.
   */
  const filmWidthMm = cost?.geometry.filmWidthMm ?? 0;
  const filmHeightMm = cost?.geometry.filmHeightMm ?? 0;

  /*
   * The line, as the costing engine needs to see it.
   *
   * Every figure is read from what has already been costed rather than
   * recomputed here, so the suggested rate and the geometry above it cannot
   * disagree — the film width is the pouch plus its gussets, and the
   * quantities are in kilograms whichever way the line is being priced.
   */
  const costingLine: RateCostingLine = useMemo(
    () => ({
      layers: (item?.layers ?? [])
        .map((layer) => {
          const film = films.find((candidate) => candidate.id === layer?.materialId);
          return {
            name: film?.name ?? 'Ply',
            micron: num(layer?.micron),
            density: film?.density ?? 0,
            ratePerKg: num(layer?.rateOverride) || film?.currentRate || 0,
          };
        })
        .filter((layer) => layer.micron > 0 && layer.density > 0),
      filmWidthMm,
      filmHeightMm,
      ups: Math.max(1, num(item?.repeatWidth) || 1),
      /* One cylinder per colour, which is what the line is charged for. */
      colourCount: Math.max(1, num(item?.cylinderCount) || 1),
      /*
       * The inks this line prints, which price the ink and nothing else — the
       * stations and the cylinders come off the count above, because a station
       * can be occupied by an ink nobody costed.
       */
      colours,
      makesPouches: jobKind !== 'ROLL',
      /* The two ticks choose the making band: plain, gusset, gusset with
         handle. A roll is made into nothing and pays none of them. */
      isGazette: jobKind !== 'ROLL' && item?.isGazette === true,
      hasDPunch: jobKind !== 'ROLL' && item?.hasDPunch === true,
      /* The style decides what the zipper costs, and the FINISHED width is what
         it crosses — the film width includes the side gussets. */
      pouchType: jobKind === 'ROLL' ? null : pouchType,
      pouchWidthMm: num(item?.widthMm),
      quantitiesKg: (cost?.quantities ?? []).map((quantity) => quantity?.quantityKg ?? 0),
      /* The document's own count, so the suggestion and the line agree. */
      piecesPerKg: cost?.geometry.pouchesPerKg ?? 0,
    }),
    [item, films, filmWidthMm, filmHeightMm, jobKind, pouchType, colours, cost],
  );

  /*
   * Costed once, here, and handed to both the panel that suggests a rate and
   * the rows that report what the typed one earns. Two computations would let
   * the same screen disagree with itself about the same job.
   */
  const costing = useRateCosting(costingLine, materials, costingOverrides);

  /*
   * What the engraver can cut, as the works has it on this quotation's date.
   *
   * Read from the same dated settings the costing uses, so the limits the
   * screen warns against are the ones the document was priced under.
   */
  const cylinderLimits = limitsFrom(costing.settings);

  /** Which row's working is open, if any. */
  const [working, setWorking] = useState<number | null>(null);

  /*
   * The rate follows the costing.
   *
   * Not a suggestion offered beside the box — the box itself. It is what the
   * job costs plus the works' margin, so when the film, the colours or the
   * quantity change, the price changes with them and nobody has to notice and
   * accept it. A rate worked out for a 60µ poly sitting on a 110µ one is not a
   * decision anybody made; it is a number nobody updated.
   *
   * Typing still holds. The write only happens when the COMPUTED figure moves,
   * so a rate keyed in by hand stays until something that changes the cost is
   * touched — and that is also what stops this looping, since writing the rate
   * re-renders the card.
   */
  const lastComputed = useRef<Record<number, number>>({});
  /*
   * A rate that was SAVED is a decision, and opening the document is not
   * changing one.
   *
   * The first costing of a line always differs from the nothing recorded
   * above, so on an existing quotation it wrote straight over the figure the
   * office had agreed: ₹335 on the record, ₹365.01 in the box a moment after
   * the page drew, and a save of anything else — a phone number, a date —
   * would have carried the new price with it.
   *
   * So the first run on a line that already has a rate records the computed
   * figure and writes nothing. Everything after behaves as before: touch the
   * film, the colours or the quantity and the price follows.
   */
  const settled = useRef<Record<number, boolean>>({});

  useEffect(() => {
    costing.results.forEach((result, position) => {
      if (!result) return;

      const next = round(result.ratePerKg, 2);
      if (lastComputed.current[position] === next) return;

      const saved = num(item?.quantities?.[position]?.ratePerKg);
      if (!settled.current[position]) {
        settled.current[position] = true;
        if (saved > 0) {
          /* Loaded with a price somebody agreed. Note what it would cost now,
             and leave the box alone. */
          lastComputed.current[position] = next;
          return;
        }
      }

      lastComputed.current[position] = next;
      setNumber(setValue, `items.${index}.quantities.${position}.ratePerKg`, next);
    });
  }, [costing.results, index, setValue, item?.quantities]);

  /**
   * Fill the repeats in as the size is typed, until the office says otherwise.
   *
   * The circumference is the design's height times the repeat, so the repeat is
   * what decides whether the job lands on a cylinder the works owns. Left at 1,
   * a 250mm pouch asks for a 250mm cylinder — below anything in the racks — and
   * the cylinder cost that follows is wrong by whatever the real one would be.
   *
   * Only for a design being charged for. A repeat order's cylinders exist, and
   * their size is a fact about what was engraved rather than something to work
   * out again from the size on screen.
   */
  useEffect(() => {
    if (repeatsTaken || !charged) return;
    if (filmWidthMm <= 0 || filmHeightMm <= 0) return;

    const width = suggestRepeatWidth(filmWidthMm, costing.settings?.cylinderMountingMm);
    const height = suggestRepeatHeight(filmHeightMm);

    /*
     * Compared before writing, and that comparison is what stops this looping.
     *
     * The effect depends on `item`, which its own `setValue` changes — so it
     * runs again after every write. Writing only on a difference means the
     * second run is a no-op and it settles, where writing unconditionally would
     * not. Written as strings, matching every other number the form holds while
     * it is being typed; the schema coerces on submit.
     */
    if (num(item?.repeatWidth) !== width) {
      setValue(`items.${index}.repeatWidth`, String(width) as never, { shouldDirty: true });
    }
    if (num(item?.repeatHeight) !== height) {
      setValue(`items.${index}.repeatHeight`, String(height) as never, { shouldDirty: true });
    }
  }, [filmWidthMm, filmHeightMm, repeatsTaken, charged, index, setValue, item]);

  /**
   * The customer turned up with the set, so there is nothing to cut.
   *
   * Its own answer rather than a second meaning for `chargeCylinders`. Both
   * charge nothing, and the office needs to be able to say which: a repeat is a
   * set the works engraved and still holds, and this is a set that was never
   * the works' to make. Marking one as the other made the quotation claim a
   * shelf here holds cylinders nobody at the works has seen.
   */
  const ownedByCustomer = item?.customerCylinders === true;

  /*
   * Whether this line is a repeat of a design the works already engraved.
   *
   * Keyed on `chargeCylinders`, not on whether the line has a job id. Those
   * were the same thing until the wizard began saving new designs as the office
   * steps past them — after which a brand-new design acquires an id
   * immediately, and keying on that silently stopped charging for the very
   * cylinders it had just been decided needed cutting.
   *
   * Picking a saved job sets it false: that design's cylinders are already in
   * the works. A new design leaves it true, whoever is ordering and whether or
   * not it has been recorded yet — unless the customer is bringing the set,
   * which is the line above and not this one.
   */
  const fromSavedJob = !ownedByCustomer && item?.chargeCylinders === false;

  /**
   * Says whose cylinders these are, and keeps the two fields agreeing.
   *
   * The schema settles the same thing on the way in — a request that says the
   * customer brought the set cannot also charge for cutting it — but the screen
   * writes both so the live costing beside it is right before anything is
   * saved.
   */
  function setOwnedByCustomer(own: boolean) {
    setValue(`items.${index}.customerCylinders`, own, { shouldDirty: true });
    setValue(`items.${index}.chargeCylinders`, !own, { shouldDirty: true });
  }

  return (
    <section className="border-ink-200 rounded-[var(--radius-lg)] border bg-white p-4 shadow-[var(--shadow-card)] sm:p-5">
      <div className="mb-4 flex items-start justify-between gap-3">
        {/*
          The job's own name is the heading, not a box to type it in.

          It is chosen on the Customer step along with every other job on the
          quotation, and this card is where that job gets priced. A line whose
          name was refused says so here, because the only place to put it right
          is back on that step.
        */}
        <div className="min-w-0">
          <p className="text-ink-400 text-xs font-semibold tracking-wide uppercase">
            Job {index + 1}
          </p>
          <h2 className="text-ink-900 truncate text-base font-semibold">
            {item?.jobName?.trim() ? item.jobName : <span className="text-ink-400">Unnamed</span>}
          </h2>
          {errors?.jobName?.message ? (
            <p className="text-danger-600 mt-0.5 text-sm">
              {errors.jobName.message} — name it on the Customer step
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {/*
            Beside the bin rather than at the foot of the card: this is the
            card you are looking at when you realise you want another like it,
            and the copy lands directly underneath.
          */}
          <IconButton
            onClick={onDuplicate}
            aria-label={`Duplicate job ${index + 1}`}
            title="Copy this job, with everything filled in"
          >
            <Copy className="size-4" />
          </IconButton>
          {canRemove ? (
            <IconButton tone="danger" onClick={onRemove} aria-label={`Remove job ${index + 1}`}>
              <Trash2 className="size-4" />
            </IconButton>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-12">
        {/*
          Which jobs the quotation is for is settled on the Customer step, and
          this step prices them.

          It used to ask again here — a saved-job dropdown and a name box, both
          writing the same two fields the first step had already written. One
          question asked in two places is a question that can be answered two
          ways, and the answer that counted was whichever was typed last.
        */}
        <div className="sm:col-span-3">
          <Field
            label="Width"
            htmlFor={`items.${index}.widthMm`}
            hint="mm"
            /*
              The works' own refusal, not the schema's. A pouch wider than the
              widest cylinder face less its mounting cannot be printed however
              many lanes it is run at — a fact nobody could see until the
              engraver turned the job down. The typed error wins where there is
              one: a blank box is a worse problem than a big one.
            */
            error={errors?.widthMm?.message ?? cylinderWarning(cost, 'actualWidth', cylinderLimits)}
          >
            <NumberInput
              id={`items.${index}.widthMm`}
              invalid={Boolean(errors?.widthMm)}
              {...register(`items.${index}.widthMm`)}
            />
          </Field>
        </div>
        <div className="sm:col-span-3">
          <Field
            label="Height"
            htmlFor={`items.${index}.heightMm`}
            hint="mm"
            /* Taller than the biggest cylinder goes round: not one repeat
               fits, and no number of repeats makes it smaller. */
            error={
              errors?.heightMm?.message ?? cylinderWarning(cost, 'actualHeight', cylinderLimits)
            }
          >
            <NumberInput
              id={`items.${index}.heightMm`}
              invalid={Boolean(errors?.heightMm)}
              {...register(`items.${index}.heightMm`)}
            />
          </Field>
        </div>

        {/*
          Type and style are two questions, not one.
          
          They were merged into a single list for a while, which read tidily and
          hid the thing that matters most: a roll is not a pouch at all. It is
          film on a reel, it has no style, and nothing about it is counted in
          pieces. Asking Type first makes that a decision rather than an option
          buried at the bottom of eight.
        */}
        <div className="col-span-1 sm:col-span-3">
          <Field label="Type" htmlFor={`items.${index}.jobKind`}>
            <Select
              id={`items.${index}.jobKind`}
              value={jobKind}
              onChange={(event) => {
                const nextKind = event.target.value as 'POUCH' | 'ROLL';
                setValue(`items.${index}.jobKind`, nextKind as ItemValues['jobKind'], {
                  shouldDirty: true,
                });

                /*
                 * A roll has no style and no gusset — nothing has been
                 * converted. Clearing them here rather than rejecting the
                 * combination means switching Pouch to Roll is not an error the
                 * office has to go and clear; the schema does the same on the
                 * way in, so a request cannot smuggle them back.
                 */
                const nextPouchType = nextKind === 'ROLL' ? null : (pouchType ?? 'STANDUP');
                setValue(`items.${index}.pouchType`, nextPouchType as ItemValues['pouchType'], {
                  shouldDirty: true,
                  shouldValidate: true,
                });
                if (nextKind === 'ROLL') {
                  setValue(`items.${index}.isGazette`, false, { shouldDirty: true });
                }
              }}
            >
              {JOB_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {JOB_KIND_LABELS[kind]}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        {/* Only a pouch has a style. A roll is just film. */}
        {jobKind === 'POUCH' ? (
          <div className="col-span-1 sm:col-span-3">
            <Field
              label="Pouch type"
              htmlFor={`items.${index}.pouchType`}
              error={errors?.pouchType?.message}
            >
              <Select
                id={`items.${index}.pouchType`}
                value={pouchType ?? ''}
                invalid={Boolean(errors?.pouchType)}
                onChange={(event) => {
                  const next = (event.target.value || null) as PouchType | null;
                  /*
                   * Validated only once it has been answered.
                   *
                   * `shouldValidate` on an empty box marks the field in error
                   * the instant the step opens — before anybody has been asked
                   * anything. The style is still required and the submit still
                   * refuses without one; this only stops the form telling the
                   * office off for not having answered yet.
                   */
                  setValue(`items.${index}.pouchType`, next as ItemValues['pouchType'], {
                    shouldDirty: true,
                    shouldValidate: next !== null,
                  });
                }}
              >
                <option value="">— Choose —</option>
                {POUCH_TYPES_OFFERED.map((style) => (
                  <option key={style} value={style}>
                    {POUCH_TYPE_LABELS[style]}
                  </option>
                ))}
                {/*
                  A line saved under a style the works no longer sells keeps it,
                  and keeps it visible. Dropping it from the list would make the
                  box read empty and the next save would silently restyle a
                  quotation somebody already sent.
                */}
                {pouchType && !POUCH_TYPES_OFFERED.includes(pouchType) ? (
                  <option value={pouchType}>{POUCH_TYPE_LABELS[pouchType]} (retired)</option>
                ) : null}
              </Select>
            </Field>
          </div>
        ) : null}

        {pouchType === 'OTHER' ? (
          <div className="col-span-2 sm:col-span-5">
            <Field
              label="Describe it"
              htmlFor={`items.${index}.pouchTypeNote`}
              error={errors?.pouchTypeNote?.message}
            >
              <Input
                id={`items.${index}.pouchTypeNote`}
                {...register(`items.${index}.pouchTypeNote`)}
              />
            </Field>
          </div>
        ) : null}

        {/*
          A gazette gussets at the sides and the base so the pouch stands.
          
          Off by default, because most jobs are flat bags. The three depths are
          film the flat sheet has to carry, so they enlarge the weight — fewer
          pouches to the kilogram — and the cylinder, which prints that film.
          Hidden entirely on a roll: nothing has been converted.
        */}
        {jobKind === 'POUCH' ? (
          <div className="col-span-2 sm:col-span-12">
            <div className="border-ink-200 rounded-[var(--radius-lg)] border bg-white p-4">
              <label className="flex cursor-pointer items-center gap-2.5">
                <input
                  type="checkbox"
                  className="accent-brand-600 size-4 cursor-pointer"
                  checked={item?.isGazette === true}
                  onChange={(event) =>
                    setValue(`items.${index}.isGazette`, event.target.checked, {
                      shouldDirty: true,
                      shouldValidate: true,
                    })
                  }
                />
                <span className="text-ink-800 text-sm font-medium">Gazette pouch</span>
              </label>

              {/*
                Finishing, not style.
                
                D punch used to be an entry in the style list, which made the
                office choose between "D punch" and "Standup" for a pouch that
                is plainly both. The punch is charged — at the works' own rate,
                which replaces the ordinary making charge. The notch is recorded
                and not charged, because the works has no rate for one.
              */}
              <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
                {(
                  [
                    ['hasDPunch', 'D punch', 'Charged at the works’ punch rate'],
                    ['hasVNotch', 'V notch', 'Recorded only — no charge'],
                  ] as const
                ).map(([field, label, hint]) => (
                  <label key={field} className="flex cursor-pointer items-center gap-2.5">
                    <input
                      type="checkbox"
                      className="accent-brand-600 size-4 cursor-pointer"
                      checked={item?.[field] === true}
                      onChange={(event) =>
                        setValue(`items.${index}.${field}`, event.target.checked, {
                          shouldDirty: true,
                          shouldValidate: true,
                        })
                      }
                    />
                    <span className="text-ink-800 text-sm font-medium">{label}</span>
                    <span className="text-ink-400 text-xs">{hint}</span>
                  </label>
                ))}
              </div>

              {item?.isGazette ? (
                <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-12">
                  {(
                    [
                      ['gazetteBottom', 'Bottom gazette'],
                      ['gazetteLeft', 'Left gazette'],
                      ['gazetteRight', 'Right gazette'],
                    ] as const
                  ).map(([field, label]) => (
                    <div key={field} className="sm:col-span-2">
                      <Field
                        label={label}
                        htmlFor={`items.${index}.${field}`}
                        error={errors?.[field]?.message}
                      >
                        <NumberInput
                          id={`items.${index}.${field}`}
                          invalid={Boolean(errors?.[field])}
                          {...register(`items.${index}.${field}`)}
                        />
                      </Field>
                    </div>
                  ))}

                  {/*
                    The film, spelled out. On a gazette the pouch's own
                    dimensions no longer explain the weight or the cylinder, and
                    this is the number that does.
                  */}
                  <div className="col-span-2 sm:col-span-6">
                    <Field label="Film size" htmlFor={`items.${index}.filmSize`}>
                      <ReadOnlyValue
                        value={`${formatNumber(cost?.geometry.filmWidthMm ?? 0)} × ${formatNumber(
                          cost?.geometry.filmHeightMm ?? 0,
                        )}`}
                      />
                    </Field>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        <div className="col-span-2 sm:col-span-12">
          <LayerFields
            control={control}
            register={register}
            setValue={setValue}
            itemIndex={index}
            films={films}
            errors={errors?.layers as never}
          />
        </div>

        {/*
          The colours sit under the structure and above the cylinders, which is
          the order the decisions are made in: what it is made of, what is
          printed on it, and therefore how many cylinders have to be cut.
        */}
        <div className="col-span-2 sm:col-span-12">
          <div className="border-ink-200 rounded-[var(--radius-lg)] border bg-white p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <span className="text-ink-500 flex items-center gap-2 text-xs font-semibold tracking-wide uppercase">
                <Palette className="size-3.5" aria-hidden />
                Colours
              </span>
              {colours.length > 0 ? (
                <span className="text-ink-400 text-xs">Priced colour by colour</span>
              ) : (
                <span className="text-warning-700 text-xs">
                  Priced at the works&rsquo; blended ink
                </span>
              )}
            </div>
            <ColourFields
              colours={colours}
              processPalette={processPalette}
              special={special}
              onChange={setColours}
            />
          </div>
        </div>

        {/*
          A repeat has a set already, so the panel that asks how many to cut is
          replaced by the one that asks which of them to put right.

          Keyed on the line, not on the customer. It used to show this to every
          customer the works had printed for before — on the grounds that their
          cylinders are already here — which is true of their old designs and
          not of the new one they have just rung up about. A customer of ten
          years ordering a new pouch still needs a set engraved, and the panel
          told them in writing that nothing was being charged for it while the
          costing below charged for all six.
        */}
        {fromSavedJob ? (
          <div className="col-span-2 sm:col-span-12">
            <CylinderRepair
              jobId={(item?.jobId as string | null) ?? null}
              on={item?.repairCylinders === true}
              repairs={(item?.repairs ?? []) as QuotationCylinderRepair[]}
              onToggle={(on) =>
                setValue(`items.${index}.repairCylinders`, on, { shouldDirty: true })
              }
              onChange={(next) =>
                setValue(`items.${index}.repairs`, next as never, { shouldDirty: true })
              }
            />
          </div>
        ) : null}

        {/*
          Whose cylinders this line prints from.

          A repeat shows nothing here: that design's set is already in the
          works and the panel above asks which of them needs putting right.
          Everything else gets the question, including a customer of ten years
          with a brand-new design — because the answer is about the design and
          not about how long the works has known the company.
        */}
        {fromSavedJob ? null : (
          <div className="col-span-2 sm:col-span-12">
            <div className="border-ink-200 rounded-[var(--radius-lg)] border bg-white p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <span className="text-ink-500 text-xs font-semibold tracking-wide uppercase">
                  Cylinders
                </span>
                <div className="flex items-center gap-3">
                  {/*
                   * Said out loud, because a box that fills itself in is
                   * otherwise indistinguishable from one somebody already typed
                   * — and the office needs to know whether the figure is theirs
                   * before they trust it. Once they change one, the label goes
                   * and stays gone.
                   */}
                  {ownedByCustomer ? null : repeatsTaken ? (
                    <button
                      type="button"
                      onClick={() => setRepeatsTaken(false)}
                      className="text-brand-600 hover:text-brand-700 cursor-pointer text-xs underline underline-offset-2"
                    >
                      Fit to the size again
                    </button>
                  ) : (
                    <span className="text-ink-400 text-xs">Fitted to the size</span>
                  )}
                  <span className="text-ink-400 text-xs">
                    {ownedByCustomer ? 'The customer’s own set' : 'New design — charged once'}
                  </span>
                </div>
              </div>

              {/*
                The job sometimes arrives with its cylinders.

                A customer who has had a set cut elsewhere brings it in, the
                works prints from it, and it goes home with them — so there is
                nothing to engrave and nothing to charge for engraving. Until
                this tick the only way to stop the charge was to call the new
                design a repeat, which told the cylinder register the works
                holds a set it has never seen.
              */}
              <label className="mb-3 flex cursor-pointer items-start gap-2.5">
                <input
                  type="checkbox"
                  className="accent-brand-600 mt-0.5 size-4 cursor-pointer"
                  checked={ownedByCustomer}
                  onChange={(event) => setOwnedByCustomer(event.target.checked)}
                />
                <span>
                  <span className="text-ink-800 text-sm font-medium">
                    The customer is bringing the cylinders
                  </span>
                  <span className="text-ink-400 block text-xs">
                    Cut somewhere else and taken away again — nothing is charged for making them
                  </span>
                </span>
              </label>

              {ownedByCustomer ? null : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-12">
                  <div className="sm:col-span-3">
                    {/*
                     * "Repeat width" read as a measurement — a width in
                     * millimetres — when it is a count of how many pouches sit
                     * side by side across the web. "Ups" is the works' own word
                     * for it and the column the jobs table has always used.
                     */}
                    <Field label="Ups across" htmlFor={`items.${index}.repeatWidth`}>
                      <NumberInput
                        id={`items.${index}.repeatWidth`}
                        {...register(`items.${index}.repeatWidth`, {
                          onChange: () => setRepeatsTaken(true),
                        })}
                      />
                    </Field>
                  </div>
                  <div className="sm:col-span-3">
                    <Field label="Repeats around" htmlFor={`items.${index}.repeatHeight`}>
                      <NumberInput
                        id={`items.${index}.repeatHeight`}
                        {...register(`items.${index}.repeatHeight`, {
                          onChange: () => setRepeatsTaken(true),
                        })}
                      />
                    </Field>
                  </div>
                  <div className="sm:col-span-2">
                    {/*
                    One per colour, both ways. Typing a bigger number adds
                    specials — a station carrying something nobody has named yet
                    — and a smaller one takes colours off, newest first.

                    Which is exactly why it is the wrong box for a job that
                    shares cylinders with another: see "Shared" beside it.
                  */}
                    <Field
                      label="Total No. of Cylinders"
                      htmlFor={`items.${index}.cylinderCount`}
                      hint={colours.length > 0 ? 'One per colour' : undefined}
                    >
                      <NumberInput
                        id={`items.${index}.cylinderCount`}
                        {...register(`items.${index}.cylinderCount`, {
                          onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                            const typed = Number(event.target.value);
                            if (Number.isFinite(typed) && typed > 0) setCylinderCount(typed);
                          },
                        })}
                      />
                    </Field>
                  </div>
                  <div className="sm:col-span-2">
                    {/*
                      The box that lets colours and cylinders disagree.

                      Two packs in a range print six colours each and share
                      four cylinders — the brand block, the barcode panel, the
                      FSSAI mark. Before this the office had to type 2 in the
                      box above to get the right money, and that box drives the
                      colour strip: two colours vanished off the line, taking
                      their ink and their stations with them. Here the line
                      keeps its six colours and pays for two cylinders.
                    */}
                    <Field
                      label="Shared"
                      htmlFor={`items.${index}.sharedCylinders`}
                      hint="Cut for another job"
                      error={errors?.sharedCylinders?.message}
                    >
                      <NumberInput
                        id={`items.${index}.sharedCylinders`}
                        invalid={Boolean(errors?.sharedCylinders)}
                        {...register(`items.${index}.sharedCylinders`, {
                          /*
                           * The source question appears with the count, so it
                           * needs an answer to open on. Null matches none of
                           * the three options and the dropdown draws blank —
                           * which reads as a question nobody has answered
                           * rather than one that has an obvious answer.
                           *
                           * The obvious answer is the other line on the page:
                           * that is the case this box was built for. Taking
                           * the count back to nought takes the source with
                           * it, the same way the schema does on the server.
                           */
                          onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                            const typed = Number(event.target.value);
                            const shares = Number.isFinite(typed) && typed > 0;
                            if (shares && !item?.sharedCylindersFrom) {
                              setValue(`items.${index}.sharedCylindersFrom`, 'THIS_QUOTATION', {
                                shouldDirty: true,
                              });
                            }
                            if (!shares) {
                              setValue(`items.${index}.sharedCylindersFrom`, null, {
                                shouldDirty: true,
                              });
                              setValue(`items.${index}.sharedFromJobId`, null, {
                                shouldDirty: true,
                              });
                              setValue(`items.${index}.sharedFromNote`, '', {
                                shouldDirty: true,
                              });
                            }
                          },
                        })}
                      />
                    </Field>
                  </div>
                  <div className="sm:col-span-2">
                    <Field
                      label="Transport"
                      htmlFor={`items.${index}.transportCost`}
                      hint="Optional"
                    >
                      <NumberInput
                        id={`items.${index}.transportCost`}
                        {...register(`items.${index}.transportCost`)}
                      />
                    </Field>
                  </div>

                  {/*
                    Where the shared set comes from.

                    Only once something is shared, because until then there is
                    no question to answer and an empty dropdown is furniture.
                    The count tells the costing what not to charge; this tells
                    the FLOOR where to find the cylinders — a different errand
                    for each of the three, and one the office was answering
                    from memory on the telephone.
                  */}
                  {sharedCount > 0 ? (
                    <>
                      <div className="sm:col-span-4">
                        <Field
                          label={`Where ${sharedCount === 1 ? 'it comes' : 'they come'} from`}
                          htmlFor={`items.${index}.sharedCylindersFrom`}
                          error={errors?.sharedCylindersFrom?.message}
                        >
                          <Select
                            id={`items.${index}.sharedCylindersFrom`}
                            invalid={Boolean(errors?.sharedCylindersFrom)}
                            {...register(`items.${index}.sharedCylindersFrom`, {
                              /* Changing the source abandons whatever named the
                                 old one. A design id left behind by "a design
                                 we hold" would otherwise stay stored against a
                                 line that now says the customer brought them. */
                              onChange: () => {
                                setValue(`items.${index}.sharedFromJobId`, null, {
                                  shouldDirty: true,
                                });
                                setValue(`items.${index}.sharedFromNote`, '', {
                                  shouldDirty: true,
                                });
                              },
                            })}
                          >
                            {(
                              Object.keys(SHARED_CYLINDER_SOURCE_LABELS) as SharedCylinderSource[]
                            ).map((source) => (
                              <option key={source} value={source}>
                                {SHARED_CYLINDER_SOURCE_LABELS[source]}
                              </option>
                            ))}
                          </Select>
                        </Field>
                      </div>

                      {/* The customer's own needs no naming: it is the answer. */}
                      {sharedFrom === 'CUSTOMER' ? null : (
                        <div className="sm:col-span-8">
                          <Field
                            label={sharedFrom === 'EXISTING_JOB' ? 'Which design' : 'Which job'}
                            htmlFor={`items.${index}.sharedFromNote`}
                            hint={
                              sharedFrom === 'EXISTING_JOB'
                                ? 'Pick one we hold, or type it'
                                : 'The job on this quotation paying for them'
                            }
                          >
                            {sharedFrom === 'EXISTING_JOB' ? (
                              <Combobox
                                id={`items.${index}.sharedFromNote`}
                                options={jobOptions(customerJobs)}
                                value={(item?.sharedFromNote as string) ?? ''}
                                placeholder="Design the set belongs to"
                                onChange={(value) => {
                                  setValue(`items.${index}.sharedFromNote`, value, {
                                    shouldDirty: true,
                                  });
                                  /* Typed over, so the link no longer stands
                                     for what is written. */
                                  setValue(`items.${index}.sharedFromJobId`, null, {
                                    shouldDirty: true,
                                  });
                                }}
                                /* The row, not its text — two of this works'
                                   designs read the same. */
                                onPick={(name, jobId) => {
                                  setValue(`items.${index}.sharedFromNote`, name, {
                                    shouldDirty: true,
                                  });
                                  setValue(`items.${index}.sharedFromJobId`, jobId, {
                                    shouldDirty: true,
                                  });
                                }}
                              />
                            ) : (
                              <Select
                                id={`items.${index}.sharedFromNote`}
                                {...register(`items.${index}.sharedFromNote`)}
                              >
                                <option value="">— Choose —</option>
                                {siblingJobs.map((sibling) => (
                                  <option key={sibling.position} value={sibling.name}>
                                    Job {sibling.position + 1} — {sibling.name}
                                  </option>
                                ))}
                              </Select>
                            )}
                          </Field>
                        </div>
                      )}
                    </>
                  ) : null}

                  {/*
                  Who cuts them, and what they print.

                  Typed rather than chosen from a list: the works uses a handful
                  of engravers and writes their names differently on different
                  days, and a design is called whatever the customer calls it.
                  Neither is a register the works keeps, so a dropdown would
                  only force one of the two to be wrong.

                  Both optional, and both kept on the record — the engraver
                  because they do not all charge alike, so which one a set was
                  quoted against is part of what was quoted.
                */}
                  <div className="sm:col-span-6">
                    <Field
                      label="Cylinder manufacturer"
                      htmlFor={`items.${index}.cylinderManufacturer`}
                      hint="Who engraves the set"
                    >
                      <Input
                        id={`items.${index}.cylinderManufacturer`}
                        autoComplete="off"
                        placeholder="e.g. Shree Engravers"
                        {...register(`items.${index}.cylinderManufacturer`)}
                      />
                    </Field>
                  </div>
                  <div className="sm:col-span-6">
                    <Field
                      label="Cylinder design"
                      htmlFor={`items.${index}.cylinderDesign`}
                      hint="What the set prints, as the customer names it"
                    >
                      <Input
                        id={`items.${index}.cylinderDesign`}
                        autoComplete="off"
                        placeholder="e.g. Bhel 250gm front"
                        {...register(`items.${index}.cylinderDesign`)}
                      />
                    </Field>
                  </div>
                  {/*
                  The working, not just the answer.
                  
                  A cylinder is charged by the area it is engraved over, so the
                  size comes first: width is the pouch across the repeat plus an
                  80mm margin for the gripper, circumference is the pouch down
                  the repeat. These were dropped when the form became a wizard,
                  which left the office with a total and no way to see where it
                  came from — and no way to spot a repeat typed wrong.
                */}
                  {/*
                  Both sizes are worked out, not typed, so a cylinder the works
                  cannot have engraved is something the office would otherwise
                  only find out from the engraver. The warning names the box
                  above that fixes it — lanes for the face, repeats for the
                  circumference — because the number it is under cannot be
                  edited directly.
                */}
                  <div className="sm:col-span-3">
                    <Field
                      label="Cylinder width"
                      htmlFor={`items.${index}.cylinderWidth`}
                      error={cylinderWarning(cost, 'width', cylinderLimits)}
                    >
                      <ReadOnlyValue value={formatNumber(cost?.geometry.cylinderWidth ?? 0)} />
                    </Field>
                  </div>
                  <div className="sm:col-span-3">
                    <Field
                      label="Cylinder circumference"
                      htmlFor={`items.${index}.cylinderCircumference`}
                      error={cylinderWarning(cost, 'circumference', cylinderLimits)}
                    >
                      <ReadOnlyValue
                        value={formatNumber(cost?.geometry.cylinderCircumference ?? 0)}
                      />
                    </Field>
                  </div>
                  <div className="sm:col-span-3">
                    {/*
                    A dash, not a price, when nothing is being cut.

                    The per-cylinder figure is worked out from the size alone,
                    so it reads the same whether the line asks for six
                    cylinders or none — and at none it was sitting under a zero
                    total saying "Rs. 6,750", which looks like a charge that
                    went missing rather than one that was never due.
                  */}
                    <Field label="Cost per cylinder" htmlFor={`items.${index}.costPerCylinder`}>
                      <ReadOnlyValue
                        value={
                          num(item?.cylinderCount) > 0
                            ? formatRs(cost?.geometry.costPerCylinder ?? 0)
                            : '—'
                        }
                      />
                    </Field>
                  </div>
                  <div className="sm:col-span-3">
                    <Field
                      label="Total cylinder cost"
                      htmlFor={`items.${index}.totalCylinderCost`}
                      /*
                        The arithmetic in words, whenever the money does not
                        match the count. Six cylinders against a two-cylinder
                        charge looks like a mistake until something says why,
                        and the office should not have to divide to find out.
                      */
                      hint={
                        num(item?.sharedCylinders) > 0
                          ? `${formatNumber(num(item?.cylinderCount))} cylinders, ` +
                            `${formatNumber(num(item?.sharedCylinders))} shared — ` +
                            `${formatNumber(cost?.geometry.cylindersCharged ?? 0)} charged`
                          : undefined
                      }
                    >
                      <ReadOnlyValue value={formatRs(cost?.geometry.totalCylinderCost ?? 0)} />
                    </Field>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/*
          The rate lives at the FOOT of the job, not in the middle of it.

          It used to sit above the cylinders, which asked the office to name a
          price before the job had finished describing itself — and a costed
          rate cannot be answered until it has: the structure decides the
          weight, the weight decides the running metres, and the metres decide
          how long every machine is occupied. Everything above this line is a
          question about the job; everything below it is the answer.
        */}
        <div className="col-span-2 sm:col-span-12">
          <QuantityFields
            control={control}
            register={register}
            /* The pouch box writes back into the kilogram one. */
            setValue={setValue}
            itemIndex={index}
            /* What turns the kilograms into pouches. Zero until every ply has a
               film with a density, which is what the strip says instead. */
            pouchesPerKg={cost?.geometry.pouchesPerKg ?? 0}
            showsPouches={jobKind !== 'ROLL'}
            results={cost?.quantities ?? []}
            costings={costing.results}
            onShowWorking={setWorking}
            errors={errors?.quantities as never}
            selectedQuantity={selectedQuantity}
            onSelectQuantity={onSelectQuantity}
          />
        </div>
      </div>

      <CostingBreakdownModal
        breakdown={working === null ? null : (costing.results[working] ?? null)}
        /* Costed at the quantity whose working is open, not the first one. */
        costing={
          working === null || !costing.input
            ? null
            : {
                ...costing.input,
                job: {
                  ...costing.input.job,
                  orderQtyKg: costingLine.quantitiesKg[working] ?? 0,
                },
              }
        }
        quotationNumber={quotationNumber}
        customerName={customerName}
        jobName={item?.jobName ?? ''}
        onClose={() => setWorking(null)}
      />
    </section>
  );
}

function ReviewStep({
  items,
  costed,
  tierTotals,
  gstPercent,
  register,
  selectedQuantity,
}: {
  items: Partial<ItemValues>[];
  costed: ItemCosting[];
  tierTotals: ReturnType<typeof computeTotals>[];
  gstPercent: number;
  register: UseFormRegister<CreateQuotationFormValues>;
  selectedQuantity: number;
}) {
  /*
   * The step is called "What the customer sees", so it shows one column.
   *
   * The others were priced to find out what volume does to the margin, which is
   * the office's business. Showing all three here and one on the PDF would make
   * this screen a rehearsal of a different document.
   */
  const priced = tierTotals.length;
  const chosen = Math.min(Math.max(selectedQuantity, 1), Math.max(priced, 1)) - 1;
  const total = tierTotals[chosen];

  return (
    <div className="flex flex-col gap-5">
      <section className="border-ink-200 overflow-hidden rounded-[var(--radius-lg)] border bg-white shadow-[var(--shadow-card)]">
        <div className="border-ink-100 border-b px-4 py-3">
          <h2 className="text-ink-900 text-base font-semibold">What the customer sees</h2>
          <p className="text-ink-500 mt-0.5 text-sm">
            {priced > 1
              ? `Quoted at quantity ${chosen + 1}. The other ${priced - 1} ${
                  priced === 2 ? 'was' : 'were'
                } priced to compare and stay off the document — go back to Jobs to quote a different one.`
              : 'Priced at one quantity.'}
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-sm">
            <thead>
              <tr className="bg-ink-50 text-ink-500 text-xs tracking-wide uppercase">
                <th className="px-4 py-2 text-left font-semibold">Job</th>
                <th className="px-4 py-2 text-right font-semibold">Quantity {chosen + 1}</th>
              </tr>
            </thead>
            <tbody className="divide-ink-100 divide-y">
              {items.map((item, index) => (
                <tr key={index}>
                  <td className="text-ink-800 px-4 py-2.5">
                    {item?.jobName || `Job ${index + 1}`}
                  </td>
                  <td className="text-ink-700 px-4 py-2.5 text-right tabular-nums">
                    {formatRs(costed[index]?.quantities[chosen]?.totalAmount ?? 0)}
                  </td>
                </tr>
              ))}
              <tr className="bg-ink-50/70">
                <td className="text-ink-800 px-4 py-2.5 font-medium">Cylinders</td>
                <td className="text-ink-800 px-4 py-2.5 text-right font-medium tabular-nums">
                  {formatRs(total?.cylinderSubtotal ?? 0)}
                </td>
              </tr>
              <tr className="bg-brand-50/60">
                <td className="text-ink-900 px-4 py-3 font-semibold">
                  Total including {gstPercent}% GST
                </td>
                <td className="text-ink-900 px-4 py-3 text-right font-semibold tabular-nums">
                  {formatRs(total?.grandWithGst ?? 0)}
                </td>
              </tr>
              <tr>
                <td className="text-ink-500 px-4 py-2.5">Advance</td>
                <td className="text-ink-600 px-4 py-2.5 text-right tabular-nums">
                  {formatRs(total?.totalAdvance ?? 0)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/*
        Notes lost their step along with the terms, but not their purpose: a
        line about a sample or a delivery week belongs on the document, and this
        is the last screen before it goes out. Left empty, nothing is printed.
      */}
      <FieldSection
        title="Anything to add?"
        description="Optional. Printed under the totals on the quotation."
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
          <div className="sm:col-span-12">
            <Field label="Notes" htmlFor="notes">
              <Textarea id="notes" rows={3} {...register('notes')} />
            </Field>
          </div>
        </div>
      </FieldSection>

      <p className="text-ink-500 text-sm">
        Saving as a draft keeps it editable. Saving and sending opens the printed quotation so you
        can check it before it goes out.
      </p>
    </div>
  );
}
