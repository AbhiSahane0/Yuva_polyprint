import { useEffect, useState } from 'react';
import { Cog, Plus, RotateCcw, Users2 } from 'lucide-react';
import {
  ADHESIVE_BATCHES,
  MACHINE_KINDS,
  isFromTheStart,
  MACHINE_KIND_LABELS,
  OVERHEAD_BASES,
  OVERHEAD_BASIS_HINTS,
  OVERHEAD_BASIS_LABELS,
  formatNumber,
  formatRs,
  marginFloorReachedAtKg,
  parseMarginSlabs,
  type MarginBands,
  salaryPerMinute,
  type AppSettings,
  type CostingOverhead,
  type Labour,
  type Machine,
  type OverheadBasis,
} from '@yuva/shared';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Field, Input, NumberInput, Select } from '@/components/ui/Field';
import { EmptyState } from '@/components/ui/EmptyState';
import { LoadingState } from '@/components/ui/LoadingState';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { canAccess, useAuthStore } from '@/features/auth/auth-store';
import { useSettings } from '@/features/quotations/api/quotation-api';
import { useMaterials } from '@/features/rates/api/rate-api';
import { ApiClientError } from '@/lib/api-client';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import {
  useCostingMasterData,
  useCreateOverhead,
  useEndOverhead,
  useRetireLabour,
  useRetireMachine,
  useSetDefaultMachine,
  useUpdateOverhead,
  useUpdateSettings,
} from '../api/costing-api';
import { MachineModal } from '../components/MachineModal';
import { LabourModal } from '../components/LabourModal';

/**
 * Costing master data — what the works IS, rather than what a job is.
 *
 * Every quoted rate is built from this page: kilograms become running metres,
 * metres become minutes at a machine's speed, and minutes become rupees at
 * these wages and these tariffs. A figure that is three years stale here makes
 * every quotation raised afterwards wrong by the same amount, and nobody would
 * see it — which is why it is a screen rather than a constant in the code.
 */
export default function CostingPage() {
  const user = useAuthStore((state) => state.user);
  const canEdit = canAccess(user, 'rates');

  const [showRetired, setShowRetired] = useState(false);
  /*
   * Always fetched WITH the retired rows, and filtered below for display.
   *
   * Asking the server for active rows only made the "Show retired" button
   * impossible to reach: it appears when something retired exists, and nothing
   * retired was ever in the response to prove it did. Retiring a machine or a
   * wage therefore hid it for good — the row was still there, and no screen
   * could offer to bring it back.
   *
   * The rate costing asks separately, and for active rows only: a retired
   * machine must not be costed just because this screen can see it.
   */
  const { data, isPending } = useCostingMasterData(true);
  const { data: settings } = useSettings();

  const [machine, setMachine] = useState<Machine | null | undefined>(undefined);
  const [labour, setLabour] = useState<Labour | null | undefined>(undefined);

  const retireMachine = useRetireMachine();
  const setDefaultMachine = useSetDefaultMachine();
  const retireLabour = useRetireLabour();

  /*
   * Retiring is asked about; restoring is not.
   *
   * Taking a machine or a wage out of the costing moves the rate on every
   * quotation costed afterwards, and it moves it DOWN — the job looks cheaper
   * to make than it is, at once and without a word. Putting one back is the
   * inverse, and a dialog in front of a safe action only teaches the office to
   * click through dialogs.
   */
  const [retiring, setRetiring] = useState<
    { kind: 'machine'; row: Machine } | { kind: 'labour'; row: Labour } | null
  >(null);

  if (isPending || !data || !settings) return <LoadingState label="Loading costing data…" />;

  const machines = showRetired ? data.machines : data.machines.filter((m) => m.isActive);
  const labourRows = showRetired ? data.labour : data.labour.filter((l) => l.isActive);

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:py-8">
      <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-ink-900 text-xl font-bold sm:text-2xl">Costing</h1>
          <p className="text-ink-500 mt-0.5 max-w-2xl text-sm">
            What the works costs to run. Every quoted rate is built from these figures — a machine
            speed, a wage or a tariff that is out of date makes every quotation raised afterwards
            wrong by the same amount.
          </p>
        </div>
        {data.machines.some((m) => !m.isActive) ||
        data.labour.some((l) => !l.isActive) ||
        data.overheads.some((o) => o.effectiveTo !== null) ||
        showRetired ? (
          <Button variant="ghost" size="sm" onClick={() => setShowRetired((on) => !on)}>
            <RotateCcw className="size-4" />
            {showRetired ? 'Active only' : 'Show retired'}
          </Button>
        ) : null}
      </header>

      {/* --- machines ------------------------------------------------------ */}
      <section className="mb-8">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-ink-900 flex items-center gap-2 text-base font-semibold">
            <Cog className="text-ink-400 size-4" />
            Machines
          </h2>
          {canEdit ? (
            <Button size="sm" onClick={() => setMachine(null)}>
              <Plus className="size-4" />
              Add a machine
            </Button>
          ) : null}
        </div>

        {machines.length === 0 ? (
          <div className="border-ink-200 rounded-[var(--radius-lg)] border bg-white">
            <EmptyState
              title="No machines on record"
              description="A rate cannot be costed until the works has at least a press."
            />
          </div>
        ) : (
          <div className="border-ink-200 overflow-hidden rounded-[var(--radius-lg)] border bg-white shadow-[var(--shadow-card)]">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="border-ink-200 bg-ink-25 text-ink-500 border-b text-left">
                    <th className="px-4 py-3 font-semibold">Machine</th>
                    <th className="px-4 py-3 font-semibold">Stage</th>
                    <th className="px-4 py-3 text-right font-semibold">Load</th>
                    <th className="px-4 py-3 text-right font-semibold">Rs / HP-hour</th>
                    <th className="px-4 py-3 text-right font-semibold">Speed</th>
                    <th className="px-4 py-3 text-right font-semibold">Setup</th>
                    <th className="px-4 py-3 text-right font-semibold">Load while setting</th>
                    <th className="px-4 py-3 text-right font-semibold">Running cost</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody>
                  {machines.map((row) => (
                    <tr
                      key={row.id}
                      className={cn(
                        'border-ink-100 hover:bg-ink-25 border-b',
                        !row.isActive && 'opacity-55',
                      )}
                    >
                      <td className="text-ink-900 px-4 py-3 font-medium">
                        {row.name}
                        {!row.isActive ? (
                          <Badge tone="neutral" className="ml-2">
                            Retired
                          </Badge>
                        ) : null}
                        {/* Two machines of a kind and only one is run. This is
                            the one every rate of that kind is built from. */}
                        {row.isDefault && row.isActive ? (
                          <Badge tone="brand" className="ml-2">
                            Costed on this
                          </Badge>
                        ) : null}
                      </td>
                      <td className="text-ink-600 px-4 py-3">{MACHINE_KIND_LABELS[row.kind]}</td>
                      <td className="text-ink-600 px-4 py-3 text-right tabular-nums">
                        {formatNumber(row.horsepower, 0)} HP
                      </td>
                      <td className="text-ink-600 px-4 py-3 text-right tabular-nums">
                        {formatRs(row.powerRatePerHpHour)}
                      </td>
                      <td className="text-ink-600 px-4 py-3 text-right tabular-nums">
                        {formatNumber(row.speedMPerMin, 0)} m/min
                      </td>
                      <td className="text-ink-600 px-4 py-3 text-right tabular-nums">
                        {row.setupMinutes} min
                      </td>
                      {/*
                        Their sheet charges nothing here and this app charged
                        everything; a press being threaded is neither.
                      */}
                      <td className="text-ink-600 px-4 py-3 text-right tabular-nums">
                        {formatNumber(row.setupPowerFactor * 100, 0)}%
                      </td>
                      {/* The figure the office can sanity-check against a bill. */}
                      <td className="text-ink-900 px-4 py-3 text-right font-medium tabular-nums">
                        {formatRs(row.horsepower * row.powerRatePerHpHour)}
                        <span className="text-ink-400 block text-xs font-normal">per hour</span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {canEdit ? (
                          <>
                            <Button variant="ghost" size="sm" onClick={() => setMachine(row)}>
                              Edit
                            </Button>
                            {/*
                             * Which machine of its kind every rate is built
                             * from. Without it the costing took whichever came
                             * first on the list, so a works with an old
                             * laminator and a new one priced every job on the
                             * old one.
                             */}
                            {row.isActive && !row.isDefault ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() =>
                                  setDefaultMachine.mutate({ id: row.id, isDefault: true })
                                }
                                title={`Cost every ${MACHINE_KIND_LABELS[row.kind].toLowerCase()} job on this machine`}
                              >
                                Use this one
                              </Button>
                            ) : null}
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                row.isActive
                                  ? setRetiring({ kind: 'machine', row })
                                  : retireMachine.mutate(row.id)
                              }
                            >
                              {row.isActive ? 'Retire' : 'Restore'}
                            </Button>
                          </>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* --- labour -------------------------------------------------------- */}
      <section className="mb-8">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-ink-900 flex items-center gap-2 text-base font-semibold">
            <Users2 className="text-ink-400 size-4" />
            Labour
          </h2>
          {canEdit ? (
            <Button size="sm" onClick={() => setLabour(null)}>
              <Plus className="size-4" />
              Add a role
            </Button>
          ) : null}
        </div>

        <div className="border-ink-200 overflow-hidden rounded-[var(--radius-lg)] border bg-white shadow-[var(--shadow-card)]">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-ink-200 bg-ink-25 text-ink-500 border-b text-left">
                  <th className="px-4 py-3 font-semibold">Role</th>
                  <th className="px-4 py-3 font-semibold">Works on</th>
                  <th className="px-4 py-3 text-right font-semibold">Monthly</th>
                  <th className="px-4 py-3 text-right font-semibold">Per minute</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                {labourRows.map((row) => (
                  <tr
                    key={row.id}
                    className={cn(
                      'border-ink-100 hover:bg-ink-25 border-b',
                      !row.isActive && 'opacity-55',
                    )}
                  >
                    <td className="text-ink-900 px-4 py-3 font-medium">
                      {row.role}
                      {!row.isActive ? (
                        <Badge tone="neutral" className="ml-2">
                          Retired
                        </Badge>
                      ) : null}
                      {/*
                        The window, like the overheads carry. A wage applies to
                        a quotation whose date falls in it, which is what lets
                        the works take a crew on today without re-pricing what
                        went out last year.
                      */}
                      <div className="text-ink-400 mt-0.5 text-xs font-normal">
                        {/* A row backfilled when wages gained their history has
                            no true start — showing somebody 1900 reads as a
                            bug rather than as "this has always applied". */}
                        {isFromTheStart(row) ? 'from the start' : row.effectiveFrom}
                        {row.effectiveTo
                          ? ` — ${row.effectiveTo}`
                          : isFromTheStart(row)
                            ? ''
                            : ' onwards'}
                      </div>
                    </td>
                    <td className="text-ink-600 px-4 py-3">{MACHINE_KIND_LABELS[row.process]}</td>
                    <td className="text-ink-600 px-4 py-3 text-right tabular-nums">
                      {formatRs(row.monthlySalary)}
                    </td>
                    {/*
                      What the costing actually uses. Shown because a monthly
                      salary is not a figure anybody can check a rate against.
                    */}
                    <td className="text-ink-900 px-4 py-3 text-right font-medium tabular-nums">
                      {/* Two places: rounded to rupees, every wage reads Rs 1 or 2. */}
                      {formatRs(
                        salaryPerMinute(
                          row.monthlySalary,
                          settings.workingDaysPerMonth,
                          settings.hoursPerDay,
                        ),
                        2,
                      )}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {canEdit ? (
                        <>
                          <Button variant="ghost" size="sm" onClick={() => setLabour(row)}>
                            Edit
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              row.isActive
                                ? setRetiring({ kind: 'labour', row })
                                : retireLabour.mutate(row.id)
                            }
                          >
                            {row.isActive ? 'Retire' : 'Take back on'}
                          </Button>
                        </>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <CustomOverheads overheads={data.overheads} canEdit={canEdit} showEnded={showRetired} />

      <OverheadsForm settings={settings} canEdit={canEdit} />

      <MachineModal
        open={machine !== undefined}
        machine={machine ?? null}
        onClose={() => setMachine(undefined)}
      />
      <LabourModal
        open={labour !== undefined}
        labour={labour ?? null}
        onClose={() => setLabour(undefined)}
      />

      <ConfirmDialog
        open={retiring !== null}
        title={
          retiring?.kind === 'machine'
            ? `Retire ${retiring.row.name}?`
            : retiring
              ? `Retire ${retiring.row.role}?`
              : 'Retire'
        }
        confirmLabel="Retire"
        loading={retireMachine.isPending || retireLabour.isPending}
        onClose={() => setRetiring(null)}
        onConfirm={() => {
          if (!retiring) return;
          const done = { onSettled: () => setRetiring(null) };
          if (retiring.kind === 'machine') retireMachine.mutate(retiring.row.id, done);
          else retireLabour.mutate(retiring.row.id, done);
        }}
      >
        {retiring?.kind === 'machine' ? (
          <>
            It stops being costed, so every rate worked out from now on drops by whatever this
            machine was adding — its power and the people standing at it. Quotations already saved
            keep the figures they were saved with.
          </>
        ) : (
          <>
            This wage stops being charged from today, so every rate worked out from now on drops by
            what this person was costing. <strong>Nothing already quoted moves</strong> — a wage
            applies to a quotation whose date falls inside its window, so one written last year goes
            on repricing with the crew it was written under.
          </>
        )}
        <p className="mt-2">
          {retiring?.kind === 'machine'
            ? 'It stays on this screen, greyed, with a Restore beside it.'
            : 'It stays on this screen, greyed. Taking it back on opens a new window from that day — it never reaches backwards.'}
        </p>
      </ConfirmDialog>
    </div>
  );
}

/**
 * Overheads the works added for itself.
 *
 * Everything in `OverheadsForm` is a figure this system knows by name. These
 * are not, and that is the point — a works that starts paying for something new
 * should be able to say so without a developer. Each carries the **basis** it is
 * charged on, because nothing else could work it out: "Maintenance 5000" is
 * three orders of magnitude apart read per job and read per kilogram.
 *
 * **Ended, not deleted.** A row stops applying from today and stays on record,
 * so the quotations it priced can still say what they were priced on and still
 * reprice to the same figure. Same rule as a retired machine, written as a date
 * because these are dated rather than flagged.
 */
function CustomOverheads({
  overheads,
  canEdit,
  showEnded,
}: {
  overheads: CostingOverhead[];
  canEdit: boolean;
  showEnded: boolean;
}) {
  const create = useCreateOverhead();
  const update = useUpdateOverhead();
  const end = useEndOverhead();

  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<{ name: string; basis: OverheadBasis; amount: string }>({
    name: '',
    basis: 'PER_KG',
    amount: '',
  });
  const [ending, setEnding] = useState<CostingOverhead | null>(null);

  const live = overheads.filter((row) => row.effectiveTo === null);
  const shown = showEnded ? overheads : live;

  async function add() {
    if (!draft.name.trim()) {
      toast.error('Give the overhead a name');
      return;
    }
    try {
      await create.mutateAsync({
        name: draft.name.trim(),
        basis: draft.basis,
        amount: Number(draft.amount) || 0,
        sortOrder: 0,
      });
      toast.success(`${draft.name.trim()} added — it applies from today`);
      setDraft({ name: '', basis: 'PER_KG', amount: '' });
      setAdding(false);
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : 'Could not add it');
    }
  }

  async function changeAmount(row: CostingOverhead, raw: string) {
    const amount = Number(raw);
    if (!Number.isFinite(amount) || amount === row.amount) return;
    try {
      await update.mutateAsync({ id: row.id, input: { amount } });
    } catch (error) {
      toast.error(error instanceof ApiClientError ? error.message : 'Could not save');
    }
  }

  return (
    <section className="mt-8">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-ink-900 flex items-center gap-2 text-base font-semibold">
            <Cog className="text-ink-400 size-4" />
            The works&rsquo; own overheads
          </h2>
          <p className="text-ink-500 mt-0.5 text-sm">
            Anything else this works pays for. Each is charged on the basis you pick, and applies
            from the day you add it — nothing already quoted moves.
          </p>
        </div>
        {canEdit && !adding ? (
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus className="size-4" />
            Add an overhead
          </Button>
        ) : null}
      </div>

      <div className="border-ink-200 rounded-[var(--radius-lg)] border bg-white shadow-[var(--shadow-card)]">
        {shown.length === 0 && !adding ? (
          <EmptyState
            title="No overheads of your own"
            description="Transport, packing, sundries and the rest are already costed. This is for anything they do not cover."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-ink-500 border-ink-200 border-b text-left text-xs uppercase">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Name</th>
                  <th className="px-4 py-2.5 font-medium">Charged</th>
                  <th className="px-4 py-2.5 font-medium">Amount</th>
                  <th className="px-4 py-2.5 font-medium">Applies</th>
                  <th className="px-4 py-2.5" />
                </tr>
              </thead>
              <tbody className="divide-ink-100 divide-y">
                {shown.map((row) => {
                  const ended = row.effectiveTo !== null;
                  return (
                    <tr key={row.id} className={cn(ended && 'text-ink-400')}>
                      <td className="px-4 py-2.5 font-medium">
                        {row.name}
                        {ended ? (
                          <Badge className="ml-2" tone="neutral">
                            ended
                          </Badge>
                        ) : null}
                      </td>
                      <td className="text-ink-600 px-4 py-2.5">
                        {OVERHEAD_BASIS_LABELS[row.basis]}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums">
                        {canEdit && !ended ? (
                          <NumberInput
                            allowNegative
                            aria-label={`Amount for ${row.name}`}
                            defaultValue={String(row.amount)}
                            onBlur={(event) => void changeAmount(row, event.target.value)}
                            className="max-w-28"
                          />
                        ) : (
                          formatNumber(row.amount, 2)
                        )}
                      </td>
                      <td className="text-ink-500 px-4 py-2.5 text-xs">
                        {row.effectiveFrom}
                        {row.effectiveTo ? ` — ${row.effectiveTo}` : ' onwards'}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {canEdit && !ended ? (
                          <Button variant="ghost" size="sm" onClick={() => setEnding(row)}>
                            End it
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {adding ? (
          <div className="border-ink-200 grid gap-3 border-t p-4 sm:grid-cols-12">
            <div className="sm:col-span-4">
              <Field label="Name" htmlFor="new-overhead-name">
                <Input
                  id="new-overhead-name"
                  autoFocus
                  value={draft.name}
                  placeholder="e.g. Machine maintenance"
                  onChange={(event) => setDraft((d) => ({ ...d, name: event.target.value }))}
                />
              </Field>
            </div>
            <div className="sm:col-span-4">
              <Field
                label="Charged"
                htmlFor="new-overhead-basis"
                hint={OVERHEAD_BASIS_HINTS[draft.basis]}
              >
                <Select
                  id="new-overhead-basis"
                  value={draft.basis}
                  onChange={(event) =>
                    setDraft((d) => ({ ...d, basis: event.target.value as OverheadBasis }))
                  }
                >
                  {OVERHEAD_BASES.map((basis) => (
                    <option key={basis} value={basis}>
                      {OVERHEAD_BASIS_LABELS[basis]}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <div className="sm:col-span-2">
              <Field label="Amount" htmlFor="new-overhead-amount">
                <NumberInput
                  allowNegative
                  id="new-overhead-amount"
                  value={draft.amount}
                  onChange={(event) => setDraft((d) => ({ ...d, amount: event.target.value }))}
                />
              </Field>
            </div>
            <div className="flex items-end gap-2 sm:col-span-2">
              <Button onClick={() => void add()} loading={create.isPending}>
                Add
              </Button>
              <Button variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      <ConfirmDialog
        open={ending !== null}
        title={ending ? `End ${ending.name}?` : 'End it'}
        confirmLabel="End it"
        loading={end.isPending}
        onClose={() => setEnding(null)}
        onConfirm={() => {
          if (!ending) return;
          end.mutate(ending.id, { onSettled: () => setEnding(null) });
        }}
      >
        It stops being charged from today, so every rate worked out from now on drops by whatever it
        was adding. Quotations already saved keep the figures they were saved with, and repricing
        one written while it was live still picks it up.
        <p className="mt-2">It stays on this screen under Show retired, with the dates it ran.</p>
      </ConfirmDialog>
    </section>
  );
}

/** The figures that belong to the works but are not a machine or a wage. */
function OverheadsForm({ settings, canEdit }: { settings: AppSettings; canEdit: boolean }) {
  const update = useUpdateSettings();
  const { data: materials } = useMaterials();
  const [draft, setDraft] = useState(settings);

  useEffect(() => setDraft(settings), [settings]);

  const set = (key: keyof AppSettings, value: string | number) =>
    setDraft((current) => ({ ...current, [key]: value }));

  async function save() {
    try {
      await update.mutateAsync(draft);
      toast.success('Costing figures saved');
    } catch (error) {
      toast.error(
        error instanceof ApiClientError || error instanceof Error
          ? error.message
          : 'Could not save',
      );
    }
  }

  const numbers: [keyof AppSettings, string, string][] = [
    ['workingDaysPerMonth', 'Working days a month', 'Turns a salary into a rate per minute'],
    ['hoursPerDay', 'Hours a day', 'The shift, for the same reason'],
    ['transportPerKg', 'Transport, Rs/kg', 'On the quantity consumed'],
    ['packingPerKg', 'Packing, Rs/kg', 'On the quantity consumed'],
    ['otherPerJob', 'Sundries, Rs/job', 'A flat sum the works does not itemise'],
    ['emiPerMonth', 'Bank EMI, Rs/month', 'Recovered across machine time'],
    ['emiHoursPerMonth', 'Machine hours a month', 'What the EMI is spread over'],
    /* The works' own two bands. Either at 0 switches that band off. */
    [
      'moqKg',
      'Minimum order, kg',
      'Below this an order carries a premium. 0 switches the premium off',
    ],
    ['belowMoqPerKg', 'Below the minimum, Rs/kg', 'Added to the rate under the minimum order'],
    [
      'bulkBreakKg',
      'Bulk break, kg',
      'At or above this an order earns a discount. 0 switches it off',
    ],
    ['bulkDiscountPerKg', 'Bulk discount, Rs/kg', 'Taken off the rate at the break and above'],
    /* The three the day model rests on. Fitted against the works' own fourteen
       job sheets, and theirs to change the moment they disagree. */
    ['worksDayCost', 'A day of the works, Rs', 'The whole crew and the bank. Not electricity'],
    [
      'makeReadyDays',
      'Make-ready, days',
      'The same whatever the order — this is what makes a big order cheaper',
    ],
    [
      'machineMinutesPerDay',
      'Machine minutes a day',
      'Printing, lamination and slitting run at once, so a day absorbs several machines’ worth',
    ],
    ['kgPerDay', 'Kilograms a day', 'Only for a line with no costed structure'],
    /*
     * Making, by the kilogram — the three bands the works moved to in October
     * 2026, and the ones it actually charges now.
     *
     * On this screen because they change. They were seeded once and left where
     * only a migration could reach them, which is the one thing a dated figure
     * must not be: the works raises making the same way it raises a film, and
     * a rate it cannot key is a rate that goes stale against the quotations
     * being written on it. Set a band to 0 and the line falls back to the
     * per-pouch rate below, which is how everything written before October is
     * still costed.
     */
    [
      'pouchAdhesiveGsm',
      'Adhesive GSM on a pouch job',
      'The workbook lays a flat coat, whatever the plies',
    ],
    ['pouchMakingPlainPerKg', 'Making — plain, Rs/kg', 'Centre seal, three side seal'],
    ['pouchMakingGussetPerKg', 'Making — gusset, Rs/kg', 'Ticked as a gazette pouch'],
    [
      'pouchMakingGussetHandlePerKg',
      'Making — gusset + handle, Rs/kg',
      'Gazette with the D punch as well',
    ],
    [
      'pouchMakingPerPouch',
      'Pouch making, Rs/pouch',
      'The older basis — used where no band above is set',
    ],
    ['dPunchPerPouch', 'D punch, Rs/pouch', 'What one costs to make instead'],
    ['dPunchLargePerPouch', 'D punch, wide, Rs/pouch', 'The punch is made across the top'],
    ['dPunchLargeAboveMm', 'A D punch is wide above, mm', 'Pouch width at which the rate steps'],
    [
      'zipperRatePerMetre',
      'Zipper, Rs/metre',
      'Charged across the pouch’s mouth — on top of a band',
    ],
    /*
     * The works' per-style making rates, November 2026.
     *
     * Each is the WHOLE making charge for its style and the bands above do
     * not apply to it — which is what their own sheet does, and what the
     * switch below turns on. Held per metre because the zipper already is;
     * the hints say what that is in paise a centimetre, because paise a
     * centimetre is how the works says it.
     */
    [
      'zipperStyleRatePerMetre',
      'Zipper pouch — making, Rs/metre',
      'The whole charge. Rs 3.50 is 3.5 paise a cm of mouth',
    ],
    [
      'standupZipperRatePerMetre',
      'Standup zipper — making, Rs/metre',
      'The whole charge. Rs 4.50 is 4.5 paise a cm',
    ],
    [
      'standupRatePerMetre',
      'Standup — making, Rs/metre',
      'The whole charge. Rs 30 is 30 paise a cm — Rs 5.10 on a 17 cm pouch',
    ],
    [
      'spoutPerPouch',
      'Spout — making, Rs/pouch',
      'Flat, not by the cm: a spout costs the same whatever the mouth',
    ],
    /*
      The job card's own figures — how long a job stands on a machine rather
      than what it costs. Dated like the rest, so a card already printed goes
      on saying what the operator was actually told.
    */
    ['cylinderChangeoverMinutes', 'Cylinder changeover, min', 'Per cylinder, before a run'],
    ['rubberChangeMinutes', 'Rubber change, min', 'Per cylinder'],
    ['jobSetupMinutes', 'Other setting, min', 'Everything else the setter does'],
    ['printingSpeedMPerMin', 'Printing speed, m/min', 'Until the card says otherwise'],
    [
      'jobCardAllowancePercent',
      'Job card allowance %',
      'Film drawn over — the card runs its own figure',
    ],
    ['dispatchLeadDays', 'Despatch lead, days', 'Order date to the date promised'],
    ['stationSurcharge6', '6th station, Rs/kg', 'A job past five colours'],
    ['stationSurcharge7', '7th station, Rs/kg', ''],
    ['stationSurcharge8', '8th station, Rs/kg', ''],
    ['defaultTrimMm', 'Trim, mm', 'Added to the web width'],
    ['cylinderMountingMm', 'Cylinder mounting, mm', 'Face beyond the web the engraver charges for'],
    ['defaultWastagePercent', 'Wastage %', 'Film spoiled setting up and running'],
    ['pouchWastagePercent', 'Wastage % on a pouch job', 'The works runs pouches at its own figure'],
    ['defaultMarginPercent', 'Margin %', 'Only where the volume table cannot decide'],
    /*
     * The volume table's tail. The slabs themselves are a line of text and
     * get their own box below — three numbered fields could not hold a table
     * the works may want four rows of next year.
     */
    ['marginTaperStepKg', 'Margin step, kg', 'Past the last slab, weight that buys another step'],
    ['marginTaperStepPercent', 'Margin step %', 'How far it falls at each step'],
    ['marginFloorPercent', 'Margin floor %', 'Never below this, however large the order'],
    /*
     * What the engraver can cut. They were figures in a source file that
     * nobody at the works could reach, and they are the works' numbers: a
     * second engraver or a new press moves them.
     */
    ['cylinderFaceMinMm', 'Cylinder face min, mm', 'The narrowest the engraver will cut'],
    ['cylinderFaceMaxMm', 'Cylinder face max, mm', 'And the widest — this bounds the pouch too'],
    ['cylinderCircumferenceMinMm', 'Circumference min, mm', 'The smallest cylinder round'],
    ['cylinderCircumferenceMaxMm', 'Circumference max, mm', 'And the biggest — bounds the height'],
    /*
     * Both ink figures, not only the pouch one.
     *
     * This decides what a laminate WEIGHS, so it moves the count per kilogram
     * and therefore the price of every pouch — and it was the one figure of
     * that weight with no box anywhere in the app. The pouch variant sat here
     * on its own, which read as though 1.8 were a constant rather than the
     * Estimation sheet's figure.
     */
    ['inkGsm', 'Ink GSM', 'What a laminate is weighed with — decides what a pouch weighs'],
    ['pouchInkGsm', 'Ink GSM on a pouch job', 'The pouch workbook weighs with less'],
    ['inkSolventParts', 'Solvent per 100 of ink', 'How the press thins it'],
    ['ethylAcetatePercent', 'Ethyl acetate %', 'The rest is toluene'],
  ];

  return (
    <section>
      <h2 className="text-ink-900 mb-1 text-base font-semibold">Overheads and defaults</h2>
      {/*
        The office asked how to DELETE one of these, which is the right question
        and had no answer on the screen. There is nothing to delete: each is a
        figure the costing multiplies by something, so a zero contributes
        nothing and is the same result a missing row would give — while staying
        visible, reversible and dated.

        The five that refuse a zero are divisors rather than charges. A works
        with no working days in the month has no arithmetic, not a smaller bill.
      */}
      <p className="text-ink-500 mb-3 text-sm">
        Everything else a rate is built from, and a starting point every quotation can override.{' '}
        <strong className="text-ink-700 font-medium">Set a charge to 0 to turn it off</strong> —
        that is how one of these is removed. The figures that will not take a zero are the ones
        divided BY: working days, hours, machine minutes and kilograms a day. The dropdowns are not
        charges at all — a method has no &ldquo;off&rdquo;, and the adhesive batch and split only
        divide anything when adhesive is costed as a batch.
      </p>

      <div className="border-ink-200 rounded-[var(--radius-lg)] border bg-white p-4 shadow-[var(--shadow-card)] sm:p-5">
        <div className="grid gap-4 sm:grid-cols-3">
          {numbers.map(([key, label, hint]) => (
            <Field key={key} label={label} htmlFor={key} hint={hint || undefined}>
              <NumberInput
                id={key}
                value={String(draft[key] ?? '')}
                onChange={(event) => set(key, event.target.value)}
                disabled={!canEdit}
              />
            </Field>
          ))}

          <MarginTable draft={draft} set={set} canEdit={canEdit} />

          <BankCheck draft={draft} />

          {/*
            Which rate prices each. They used to be hardcoded strings in the
            costing — 'Ethyl Acetate' against a catalogue row called
            "Solvent — Ethyl Acetate" — so every lookup missed and the solvent
            cost nothing on every quotation. Naming them here makes a mismatch
            visible instead of silent.

            Ink and adhesive are named TWICE on purpose. The flat method costs
            the whole laydown at one blended rate — the works' sheet uses
            Rs 800/kg for ink and Rs 400/kg for adhesive, figures that already
            carry the solvent and the dilution. The per-batch method buys the
            same adhesive at Rs 165 and prices its thinner and hardener
            separately. One row cannot hold both, and pointing the flat method
            at a purchase rate understated ink by a quarter.
          */}
          {(
            [
              ['defaultFlatInkMaterial', 'Ink — flat method', ['INK']],
              ['defaultFlatAdhesiveMaterial', 'Adhesive — flat method', ['ADHESIVE']],
              ['defaultAdhesiveMaterial', 'Adhesive — per-batch method', ['ADHESIVE']],
              ['defaultHardenerMaterial', 'Hardener', ['ADHESIVE']],
              ['defaultEthylAcetateMaterial', 'Ethyl acetate', ['SOLVENT']],
              ['defaultTolueneMaterial', 'Toluene', ['SOLVENT']],
            ] as [keyof AppSettings, string, string[]][]
          ).map(([key, label, categories]) => {
            const chosen = (materials ?? []).find((m) => m.name === draft[key]);
            const priced = Boolean(chosen?.currentRate && chosen.currentRate > 0);
            return (
              <Field
                key={key}
                label={`${label} rate`}
                htmlFor={key}
                hint={
                  !chosen
                    ? 'Not on the rate list — the costing would use nothing'
                    : priced
                      ? `${formatRs(chosen.currentRate ?? 0)} / ${chosen.unit.toLowerCase()}`
                      : 'On the list but never priced — the costing would use nothing'
                }
              >
                <Select
                  id={key}
                  value={String(draft[key] ?? '')}
                  onChange={(event) => set(key, event.target.value)}
                  disabled={!canEdit}
                  invalid={!priced}
                >
                  <option value="">— none —</option>
                  {(materials ?? [])
                    .filter((m) => categories.includes(m.category))
                    .map((m) => (
                      <option key={m.id} value={m.name}>
                        {m.name}
                        {m.currentRate ? ` · ${formatRs(m.currentRate)}` : ' · no rate'}
                      </option>
                    ))}
                </Select>
              </Field>
            );
          })}

          <Field
            label="Adhesive batch"
            htmlFor="defaultAdhesiveRatio"
            hint="adhesive : ethyl acetate : hardener"
          >
            <Select
              id="defaultAdhesiveRatio"
              value={draft.defaultAdhesiveRatio}
              onChange={(event) => set('defaultAdhesiveRatio', event.target.value)}
              disabled={!canEdit}
            >
              {ADHESIVE_BATCHES.map((batch) => (
                <option key={batch.ratio} value={batch.ratio}>
                  {batch.ratio} — {batch.solidsPercent}% solid
                </option>
              ))}
            </Select>
          </Field>

          {/*
            The three places the works' workbook does something one way and
            an accountant might do it another. Each defaults to the workbook,
            because that is the document a quotation is checked against.
          */}
          {(
            [
              [
                'inkCostModel',
                'Ink is costed',
                [
                  ['FLAT_GSM', 'By GSM \u00d7 one rate (workbook)'],
                  ['PER_COLOUR', 'Per colour, wet, with solvent'],
                ],
                'Per colour is more accurate; the workbook uses the simpler one',
              ],
              [
                'adhesiveCostModel',
                'Adhesive is costed',
                [
                  ['FLAT_GSM', 'By GSM \u00d7 one rate (workbook)'],
                  ['BATCH', 'As a diluted batch, part by part'],
                ],
                '',
              ],
              [
                'emiBasis',
                'EMI is spread over',
                [
                  ['RUN_TIME', 'Running time (workbook)'],
                  ['OCCUPIED', 'Running and setup time'],
                ],
                'The machine is tied up during setup either way',
              ],
              /*
               * The one that decides whether a big order is cheaper. By the
               * minute, nothing on a job is fixed, so 2,000 kg costs what
               * 1,000 kg costs. By the day, the make-ready is the same whatever
               * the order and spreading it is the whole effect.
               */
              [
                'rateModel',
                'The works’ own time is charged',
                [
                  ['PER_MINUTE', 'By the machine minute (workbook)'],
                  ['PER_DAY', 'By the day the job occupies the works'],
                ],
                'By the day is what makes a bigger order cheaper a kilogram',
              ],
              /*
               * The sixth switch, and the one the works asked for in November
               * 2026. Their sheet charges a standup zipper the zipper figure
               * ALONE — no making charge anywhere in its chain — while the
               * bands were charging Rs 25 a kilogram on top of it.
               */
              [
                'pouchMakingModel',
                'Pouch making is charged',
                [
                  ['PER_STYLE', 'By the style’s own rate (the works’ sheet)'],
                  ['BANDS', 'By the Rs 20/25/30 bands, zipper on top'],
                ],
                'The style’s rate replaces the band; it is not added to it',
              ],
              [
                'marginBasis',
                'Margin is taken on',
                [
                  ['MATERIAL_ONLY', 'Materials only (workbook)'],
                  ['TOTAL_COST', 'The whole cost'],
                ],
                'Materials only earns nothing on labour or power',
              ],
            ] as [keyof AppSettings, string, [string, string][], string][]
          ).map(([key, label, options, hint]) => (
            <Field key={key} label={label} htmlFor={key} hint={hint || undefined}>
              <Select
                id={key}
                value={String(draft[key] ?? '')}
                onChange={(event) => set(key, event.target.value)}
                disabled={!canEdit}
              >
                {options.map(([value, text]) => (
                  <option key={value} value={value}>
                    {text}
                  </option>
                ))}
              </Select>
            </Field>
          ))}

          <Field
            label="Adhesive split"
            htmlFor="adhesiveSplitRatio"
            hint="The workbook takes solids from the batch above and the split from this"
          >
            <Select
              id="adhesiveSplitRatio"
              value={draft.adhesiveSplitRatio}
              onChange={(event) => set('adhesiveSplitRatio', event.target.value)}
              disabled={!canEdit}
            >
              {ADHESIVE_BATCHES.map((batch) => (
                <option key={batch.ratio} value={batch.ratio}>
                  {batch.ratio}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        {canEdit ? (
          <div className="border-ink-200 mt-5 flex justify-end border-t pt-4">
            <Button onClick={() => void save()} loading={update.isPending}>
              Save costing figures
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  );
}

export { MACHINE_KINDS };

/**
 * **The margin table, which is how the works asks more of a small order.**
 *
 * One line of text rather than numbered fields, because the shape of the
 * table is the works' to change: three slabs today, four next year. The field
 * reads it back in words underneath — a table nobody can check is a table
 * that prices quotations wrongly for a month before anyone notices, and
 * `300:20, 500:17, 1000:15` is not something to read twice and trust.
 *
 * It refuses rather than guesses. Anything unreadable leaves the works' own
 * table in force, and says so here, where it can still be put right.
 */
function MarginTable({
  draft,
  set,
  canEdit,
}: {
  draft: AppSettings;
  set: (key: keyof AppSettings, value: string | number) => void;
  canEdit: boolean;
}) {
  const typed = String(draft.marginSlabs ?? '');
  const slabs = parseMarginSlabs(typed);

  const bands: MarginBands | null = slabs
    ? {
        slabs,
        taperStepKg: Number(draft.marginTaperStepKg) || 0,
        taperStepPercent: Number(draft.marginTaperStepPercent) || 0,
        floorPercent: Number(draft.marginFloorPercent) || 0,
      }
    : null;

  const taper = bands && bands.taperStepKg > 0 && bands.taperStepPercent > 0;

  return (
    <div className="sm:col-span-3">
      <Field
        label="Margin by volume"
        htmlFor="marginSlabs"
        hint="Weight, then the margin up to and including it"
        error={
          slabs ? undefined : 'Cannot read that table, so the works’ own is being used instead'
        }
      >
        <Input
          id="marginSlabs"
          value={typed}
          invalid={!slabs}
          onChange={(event) => set('marginSlabs', event.target.value)}
          disabled={!canEdit}
          placeholder="300:20, 500:17, 1000:15"
        />
      </Field>

      {/* Said back in words. The office checks this, not the colons. */}
      {bands ? (
        <p className="text-ink-500 mt-1.5 text-sm">
          {bands.slabs
            .map((slab) => `up to ${formatNumber(slab.upToKg)} kg → ${slab.percent}%`)
            .join(' · ')}
          {taper
            ? ` · then ${bands.taperStepPercent}% less every ${formatNumber(bands.taperStepKg)} kg,` +
              ` down to ${bands.floorPercent}% at ${formatNumber(marginFloorReachedAtKg(bands))} kg`
            : ''}
        </p>
      ) : null}
    </div>
  );
}

/**
 * **Does a day of the works actually cover the bank?**
 *
 * Under the day model the EMI field is multiplied by zero: the bank is paid
 * out of `worksDayCost`, which is meant to be the whole crew and the bank.
 * Nothing said so on the screen, and the two figures drifted until a day of
 * the works cost less a month than the bank it was supposed to contain — which
 * is not a rounding error, it is every quotation under-recovering the loan.
 *
 * So the screen does the one multiplication nobody was doing, and says what it
 * found. It refuses nothing: these are the works' figures and there may be a
 * reason. It just stops the contradiction being invisible.
 */
function BankCheck({ draft }: { draft: AppSettings }) {
  const perDay = Number(draft.worksDayCost ?? 0);
  const days = Number(draft.workingDaysPerMonth ?? 0);
  const emi = Number(draft.emiPerMonth ?? 0);
  if (draft.rateModel !== 'PER_DAY' || perDay <= 0 || days <= 0 || emi <= 0) return null;

  const monthly = perDay * days;
  const short = emi >= monthly;

  return (
    <p
      className={cn(
        'col-span-full rounded-[var(--radius-md)] border px-3 py-2.5 text-xs',
        short
          ? 'border-danger-200 bg-danger-50 text-danger-800'
          : 'border-ink-200 bg-ink-50 text-ink-600',
      )}
    >
      The works is on the day model, so the bank is recovered inside the day cost and the EMI figure
      above does not reach a quotation. {formatRs(perDay)} a day x {formatNumber(days, 0)} days is{' '}
      {formatRs(monthly)} a month
      {short ? (
        <>
          , which is less than the {formatRs(emi)} bank it has to contain — before a single wage.
          One of the two figures needs raising.
        </>
      ) : (
        <>, of which the bank is {formatRs(emi)}. The rest is the crew.</>
      )}
    </p>
  );
}
