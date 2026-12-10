"""
Fills the template with the jobs the works already has, so they correct rather
than retype.

Two sources, because neither alone is enough:

  * the current workbook  — the freshest job data, 446 rows against the 419 the
    ERP holds from an older CSV export;
  * the ERP's database    — which company each job belongs to. The workbook
    names a company on 93 rows; the import resolved 347 of them, mostly from
    the brand at the front of the job name, and that work is worth keeping.

Row positions have drifted between the two (only 100 of 419 still line up), so
jobs are matched on name first and code second.

    python3 docs/import-templates/fill-template.py
"""
import datetime, json, os, re, subprocess, sys, collections
from openpyxl import load_workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter as L

HERE = os.path.dirname(os.path.abspath(__file__))
SOURCE = os.environ.get('SOURCE_WORKBOOK',
                        '/Users/Abhi/Downloads/Production manegment May-2025.xlsx')
ERP = os.environ.get('ERP_JSON', os.path.join(
    HERE, '..', '..', 'apps', 'api', 'import-reports', 'erp-jobs.json'))
OUT = os.path.join(HERE, 'yuva-job-data-filled.xlsx')
SPARE = 60                                     # empty rows left for new jobs

# ---- the source sheet's columns, 1-based ---------------------------------
C = {
    'jobCode': 1, 'jobName': 2, 'jobType': 3, 'pouchType': 4, 'petMicron': 5,
    'metPetMicron': 6, 'polyMicron': 7, 'polyType': 8, 'direction': 9,
    'printingType': 10, 'designHeight': 11, 'designWidth': 12, 'ups': 13,
    'inkGsm': 14, 'polyGsm': 17, 'adhesiveGsm': 18, 'jobColours': 20,
    'totalCylinders': 21, 'design': 22, 'up1': 23, 'up2': 24, 'rubberSize': 31,
    'cylinderCell': 32, 'cylinderDia': 33, 'dPunch': 34, 'pouchPlateSize': 35,
    'viscosity': 36, 'coatingGsm': 37, 'singleRollWeight': 38, 'layer': 40,
    'pouchSubType': 41, 'pouchHeight': 42, 'pouchWidth': 43, 'dPunchTop': 44,
    'gusset': 45, 'gussetSize': 46, 'vNotch': 47, 'company': 48,
    'cylinderParty': 55,
}

BLANK = {'', 'n/a', 'na', 'n.a.', 'n/a.', '-', '--', 'nil', 'none', '#div/0!',
         'x', 'xx', 'xxx', 'xxxx', '●●●●●', '#value!', '#ref!'}

# Only spelling and case: the same words typed two ways. Anything that would
# change what a cell MEANS is left alone for the works to decide.
SPELLING = {
    'polyType': {'white ldpe': 'White LDPE', 'natural ldpe': 'Natural LDPE',
                 'nat metlocene': 'Nat Metlocene', 'w/o metlocene': 'W/O Metlocene',
                 'natural gp': 'Natural GP', 'pearl bopp': 'Pearl BOPP',
                 'nat ldpe': 'Natural LDPE', 'white  ldpe': 'White LDPE'},
    'printingType': {'revers printing': 'Reverse Printing',
                     'reverse printing': 'Reverse Printing',
                     'surface printing': 'Surface Printing',
                     'blnak': 'Blank', 'blank': 'Blank'},
    'direction': {'readable': 'Readable', 'unreadable': 'Unreadable'},
    'dPunch': {'yes': 'Yes', 'no': 'No'},
    'gusset': {'yes': 'Yes', 'no': 'No'},
    'vNotch': {'yes': 'Yes', 'no': 'No'},
    'jobType': {'pouch form': 'Pouch Form', 'roll form': 'Roll Form'},
}

tally = collections.Counter()


def raw(ws, r, key):
    return ws.cell(r, C[key]).value


def txt(ws, r, key):
    """A text cell, with the sheet's many ways of writing 'nothing' removed."""
    v = raw(ws, r, key)
    if v is None:
        return ''
    if isinstance(v, (datetime.datetime, datetime.date)):
        # Excel read "12-13" as a date the moment it was typed. Month and day
        # are the two halves of the range, in the order they were written.
        tally['ranges rebuilt from a date'] += 1
        return f'{v.month}-{v.day}'
    s = str(v).strip()
    if s.lower() in BLANK:
        return ''
    fixed = SPELLING.get(key, {}).get(s.lower())
    if fixed and fixed != s:
        tally[f'{key} respelt'] += 1
        return fixed
    return fixed or s


def num(ws, r, key):
    v = raw(ws, r, key)
    if isinstance(v, bool) or v is None:
        return None
    if isinstance(v, (int, float)):
        return round(float(v), 3)
    s = str(v).strip().replace(',', '')
    if s.lower() in BLANK:
        return None
    try:
        return round(float(s), 3)
    except ValueError:
        tally[f'{key}: not a number, dropped'] += 1
        return None


def norm(s):
    return re.sub(r'[^a-z0-9]', '', str(s or '').lower())


def works_own_contacts():
    """The addresses the works tests *with*, read from the API's own settings.

    Never written down here: this repository is public, and the office's alert
    address is a real person's.
    """
    found = set()
    env_path = os.path.join(HERE, '..', '..', 'apps', 'api', '.env')
    values = {}
    if os.path.exists(env_path):
        for raw_line in open(env_path, encoding='utf-8'):
            line = raw_line.strip()
            if not line or line.startswith('#') or '=' not in line:
                continue
            k, v = line.split('=', 1)
            values[k.strip()] = v.strip().strip('"').strip("'")
    for key in ('OFFICE_ALERT_EMAIL', 'OFFICE_WHATSAPP', 'MAIL_FROM', 'MAIL_REPLY_TO'):
        v = os.environ.get(key) or values.get(key, '')
        v = v.strip()
        if not v:
            continue
        if '<' in v and '>' in v:                     # Name <addr@host>
            v = v[v.index('<') + 1:v.index('>')]
        found.add(v.lower())
        digits = re.sub(r'\D', '', v)
        if len(digits) >= 10:
            found.add(digits[-10:])                   # however the number was written
    return found


def scrub_test_contacts(customers):
    """Takes the works' own test address off a customer record.

    Four of their customers carry the office's own alert email in place of
    their own, because quotations had to reach a real inbox while the sending
    was being built. Sending that out to the client would publish a personal
    address and tell them nothing about their customer. Blanked, the CHECK
    column asks for the real one instead.
    """
    own = works_own_contacts()
    shared = collections.Counter()
    for c in customers:
        for f in ('email', 'mobile', 'altPhone'):
            v = str(c.get(f, '')).strip().lower()
            if v and v not in BLANK:
                shared[v] += 1

    for c in customers:
        for f in ('email', 'mobile', 'altPhone'):
            v = str(c.get(f, '')).strip()
            if not v or v.lower() in BLANK:
                continue
            digits = re.sub(r'\D', '', v)
            is_own = v.lower() in own or (len(digits) >= 10 and digits[-10:] in own)
            # A contact on three unrelated companies is a test value, not a
            # customer's. Kept as a net in case the office tests with another.
            is_shared = shared[v.lower()] >= 3
            if is_own or is_shared:
                c[f] = 'NA'
                why = "the works' own test address" if is_own else 'shared by three companies'
                tally[f'{f} removed from a customer ({why})'] += 1
                print(f'  scrubbed {f} on {c["companyName"]}: {why}')


def main():
    src = load_workbook(SOURCE, data_only=True)['Jobs Data']
    rows = [r for r in range(3, src.max_row + 1)
            if any(src.cell(r, c).value not in (None, '') for c in range(1, 56))]

    erp = json.load(open(ERP)) if ERP and os.path.exists(ERP) else {'jobs': [], 'customers': []}

    # --- which company each job belongs to --------------------------------
    #
    # In confidence order, and the order matters: the ERP holds some companies
    # the sheet named outright and parsed properly ("Maharaja Atta, Hare Ram
    # Agencies, ..." -> "Maharaja Atta (Hare Ram Agencies)"), and others it
    # merely guessed from the brand at the front of the job name. A guess must
    # never beat a company this sheet states on the row itself.
    #
    #   1. an ERP match whose customer the sheet named  (parsed, trustworthy)
    #   2. the company written on this row              (fresher than the ERP)
    #   3. an ERP match the import inferred             (a good guess)
    #
    stores = {'EXPLICIT': ({}, {}), 'INFERRED': ({}, {})}
    clashes = set()
    for j in erp['jobs']:
        co = (j.get('customer') or {}).get('companyName')
        bucket = stores.get(j.get('customerSource'))
        if not co or bucket is None:
            continue
        by_name, by_code = bucket
        for key, store in ((norm(j['jobName']), by_name), (norm(j['jobCode']), by_code)):
            if not key:
                continue
            if key in store and store[key] != co:
                clashes.add((id(store), key))
            store[key] = co
    for bucket in stores.values():
        for store in bucket:
            for sid, key in list(clashes):
                if sid == id(store):
                    store.pop(key, None)

    def company_for(r):
        n, c = norm(raw(src, r, 'jobName')), norm(raw(src, r, 'jobCode'))
        sheet = txt(src, r, 'company')
        sheet_name = sheet.split(',')[0].strip() if sheet else ''

        for source, label in (('EXPLICIT', 'named on the sheet, as the ERP parsed it'),
                              (None, None),
                              ('INFERRED', 'guessed by the ERP from the brand name')):
            if source is None:
                if sheet_name:
                    tally['company read off this row'] += 1
                    return sheet_name
                continue
            by_name, by_code = stores[source]
            if n in by_name:
                tally[f'company {label}'] += 1
                return by_name[n]
            if c in by_code:
                tally[f'company {label} (matched on job code)'] += 1
                return by_code[c]
        tally['NO COMPANY — the works must say'] += 1
        return ''

    jobs = [(r, company_for(r)) for r in rows]

    # Where the sheet names a company and the ERP guessed a different one, the
    # guess was wrong. Worth knowing how often, because those are the rows the
    # old import got wrong and nobody has ever seen.
    for r, chosen in jobs:
        sheet = txt(src, r, 'company')
        if not sheet:
            continue
        guess = stores['INFERRED'][0].get(norm(raw(src, r, 'jobName')))
        if guess and norm(guess) != norm(chosen):
            tally['the ERP had guessed a different company for this row'] += 1

    scrub_test_contacts(erp['customers'])

    # --- customers: the ERP's, plus any the sheet names and it does not ----
    known = {c['companyName']: c for c in erp['customers']}
    for _r, co in jobs:
        if co and co not in known:
            known[co] = {'companyName': co, 'contactPerson': 'NA', 'address': 'NA',
                         'city': 'NA', 'district': 'NA', 'pincode': 'NA', 'mobile': 'NA',
                         'altPhone': 'NA', 'email': 'NA', 'gstNumber': 'NA'}
            tally['customer added from the sheet alone'] += 1
    customers = sorted(known.values(), key=lambda c: c['companyName'].lower())

    # --- build the skeleton at the right size ------------------------------
    env = dict(os.environ, TEMPLATE_OUT=OUT, TEMPLATE_EXAMPLE='0',
               TEMPLATE_ROWS=str(max(len(jobs), len(customers)) + SPARE))
    subprocess.run([sys.executable, os.path.join(HERE, 'build-template.py')],
                   check=True, env=env, stdout=subprocess.DEVNULL)

    wb = load_workbook(OUT)
    J, K = wb['Jobs'], wb['Customers']
    jcol = {str(J.cell(2, c).value).replace(' ★', ''): c for c in range(1, J.max_column + 1)}
    kcol = {str(K.cell(2, c).value).replace(' ★', ''): c for c in range(1, K.max_column + 1)}

    def put(ws, r, cols, header, value):
        if value in (None, ''):
            return
        ws.cell(r, cols[header]).value = value

    # --- customers ---------------------------------------------------------
    for i, c in enumerate(customers):
        r = 3 + i
        clean = lambda k: '' if str(c.get(k, '')).strip().lower() in BLANK else str(c[k]).strip()
        put(K, r, kcol, 'Company name', c['companyName'])
        put(K, r, kcol, 'Contact person', clean('contactPerson'))
        put(K, r, kcol, 'Mobile', clean('mobile'))
        put(K, r, kcol, 'Alternate phone', clean('altPhone'))
        put(K, r, kcol, 'Email', clean('email'))
        put(K, r, kcol, 'Address', clean('address'))
        put(K, r, kcol, 'City', clean('city'))
        put(K, r, kcol, 'District', clean('district'))
        put(K, r, kcol, 'Pincode', clean('pincode'))
        put(K, r, kcol, 'GSTIN', clean('gstNumber'))

    # --- jobs --------------------------------------------------------------
    TEXTS = [('Job name', 'jobName'), ('Form', 'jobType'), ('Pouch type', 'pouchType'),
             ('Pouch style', 'pouchSubType'), ('Poly type', 'polyType'),
             ('Printing type', 'printingType'), ('Final direction', 'direction'),
             ('Design name', 'design'), ('Colours', 'jobColours'),
             ('Cylinder supplier', 'cylinderParty'), ('Up 1', 'up1'), ('Up 2', 'up2'),
             ('Viscosity', 'viscosity'), ('Pouch plate size', 'pouchPlateSize'),
             ('Single roll weight', 'singleRollWeight'), ('D punch', 'dPunch'),
             ('D punch top size', 'dPunchTop'), ('Gusset', 'gusset'),
             ('Gusset size', 'gussetSize'), ('V notch', 'vNotch')]
    NUMS = [('PET micron', 'petMicron'), ('Metallised PET micron', 'metPetMicron'),
            ('Poly micron', 'polyMicron'), ('Number of layers', 'layer'),
            ('Design height (mm)', 'designHeight'), ('Design open width (mm)', 'designWidth'),
            ('Ups', 'ups'), ('Total cylinders', 'totalCylinders'), ('Ink GSM', 'inkGsm'),
            ('Poly GSM', 'polyGsm'), ('Adhesive GSM', 'adhesiveGsm'),
            ('Coating GSM', 'coatingGsm'), ('Rubber size', 'rubberSize'),
            ('Cylinder cell', 'cylinderCell'), ('Cylinder dia / repeat', 'cylinderDia'),
            ('Pouch height (mm)', 'pouchHeight'), ('Pouch open width (mm)', 'pouchWidth')]

    for i, (sr, co) in enumerate(jobs):
        r = 3 + i
        put(J, r, jcol, 'Job code', txt(src, sr, 'jobCode'))
        put(J, r, jcol, 'Company name', co)
        for header, key in TEXTS:
            put(J, r, jcol, header, txt(src, sr, key))
        for header, key in NUMS:
            put(J, r, jcol, header, num(src, sr, key))

    wb.save(OUT)

    print(f'{len(jobs)} jobs and {len(customers)} customers written to')
    print(f'  {OUT}\n')
    for what, n in tally.most_common():
        print(f'  {n:>5}  {what}')


if __name__ == '__main__':
    main()
