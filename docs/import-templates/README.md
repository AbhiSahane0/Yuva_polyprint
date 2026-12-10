# The job data import template

Two workbooks, built from the same definition:

| File                                 | For                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `yuva-job-data-import-template.xlsx` | empty, with one made-up worked example. Give this to anyone entering jobs from scratch. Committed.                                                                                                                                                                                                                   |
| `yuva-job-data-filled.xlsx`          | the same workbook carrying all 446 jobs and 83 customers the works already has, so they correct and extend rather than retype. **Not committed** — it holds every customer's contact person, mobile, address and GSTIN, and this repository is public. Rebuild it with the commands below and hand it over directly. |

## Why they exist

The legacy _Production management May-2025 → Jobs Data_ sheet is what the works
has today, and four things in it cost time on every import:

| In the old sheet                                                                                               | In the template                                                        |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 13 job codes shared by 36 different jobs                                                                       | the CHECK column refuses a repeat                                      |
| `12-13` typed into a General cell became `13 December 2024` — 80 cells across Viscosity and Single roll weight | both are text columns; the fill rebuilds the 80 from the month and day |
| Company, address and mobile mashed into one cell, filled on 93 rows of 446                                     | a Customers sheet, with the Jobs sheet picking from it                 |
| `#DIV/0!` in _No of pouches in Kg_, and six columns of `x` / `xx` / `●●●●●`                                    | derived columns calculate themselves; the placeholder columns are gone |

## Where the columns come from

Every column, dropdown and required field is taken from the ERP's own job form,
[`apps/web/src/features/customers/job-fields.ts`](../../apps/web/src/features/customers/job-fields.ts),
and from the `Job` and `Customer` models. That is deliberate: what the client
types has to land in the database without anyone translating it on the way.

**So the two have to be regenerated together.** Change a dropdown or add a field
to `job-fields.ts` and these workbooks are out of date until you rebuild them.

The worked example in the empty workbook is invented — `Example Foods`, mobile
`9000000000` — for the same reason the filled one is not committed. Never paste
a real customer into it.

## Rebuilding

```bash
python3 docs/import-templates/build-template.py          # the empty one
npm run dump:template-data -w @yuva/api                  # ERP jobs + customers
python3 docs/import-templates/fill-template.py           # the pre-filled one
```

`fill-template.py` reads the current workbook from `~/Downloads` by default
(`SOURCE_WORKBOOK` overrides it) and the ERP dump from
`apps/api/import-reports/erp-jobs.json` (`ERP_JSON` overrides it).

### How a job gets its company

Row positions have drifted between the workbook and the CSV the ERP was built
from — only 100 of 419 still line up — so jobs are matched on name first and
code second, and the answer is taken in confidence order:

1. an ERP match whose customer **the sheet named** (the ERP parsed it properly:
   `Maharaja Atta, Hare Ram Agencies, …` → `Maharaja Atta (Hare Ram Agencies)`) — 80 rows
2. the company **written on that row** of the current sheet — 18 rows
3. an ERP match the import **inferred** from the brand in the job name — 268 rows
4. nothing, so the works must say — 80 rows

The order matters. Taking the ERP's answer first lets a guess overwrite a
company the sheet states outright, which it did on one row before this was
fixed.

### Contact details that are not the customer's

Four customers carry the office's own alert address in place of their own,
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

## What still has to be written

`apps/api/scripts/import-legacy-jobs.ts` reads the _old_ CSV by column position
and guesses the customer from the job name. It cannot read these workbooks. An
importer for the template needs to read the two sheets by header name, match a
job's company against the Customers sheet, and reject any row the CHECK column
would have flagged.
