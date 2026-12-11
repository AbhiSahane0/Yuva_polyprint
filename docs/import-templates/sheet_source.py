"""
Reading the works' own *Production management* workbook, Jobs Data sheet.

Everything here is about that sheet and nothing about where the data is going,
so both fill scripts share it:

  * fill-from-sheet.py  — the sheet alone, blank wherever the sheet is blank;
  * fill-template.py    — the same, plus the company each job belongs to as the
    ERP worked it out.

No customer of theirs is named in this file. The repository is public, and the
sheet is the only place that data lives. Where a name needs correcting by hand,
`local_overrides` reads it from a file that is never committed.
"""
import collections
import datetime
import json
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))

# ---- the source sheet's columns, 1-based ---------------------------------
C = {
    'jobCode': 1, 'jobName': 2, 'jobType': 3, 'pouchType': 4, 'petMicron': 5,
    'metPetMicron': 6, 'polyMicron': 7, 'polyType': 8, 'direction': 9,
    'printingType': 10, 'designHeight': 11, 'designWidth': 12, 'ups': 13,
    'inkGsm': 14, 'petGsm': 15, 'metPetGsm': 16, 'polyGsm': 17,
    'adhesiveGsm': 18, 'compositeGsm': 19, 'jobColours': 20,
    'totalCylinders': 21, 'design': 22, 'up1': 23, 'up2': 24, 'up3': 25,
    'up4': 26, 'notes': 27, 'up2Width': 28, 'up2Height': 29, 'up3Width': 30,
    'rubberSize': 31, 'cylinderCell': 32, 'cylinderDia': 33, 'dPunch': 34,
    'pouchPlateSize': 35, 'viscosity': 36, 'coatingGsm': 37,
    'singleRollWeight': 38, 'pouchesPerKg': 39, 'layer': 40,
    'pouchSubType': 41, 'pouchHeight': 42, 'pouchWidth': 43, 'dPunchTop': 44,
    'gusset': 45, 'gussetSize': 46, 'vNotch': 47, 'company': 48,
    'taluka': 49, 'district': 50, 'pincode': 51, 'mobile': 52, 'email': 53,
    'gstin': 54, 'cylinderParty': 55,
}
LAST_COL = 55
FIRST_ROW = 3

BLANK = {'', 'n/a', 'na', 'n.a.', 'n/a.', '-', '--', 'nil', 'none', '#div/0!',
         'x', 'xx', 'xxx', 'xxxx', '●●●●●', '#value!', '#ref!'}

# A handful of columns say "nothing here" with a word that means something
# elsewhere. "No" under *Cylinder party Name* means no outside engraver, not a
# supplier called No.
BLANK_PER_COLUMN = {'cylinderParty': {'no', 'yes', 'party'}}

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
    'cylinderParty': {'techno plast': 'Techno Plast', 'shilp gravures': 'Shilp Gravures',
                      'techno engineering': 'Techno Engineering',
                      'afflatus gravures': 'Afflatus Gravures'},
}

tally = collections.Counter()


# ---- cells ---------------------------------------------------------------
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
        tally['ranges rebuilt from a date Excel made of them'] += 1
        return f'{v.month}-{v.day}'
    s = str(v).strip()
    if s.lower() in BLANK or s.lower() in BLANK_PER_COLUMN.get(key, ()):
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


def data_rows(ws):
    return [r for r in range(FIRST_ROW, ws.max_row + 1)
            if any(ws.cell(r, c).value not in (None, '') for c in range(1, LAST_COL + 1))]


def norm(s):
    return re.sub(r'[^a-z0-9]', '', str(s or '').lower())


# ---- the one column that holds a whole customer --------------------------
#
# "Comapny Name, Address & Mobile" mixes company, postal address and phone
# numbers with no consistent separator, and the sheet has two generations of it
# — the newest rows put taluka, district, pincode and mobile in columns of their
# own, the older ones leave everything in the blob.
#
PHONE_LABEL = re.compile(
    r'\b(?:mob(?:ile)?|mb|contact|cont|ph|phone|tel|cell)\b\s*\.?\s*(?:no\.?|number)?\s*[.:-]?\s*', re.I)
LEGAL_SUFFIX = re.compile(
    r'^(.*?\b(?:pvt\.?\s*ltd\.?|private\s+limited|p\.?\s*ltd\.?|limited|ltd\.?|llp|foundation))', re.I)
ADDRESS_MARKER = re.compile(
    r'\b(?:add\s*:|a/p\b|at\.?\s*post\.?|at\s+post|gat\s+no|plot\s+no|sr\s+no|r\s+no'
    r'|survey\s+no|near\b|opp\.?\b|behind\b|midc\b|road\b|marg\b|chowk\b|nagar\b'
    r'|wadi\b|mala\b|tal\.?\b|dist\.?\b|taluka\b|district\b|state\s+highway)', re.I)
# A second name that is the legal entity behind a brand, not an address:
# "<brand>, <entity>, <street>, ..." is one customer, as the ERP already
# records it — "<brand> (<entity>)".
ENTITY = re.compile(
    r'\b(?:agenc(?:y|ies)|industr(?:y|ies)|enterprises?|foods?|traders?|agro|dairy'
    r'|mill|udyog|products?|company|corporation|distributors?|sales|marketing'
    r'|pvt|ltd|limited)\b', re.I)
CONTACT_PERSON = re.compile(
    r'\b(?:mr\.?|mrs\.?|ms\.?|shri\.?|smt\.?)\s+([A-Za-z][A-Za-z.\s]{2,40}?)(?=,|\.|$|\s+mob|\s+mb)', re.I)
DISTRICT = re.compile(
    r'\bdist(?:rict)?\.?\s*[:-]?\s*([A-Za-z\'\s]{3,30}?)(?=\s*(?:,|\.|\d|$|mob|mb\b|pin))', re.I)
TALUKA = re.compile(
    r'\btal(?:uka)?\.?\s*[:-]?\s*([A-Za-z\'\s]{3,30}?)(?=\s*(?:,|\.|\d|$|dist|mob|mb\b))', re.I)
PINCODE = re.compile(r'\b(?:pin\s*(?:code)?\s*)?(\d{3}\s?\d{3})\b', re.I)
PINCODE_IN_PHONES = re.compile(r'\bpin\s*(?:code)?\s*:?\s*\d{3}\s?\d{3}\b', re.I)
TRAILING_STATE = re.compile(r'\s+(?:maharashtra|gujarat|karnataka|india)\s*$', re.I)
NOT_A_CUSTOMER = [re.compile(p, re.I) for p in
                  (r'^both side v ?no?utch$', r'^x+$', r'^n/?a\.?$', r'^-+$')]
LEADING_ADD = re.compile(r'^add\s*:\s*', re.I)


def tidy(s):
    return re.sub(r'[\s,;.-]+$', '', re.sub(r'^[\s,;.-]+', '', re.sub(r'\s+', ' ', s or ''))).strip()


def _balance_brackets(name, whole):
    """Don't cut a company name inside its own brackets.

    "Shree Plastic (Sankul Agro Industries Pvt. Ltd.)" ends in a legal suffix
    that sits *inside* the bracket, so the obvious cut leaves the ")" behind as
    an address.
    """
    if name.count('(') <= name.count(')'):
        return name
    close = whole.find(')', len(name))
    return whole[:close + 1] if close != -1 else name


def _phones(blob):
    m = PHONE_LABEL.search(blob)
    if not m:
        return '', '', blob
    section = PINCODE_IN_PHONES.sub(' ', blob[m.start():])
    numbers = [re.sub(r'\D', '', t) for t in re.split(r'[\s,;/]+', section)]
    numbers = [n for n in numbers if len(n) >= 6]
    fixed = []
    for n in numbers:
        if len(n) == 12 and n.startswith('91'):
            n = n[2:]
        elif len(n) == 11 and n.startswith('0'):
            n = n[1:]
        if n not in fixed:
            fixed.append(n)
    mobiles = [n for n in fixed if len(n) == 10 and n[0] in '6789']
    others = [n for n in fixed if n not in mobiles]
    return (mobiles[0] if mobiles else ''), ', '.join(mobiles[1:] + others), blob[:m.start()]


def _split_name(text):
    """company, address — in order of how much the signal can be trusted."""
    s = tidy(text)
    if not s:
        return '', ''

    # 1. a legal-entity suffix
    m = LEGAL_SUFFIX.match(s)
    if m and len(tidy(m.group(1))) <= 60:
        name = _balance_brackets(tidy(m.group(1)), s)
        return name, tidy(s[len(name):])

    # 2. the first comma, when what precedes it reads as a name and not an
    #    address — the shape the newest rows of the sheet use
    pieces = [tidy(p) for p in s.split(',')]
    if len(pieces) >= 2 and len(pieces[0]) >= 3 and not ADDRESS_MARKER.search(pieces[0]):
        name, rest = pieces[0], pieces[1:]
        if (len(rest) >= 2 and not ADDRESS_MARKER.search(rest[0])
                and ENTITY.search(rest[0]) and len(rest[0]) <= 40):
            name, rest = f'{name} ({rest[0]})', rest[1:]
            tally['brand and legal entity folded into one name'] += 1
        return name, tidy(', '.join(rest))

    # 3. the first thing that can only be an address
    m = ADDRESS_MARKER.search(s)
    if m and m.start() > 0 and len(tidy(s[:m.start()])) >= 3:
        return tidy(s[:m.start()]), tidy(s[m.start():])

    # 4. no address signal at all
    return s, ''


def local_overrides(path=None):
    """Hand corrections, read from a file that is never committed.

    A few of the 40-odd blobs cannot be split by any rule that does not know
    the company — "Shree N P Foods Naikwadi Automobiles Devthan Road ..." puts
    a second business between the name and the street. Keyed on the exact
    source string, so a correction cannot start matching a different record.
    """
    path = path or os.environ.get(
        'CUSTOMER_OVERRIDES', os.path.join(HERE, 'customer-overrides.local.json'))
    if not path or not os.path.exists(path):
        return {}
    data = json.load(open(path, encoding='utf-8'))
    tally[f'hand corrections read from {os.path.basename(path)}'] += len(data)
    return data


def parse_customer(blob, overrides=None):
    """One customer out of the blob, or None when it is not a customer at all."""
    s = str(blob or '').strip()
    if not s or any(p.match(s) for p in NOT_A_CUSTOMER):
        return None
    if len(re.sub(r'[^A-Za-z]', '', s)) < 2:          # a stray keystroke
        return None

    mobile, alt, remainder = _phones(s)
    company, address = _split_name(remainder)

    person = ''
    m = CONTACT_PERSON.search(s)
    if m and m.start() != 0:                           # an honorific can open a company name
        person = tidy(m.group(1))
        # ... and then it is not part of the address either
        cut = address.lower().find(m.group(0).strip().lower())
        if cut > 0:
            address = tidy(address[:cut])

    district = TALUKA_V = ''
    m = DISTRICT.search(s)
    if m:
        district = tidy(TRAILING_STATE.sub('', m.group(1)))
    m = TALUKA.search(s)
    if m:
        TALUKA_V = tidy(m.group(1))
    m = PINCODE.search(remainder)
    pincode = m.group(1).replace(' ', '') if m else ''

    out = {
        'companyName': company, 'contactPerson': person,
        'address': tidy(LEADING_ADD.sub('', address)), 'city': TALUKA_V,
        'district': district, 'pincode': pincode, 'mobile': mobile,
        'altPhone': alt, 'email': '', 'gstNumber': '', 'sourceRaw': s,
    }
    fix = (overrides if overrides is not None else {}).get(s)
    if fix:
        out.update(fix)
        tally['customer corrected by hand'] += 1
    return out


# ---- the works' own test contacts ----------------------------------------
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
        v = (os.environ.get(key) or values.get(key, '')).strip()
        if not v:
            continue
        if '<' in v and '>' in v:                      # Name <addr@host>
            v = v[v.index('<') + 1:v.index('>')]
        found.add(v.lower())
        digits = re.sub(r'\D', '', v)
        if len(digits) >= 10:
            found.add(digits[-10:])                    # however the number was written
    return found


def scrub_test_contacts(customers):
    """Takes the works' own test address off a customer record.

    Quotations had to reach a real inbox while sending was being built, so the
    office's own alert address stands in for a customer's on a few records.
    Sending that out to the client would publish a personal address and tell
    them nothing about their customer. Blanked, the CHECK column asks for the
    real one instead.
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
                c[f] = ''
                why = "the works' own test address" if is_own else 'shared by three companies'
                tally[f'{f} removed from a customer ({why})'] += 1
                print(f'  scrubbed {f} on {c["companyName"]}: {why}')
