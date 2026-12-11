"""
Fills the template from the works' own workbook and nothing else.

Every value comes off the *Jobs Data* sheet of `Production manegment
May-2025.xlsx`. Where that sheet says nothing, the cell is left empty — no
figure is inferred, carried over from the ERP or guessed from a job name. The
CHECK column then asks for whatever is missing, which is the honest state of
the data.

    python3 docs/import-templates/fill-from-sheet.py

  SOURCE_WORKBOOK      where the works' workbook is          (default ~/Downloads)
  CUSTOMER_OVERRIDES   hand corrections to the customer column
  TEMPLATE_FILLED_OUT  where to write                        (default beside this file)

The ERP-assisted variant is fill-template.py, which adds the company each job
belongs to as the old import worked it out.
"""
import collections
import os
import subprocess
import sys

from openpyxl import load_workbook

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sheet_source as S                                         # noqa: E402

HERE = S.HERE
SOURCE = os.environ.get('SOURCE_WORKBOOK',
                        os.path.expanduser('~/Downloads/Production manegment May-2025.xlsx'))
OUT = os.environ.get('TEMPLATE_FILLED_OUT',
                     os.path.join(HERE, 'yuva-job-data-filled.xlsx'))
SPARE = 60                                       # empty rows left for new jobs

# Job columns, template header -> source key. Everything the sheet holds and
# the template has a home for; the audit at the end proves nothing else does.
TEXTS = [('Job name', 'jobName'), ('Form', 'jobType'), ('Pouch type', 'pouchType'),
         ('Pouch style', 'pouchSubType'), ('Poly type', 'polyType'),
         ('Printing type', 'printingType'), ('Final direction', 'direction'),
         ('Design name', 'design'), ('Colours', 'jobColours'),
         ('Cylinder supplier', 'cylinderParty'), ('Up 1', 'up1'), ('Up 2', 'up2'),
         ('Viscosity', 'viscosity'), ('Pouch plate size', 'pouchPlateSize'),
         ('Single roll weight', 'singleRollWeight'), ('D punch', 'dPunch'),
         ('D punch top size', 'dPunchTop'), ('Gusset', 'gusset'),
         ('Gusset size', 'gussetSize'), ('V notch', 'vNotch'), ('Notes', 'notes')]
NUMS = [('PET micron', 'petMicron'), ('Metallised PET micron', 'metPetMicron'),
        ('Poly micron', 'polyMicron'), ('Number of layers', 'layer'),
        ('Design height (mm)', 'designHeight'), ('Design open width (mm)', 'designWidth'),
        ('Ups', 'ups'), ('Total cylinders', 'totalCylinders'), ('Ink GSM', 'inkGsm'),
        ('Poly GSM', 'polyGsm'), ('Adhesive GSM', 'adhesiveGsm'),
        ('Coating GSM', 'coatingGsm'), ('Rubber size', 'rubberSize'),
        ('Cylinder cell', 'cylinderCell'), ('Cylinder dia / repeat', 'cylinderDia'),
        ('Pouch height (mm)', 'pouchHeight'), ('Pouch open width (mm)', 'pouchWidth')]

# The sheet's own columns that the template deliberately has no cell for.
CALCULATED = ['petGsm', 'metPetGsm', 'compositeGsm', 'pouchesPerKg']
NO_HOME = ['up3', 'up4', 'up2Width', 'up2Height', 'up3Width']
# Columns that end up on the Customers sheet instead.
CUSTOMER_KEYS = ['company', 'taluka', 'district', 'pincode', 'mobile', 'email', 'gstin']

# Where a value was dragged sideways across the up and notes columns, the same
# text lands in cells that cannot all mean it — a flavour name as an open
# width. Three or more of them holding one string is a fill handle, not data.
DRAGGED_ACROSS = ['up3', 'up4', 'notes', 'up2Width', 'up2Height', 'up3Width']
DRAG_MIN = 3


def dragged_values(ws, r):
    seen = collections.Counter(v for v in (S.txt(ws, r, k) for k in DRAGGED_ACROSS) if v)
    return {v for v, n in seen.items() if n >= DRAG_MIN}


def open_source(path=None):
    path = path or SOURCE
    if not os.path.exists(path):
        sys.exit(f'cannot find the works\' workbook at {path}\n'
                 f'set SOURCE_WORKBOOK to where it is')
    src = load_workbook(path, data_only=True)['Jobs Data']
    return src, S.data_rows(src)


def customers_from_sheet(src, rows):
    """The Customers sheet, out of the one column that holds a whole customer.

    Returns the customer records and, for each row that names one, which
    customer it is — the only company any job gets from the sheet itself.
    """
    overrides = S.local_overrides()
    if not overrides:
        print('  ! no customer-overrides.local.json — six company names will be')
        print('    split at a street word. See the README.')

    known, conflicts = {}, []
    row_company = {}
    for r in rows:
        blob = S.txt(src, r, 'company')
        if not blob:
            continue
        parsed = S.parse_customer(blob, overrides)
        if parsed is None:
            S.tally['customer column held something that is not a customer'] += 1
            continue
        # The newest rows put these in columns of their own, which beats
        # anything read out of the blob.
        for key, field in (('taluka', 'city'), ('district', 'district'),
                           ('pincode', 'pincode'), ('mobile', 'mobile'),
                           ('email', 'email'), ('gstin', 'gstNumber')):
            v = S.txt(src, r, key)
            if v:
                parsed[field] = v
        name = parsed['companyName']
        row_company[r] = name
        if name not in known:
            known[name] = dict(parsed)
            continue
        # The same company on another row: take anything the first row lacked,
        # and note where the two rows disagree rather than picking silently.
        held = known[name]
        for f in ('contactPerson', 'address', 'city', 'district', 'pincode',
                  'mobile', 'altPhone', 'email', 'gstNumber'):
            new = str(parsed.get(f, '')).strip()
            if not new:
                continue
            if not str(held.get(f, '')).strip():
                held[f] = new
            elif S.norm(held[f]) != S.norm(new):
                conflicts.append((name, f, held[f], new, r))

    S.scrub_test_contacts(list(known.values()))
    customers = sorted(known.values(), key=lambda c: c['companyName'].lower())
    return customers, row_company, conflicts


def write_workbook(src, rows, customers, company_for, out=None, extra_tally=None):
    """Writes a copy of the template with these jobs and customers in it."""
    OUT = out or globals()['OUT']
    conflicts = extra_tally or []

    # --- the skeleton, at the right size -----------------------------------
    env = dict(os.environ, TEMPLATE_OUT=OUT, TEMPLATE_EXAMPLE='0',
               TEMPLATE_ROWS=str(max(len(rows), len(customers)) + SPARE))
    subprocess.run([sys.executable, os.path.join(HERE, 'build-template.py')],
                   check=True, env=env, stdout=subprocess.DEVNULL)

    wb = load_workbook(OUT)
    J, K = wb['Jobs'], wb['Customers']
    jcol = {str(J.cell(2, c).value).replace(' ★', ''): c for c in range(1, J.max_column + 1)}
    kcol = {str(K.cell(2, c).value).replace(' ★', ''): c for c in range(1, K.max_column + 1)}
    written = {id(J): collections.Counter(), id(K): collections.Counter()}
    have = collections.Counter()

    def put(ws, r, cols, header, value):
        if value in (None, ''):
            return
        ws.cell(r, cols[header]).value = value
        written[id(ws)][header] += 1

    # --- customers ---------------------------------------------------------
    for i, c in enumerate(customers):
        r = S.FIRST_ROW + i
        put(K, r, kcol, 'Company name', c['companyName'])
        put(K, r, kcol, 'Contact person', c['contactPerson'])
        put(K, r, kcol, 'Mobile', str(c['mobile']))
        put(K, r, kcol, 'Alternate phone', str(c['altPhone']))
        put(K, r, kcol, 'Email', c['email'])
        put(K, r, kcol, 'Address', c['address'])
        put(K, r, kcol, 'City', c['city'])
        put(K, r, kcol, 'District', c['district'])
        put(K, r, kcol, 'Pincode', str(c['pincode']))
        put(K, r, kcol, 'GSTIN', str(c['gstNumber']))

    # --- jobs, in the sheet's own order ------------------------------------
    dropped = collections.Counter()
    for i, sr in enumerate(rows):
        r = S.FIRST_ROW + i
        drag = dragged_values(src, sr)
        code = S.txt(src, sr, 'jobCode')
        if code:
            have['jobCode'] += 1
        put(J, r, jcol, 'Job code', code)
        put(J, r, jcol, 'Company name', company_for(sr))
        for header, key in TEXTS:
            v = S.txt(src, sr, key)
            if v:
                have[key] += 1
            # Up 1 and Up 2 are not part of the drag: on one row the dragged
            # string is also what genuinely prints on the first up.
            if v and key in DRAGGED_ACROSS and v in drag:
                dropped[f'{key}: one string dragged across {DRAG_MIN}+ columns'] += 1
                continue
            put(J, r, jcol, header, v)
        for header, key in NUMS:
            v = S.num(src, sr, key)
            if v is not None:
                have[key] += 1
            put(J, r, jcol, header, v)

    wb.save(OUT)

    # --- what went where ---------------------------------------------------
    #
    # Counted as the rows were read, not by reading them again: a second pass
    # would tally every respelling and every rebuilt date twice over.
    #
    def real(key):
        if key in have:
            return have[key]
        n = 0
        for r in rows:
            v = S.raw(src, r, key)
            if v is None:
                continue
            if str(v).strip().lower() in S.BLANK:
                continue
            if str(v).strip().lower() in S.BLANK_PER_COLUMN.get(key, ()):
                continue
            n += 1
        return n

    print(f'\n{len(rows)} jobs and {len(customers)} customers written to')
    print(f'  {OUT}\n')
    print(f'  {"source column":<38} {"has":>5} {"written":>8}   template column')
    pairs = ([('jobCode', 'Job code')] + [(k, h) for h, k in TEXTS]
             + [(k, h) for h, k in NUMS])
    for key, header in pairs:
        n, got = real(key), written[id(J)][header]
        flag = '' if n == got else '   <-- check'
        print(f'  {key:<38} {n:>5} {got:>8}   {header}{flag}')
    for key in CALCULATED:
        print(f'  {key:<38} {real(key):>5} {"-":>8}   the template calculates it')
    for key in NO_HOME:
        print(f'  {key:<38} {real(key):>5} {"-":>8}   no column in the template')
    for key in CUSTOMER_KEYS:
        print(f'  {key:<38} {real(key):>5} {"-":>8}   Customers sheet')
    print(f'  {"(company on a job)":<38} {"":>5} '
          f'{written[id(J)]["Company name"]:>8}   Company name')
    print(f'  {"(company, one row each)":<38} {len(customers):>5} '
          f'{written[id(K)]["Company name"]:>8}   Customers: Company name')

    print()
    for what, n in sorted(S.tally.items()):
        print(f'  {n:>5}  {what}')
    for what, n in sorted(dropped.items()):
        print(f'  {n:>5}  {what}')
    if conflicts:
        print(f'\n  {len(conflicts)} place(s) where two rows disagree about one company; '
              f'the first row won:')
        for name, f, held, new, r in conflicts:
            print(f'    {name}: {f} = {held!r}, but row {r} says {new!r}')


def main():
    src, rows = open_source()
    customers, row_company, conflicts = customers_from_sheet(src, rows)
    write_workbook(src, rows, customers, lambda r: row_company.get(r, ''),
                   extra_tally=conflicts)


if __name__ == '__main__':
    main()
