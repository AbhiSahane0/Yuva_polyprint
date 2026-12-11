# The job data import template

One definition, three workbooks:

| File                                           | For                                                                                                                                                          |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `yuva-job-data-import-template.xlsx`           | empty, with one made-up worked example. Give this to anyone entering jobs from scratch. Committed.                                                           |
| `yuva-job-data-filled.xlsx`                    | the works' own 446 jobs and 37 customers, taken off their _Jobs Data_ sheet and nothing else. Blank wherever that sheet is blank. **Not committed.**         |
| `yuva-job-data-filled-with-erp-companies.xlsx` | the same, except the company on each job is filled in as the ERP worked it out — a guess on 269 rows, which is why it is a separate file. **Not committed.** |

The two filled workbooks hold every customer's contact person, mobile, address
and GSTIN, and this repository is public. Rebuild them with the commands below
and hand them over directly. The worked example in the empty one is invented
for the same reason.

## Why they exist

The legacy _Production management May-2025 → Jobs Data_ sheet is what the works
has today, and these cost time on every import:

| In the old sheet                                                                                               | In the template                                                        |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 22 job codes shared by 62 differently-named jobs, over 64 rows; 21 rows with no code at all                    | the CHECK column refuses a repeat and asks for a missing one           |
| `12-13` typed into a General cell became `13 December 2024` — 80 cells across Viscosity and Single roll weight | both are text columns; the fill rebuilds the 80 from the month and day |
| Company, address and mobile mashed into one cell, filled on 93 rows of 446                                     | a Customers sheet, with the Jobs sheet picking from it                 |
| `#DIV/0!` in _No of pouches in Kg_, and six columns of `x` / `xx` / `●●●●●`                                    | derived columns calculate themselves; the placeholder columns are gone |

## Where the columns come from

Every column, dropdown and required field is taken from the ERP's own job form,
[`apps/web/src/features/customers/job-fields.ts`](../../apps/web/src/features/customers/job-fields.ts),
and from the `Job` and `Customer` models. That is deliberate: what the client
types has to land in the database without anyone translating it on the way.

**So all three have to be regenerated together.** Change a dropdown or add a
field to `job-fields.ts` and these workbooks are out of date until you rebuild
them.

## Rebuilding

```bash
python3 docs/import-templates/build-template.py     # the empty one
python3 docs/import-templates/fill_from_sheet.py    # their 446 jobs
```

```bash
npm run dump:template-data -w @yuva/api             # the ERP's companies
python3 docs/import-templates/fill_template.py      # ... added to the same fill
```

`SOURCE_WORKBOOK` says where the works' workbook is (default `~/Downloads`),
`TEMPLATE_FILLED_OUT` where to write, `ERP_JSON` where the dump is.

`sheet_source.py` holds everything about reading their sheet — the column map,
the many ways it writes "nothing", the spelling fixes, and the splitting of the
customer column — so both fills read it identically.

### Six company names that no rule can split

`Comapny Name, Address & Mobile` runs the company into the address, and an
Indian place name often ends in the very word that marks an address: _Hari Om
**Nagar**_, _Walekar **Wadi**_, _Swatantrya **Chowk**_, _Devthan **Road**_. Cut
there and the name keeps half the street.

Six of the 42 strings need saying by hand. They live in
`customer-overrides.local.json`, keyed on the exact source string — and that
file is **not committed**, because the key is a customer's address. Without it
the fill still runs and says so; six companies simply come out cut short. Ask
whoever built the file for a copy, or correct the six on the Customers sheet.

### What the fill will not do

- **No company is guessed.** The sheet names one on 90 of 446 rows, so 356 rows
  come out blank and the CHECK column asks for the company. `fill_template.py`
  is the variant that fills the ERP's guesses in.
- **Nothing is invented to satisfy a required field.** 21 rows have no job
  code, 2 have no name; they stay empty and get flagged.
- **`Design` is empty in their sheet** — all 446 rows — so _Design name_ comes
  out empty too. What they actually type as the design is in _Up 1_.
- **One string dragged sideways is not data.** On 8 rows the same flavour name
  sits in _Up 3_, _Up 4_, _Notes_, _Up 2 open width_, _Up 2 height_ and _Up 3
  open width_ — a fill handle pulled across six columns, one of which is a
  width. Where one string holds three or more of those columns it is dropped,
  which leaves 3 real notes out of 11. _Up 1_ and _Up 2_ are never dropped:
  on one of those rows the same name is genuinely what prints on the first up.
- **Up 3, Up 4 and the three up widths have no column in the template.** The
  ERP has the fields; add them to `build-template.py` if the works starts
  recording them. Nothing was lost — the only values in those five columns
  were the dragged string.

### Contact details that are not the customer's

A few customers carry the office's own alert address in place of their own,
because quotations had to reach a real inbox while sending was being built.
`scrub_test_contacts` blanks any contact matching `OFFICE_ALERT_EMAIL`,
`OFFICE_WHATSAPP`, `MAIL_FROM` or `MAIL_REPLY_TO`, read from `apps/api/.env` at
run time — never written down here, because this repository is public and that
address is a real person's. A contact shared by three unrelated companies is
blanked too, as a net. Every scrub is printed; none is silent.

### Eight GSM figures the formulas will correct

The template calculates PET GSM and Metallised PET GSM as micron × 1.4, which
holds on every row of the old sheet but eight. All eight are entry errors, not
a different rule — 0 microns carrying a weight, or a poly figure typed into the
PET column:

| Source row    | Job                                                                | What is wrong                      |
| ------------- | ------------------------------------------------------------------ | ---------------------------------- |
| 105, 188, 372 | Prince Green Pease 1kg., Satwik Kulfi, Malpani Zipper Sample Pouch | 0 micron but 16.8 GSM              |
| 169, 251, 252 | Cholke Dahi 500gm., Suprabha Soyabean Oil 800ml and 500ml          | PET at 80 and 95 micron with 0 GSM |
| 374           | Navale Paneer 1kg.                                                 | 12 micron Met PET with 0 GSM       |
| 122           | Plant Pro Efisoil Superbia                                         | 8 micron PET with 16.8 GSM         |

### Proving a fill went in straight

Both fills end with a table of every source column: how many rows hold a real
value, how many were written, and which template column they went to. Anything
that does not match is marked, and the only one that should ever differ is
_Notes_.

## What still has to be written

`apps/api/scripts/import-legacy-jobs.ts` reads the _old_ CSV by column position
and guesses the customer from the job name. It cannot read these workbooks. An
importer for the template needs to read the two sheets by header name, match a
job's company against the Customers sheet, and reject any row the CHECK column
would have flagged.
