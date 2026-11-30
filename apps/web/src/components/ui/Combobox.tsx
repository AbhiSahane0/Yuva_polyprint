import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import type { UseFormRegisterReturn } from 'react-hook-form';
import { cn } from '@/lib/utils';

/**
 * A text field with a dropdown of suggestions, which still accepts anything
 * typed into it.
 *
 * This replaces the native `<datalist>`. A datalist works, but the browser
 * draws its own arrow and its own popup, neither of which can be styled — so
 * next to our selects it looked like a different control from a different
 * application. Everything here is ours, so the two match.
 *
 * The field stays registered with react-hook-form as a normal input; picking a
 * suggestion writes through `onPick` so validation and dirty-tracking behave
 * exactly as they do when the value is typed.
 */
/**
 * An option whose text is not its identity.
 *
 * Needed wherever two rows can read the same. Two of this works' designs share
 * both a name and a job code — the source spreadsheet reuses codes — so a list
 * keyed on what is written would quietly pick the wrong one. Plain strings are
 * still accepted, and are their own key.
 */
export interface ComboboxOption {
  key: string;
  label: string;
  /** A second line, when the label alone does not explain the row. */
  description?: string;
}

interface ComboboxProps {
  id: string;
  options: readonly string[] | readonly ComboboxOption[];
  /**
   * React Hook Form mode: the input stays uncontrolled and `register` owns it.
   *
   * Omit it for a plain controlled field and pass `onChange` instead — the
   * input is then driven by `value`. The two are exclusive: setting `value` on
   * a registered input makes it controlled and fights the form library.
   */
  registration?: UseFormRegisterReturn;
  /** Required when there is no `registration`. */
  onChange?: (value: string) => void;
  /** The picked option's key, which is its label for a plain string list. */
  onPick: (value: string, key: string) => void;
  /** Current field value, used to filter and to mark the active option. */
  value: string;
  placeholder?: string;
  invalid?: boolean;
  /**
   * False when `options` has already been narrowed by whoever supplied it.
   *
   * The local filter matches the typed text against the option strings, which
   * is right for a fixed list and wrong for a server-searched one: the customer
   * search matches a company's brand as well as its name, so typing "Ashoka"
   * returns ADF Foods Ltd — and filtering that again by company name threw the
   * only result away.
   */
  filterLocally?: boolean;
  /**
   * A second line under an option, when the label alone does not explain why it
   * is in the list. Used to show the brand a company matched on.
   */
  describe?: (option: string) => string | undefined;
  /**
   * What has already been chosen, drawn inside the field ahead of the box.
   *
   * For the fields that take several answers rather than one. The chosen
   * answers sit in the control itself as chips, so the field stays one control
   * high however many there are — a list underneath grows down the page and
   * pushes everything after it out of sight.
   *
   * **Passing it at all puts this field in chip mode, including when there is
   * nothing to show yet.** The structure must not depend on how many chips
   * there are: when the box appeared only once the first chip did, the input
   * moved into a new parent, React unmounted and remounted it, and the field
   * lost focus the instant the first job was added. The office typed the
   * second name into nothing. So an empty array means an empty chip box, and
   * `undefined` means a plain field.
   */
  chips?: ReactNode;
  /**
   * Off when the list behind the field is empty.
   *
   * A chevron is a promise of something to drop down, and a company the works
   * has never printed for has nothing: clicking it would open nothing. The
   * field still takes anything typed into it.
   */
  showChevron?: boolean;
}

export function Combobox({
  id,
  options,
  registration,
  onChange,
  onPick,
  value,
  placeholder,
  invalid,
  filterLocally = true,
  describe,
  chips,
  showChevron = true,
}: ComboboxProps) {
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  /* One shape inside, whichever the caller passed. */
  const items: ComboboxOption[] = options.map((option) =>
    typeof option === 'string' ? { key: option, label: option } : option,
  );

  // Typing narrows the list; an exact match shows everything again so the user
  // can still see the alternatives.
  const query = value.trim().toLowerCase();
  const exact = items.some((item) => item.label.toLowerCase() === query);
  const filtered =
    !filterLocally || query === '' || exact
      ? items
      : items.filter((item) => item.label.toLowerCase().includes(query));

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (!wrapperRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  function choose(item: ComboboxOption) {
    onPick(item.label, item.key);
    setOpen(false);
    setHighlighted(-1);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape') {
      setOpen(false);
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setHighlighted((current) => {
        const next = current + step;
        if (next < 0) return filtered.length - 1;
        if (next >= filtered.length) return 0;
        return next;
      });
      return;
    }
    if (event.key === 'Enter' && open && highlighted >= 0) {
      const option = filtered[highlighted];
      if (option) {
        // Only swallow the keypress when it actually picks something, so Enter
        // still submits the form otherwise.
        event.preventDefault();
        choose(option);
      }
    }
  }

  /* The prop being given, not the prop having anything in it. See `chips`. */
  const chipMode = chips !== undefined;

  const field = (
    <input
      {...registration}
      id={id}
      type="text"
      role="combobox"
      aria-expanded={open}
      aria-controls={listId}
      aria-autocomplete="list"
      autoComplete="off"
      placeholder={placeholder}
      aria-invalid={invalid || undefined}
      /*
       * Only when the form library is not holding it. `register` writes
       * through a ref, and adding `value` here would make React the owner of
       * a field that already has one.
       */
      {...(registration ? {} : { value })}
      onFocus={() => setOpen(true)}
      onKeyDown={onKeyDown}
      onChange={(event) => {
        if (registration) void registration.onChange(event);
        else onChange?.(event.target.value);
        setOpen(true);
        setHighlighted(-1);
      }}
      className={
        /* With chips the border belongs to the box around them, and the input
           is the bare space left over at the end of the row. */
        chipMode
          ? cn(
              /* px-1.5 + the box's px-2 comes to the px-3.5 a plain control
                 has, so the caret sits where the caret always sits and an
                 empty chip box is indistinguishable from a normal field. */
              'text-ink-900 placeholder:text-ink-400 min-w-[8rem] flex-1 bg-transparent',
              'px-1.5 py-1 text-[15px] focus:outline-none',
            )
          : cn(
              'w-full rounded-[var(--radius-md)] border bg-white px-3.5 py-2.5 text-[15px]',
              'text-ink-900 placeholder:text-ink-400 focus:outline-none focus:ring-2',
              'focus:ring-brand-600/30 focus:border-brand-600',
              showChevron && 'pr-10',
              invalid ? 'border-danger-500' : 'border-ink-200',
            )
      }
    />
  );

  return (
    <div ref={wrapperRef} className="relative">
      {chipMode ? (
        <div
          className={cn(
            'flex w-full flex-wrap items-center gap-1.5 rounded-[var(--radius-md)] border',
            /* The height of a plain control, so a field with no chips in it
               does not sit a few pixels shorter than its neighbours. */
            'min-h-[2.875rem] bg-white px-2 py-1.5',
            'focus-within:ring-brand-600/30 focus-within:border-brand-600 focus-within:ring-2',
            showChevron && 'pr-9',
            invalid ? 'border-danger-500' : 'border-ink-200',
          )}
        >
          {chips}
          {field}
        </div>
      ) : (
        field
      )}

      {showChevron ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label="Show suggestions"
          onClick={() => setOpen((current) => !current)}
          className={cn(
            'text-ink-400 hover:text-ink-700 absolute right-2 cursor-pointer rounded p-1',
            /* A chip box is as tall as its rows, so the chevron stays level
               with the first one rather than drifting down the middle. */
            chipMode ? 'top-1.5' : 'top-1/2 -translate-y-1/2',
          )}
        >
          <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} />
        </button>
      ) : null}

      {open && filtered.length > 0 ? (
        <ul
          id={listId}
          role="listbox"
          className="border-ink-200 absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-[var(--radius-md)] border bg-white py-1 shadow-[var(--shadow-elevated)]"
        >
          {filtered.map((item, index) => {
            const selected = item.label.toLowerCase() === query;
            const description = item.description ?? describe?.(item.label);
            return (
              <li key={item.key}>
                <button
                  type="button"
                  role="option"
                  aria-selected={selected}
                  // mousedown, not click: the input's blur would close the list
                  // before a click ever lands.
                  onMouseDown={(event) => {
                    event.preventDefault();
                    choose(item);
                  }}
                  onMouseEnter={() => setHighlighted(index)}
                  className={cn(
                    'block w-full cursor-pointer px-3.5 py-2 text-left text-sm',
                    index === highlighted ? 'bg-brand-50 text-brand-700' : 'text-ink-700',
                    selected && 'font-semibold',
                  )}
                >
                  {item.label}
                  {/*
                    Why this option is in the list, when its own text does not
                    say. A company found by its brand looks like a mistake
                    without it, and two designs with the same name are only
                    told apart by it.
                  */}
                  {description ? (
                    <span className="text-ink-400 mt-0.5 block text-xs font-normal">
                      {description}
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
