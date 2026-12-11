"""
Builds the job-data import template the works sends to a customer.

Every column, every dropdown and every required field here is taken from the
ERP's own job form (apps/web/src/features/customers/job-fields.ts) and the Job
and Customer models, so what the client types lands in the database without a
translation step.
"""
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.comments import Comment
from openpyxl.workbook.defined_name import DefinedName
from openpyxl.cell.rich_text import CellRichText, TextBlock
from openpyxl.cell.text import InlineFont

import os

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.environ.get('TEMPLATE_OUT',
                     os.path.join(HERE, 'yuva-job-data-import-template.xlsx'))
ROWS = int(os.environ.get('TEMPLATE_ROWS', '500'))   # data rows offered per sheet
WITH_EXAMPLE = os.environ.get('TEMPLATE_EXAMPLE', '1') != '0'
FIRST = 3           # first data row (1 = group band, 2 = headers)

INK      = '1F2A37'
BRAND    = '4F46E5'
HEAD_BG  = '1F2A37'
CALC_BG  = 'EEF0F3'
EG_BG    = 'FFF8E1'
REQ      = 'B91C1C'
GROUPS   = ['DDE3EA', 'E4EBF5', 'E8E6F4', 'E6EFE8', 'F5EDE2', 'F2E7EC', 'EAEAEA']

F  = 'Arial'
thin = Side(style='thin', color='C9CFD6')
BOX  = Border(left=thin, right=thin, top=thin, bottom=thin)


def head(ws, row, col, text, fill=HEAD_BG):
    c = ws.cell(row, col, text)
    c.font = Font(name=F, size=9, bold=True, color='FFFFFF')
    c.fill = PatternFill('solid', fgColor=fill)
    c.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)
    c.border = BOX
    return c


# --------------------------------------------------------------------------
# Column specs.  kind: text | num | int | list | openlist | calc
# --------------------------------------------------------------------------
CUSTOMER_COLS = [
    ('Who they are', [
        ('Company name',   'text', True,  'Exactly as it should print on the quotation. One row per company.', 34),
        ('Contact person', 'text', False, 'The person the works deals with.', 20),
        ('Mobile',         'text', True,  '10 digits, no +91 and no spaces.', 14),
        ('Alternate phone','text', False, 'A second number, if there is one.', 14),
        ('Email',          'text', False, 'Where the quotation is sent. Leave blank if there is none.', 26),
    ]),
    ('Where they are', [
        ('Address',  'text', False, 'Street, building, area.', 38),
        ('City',     'text', False, 'Taluka or town.', 16),
        ('District', 'text', False, '', 16),
        ('Pincode',  'text', False, '6 digits.', 10),
    ]),
    ('Tax', [
        ('GSTIN', 'text', False, '15 characters. Leave blank if unregistered.', 18),
    ]),
]

JOB_COLS = [
    ('Identity', [
        ('Job code',    'text', True, 'Your own code for this job, e.g. YPP2605001. Each one may appear only once.', 14),
        ('Company name','cust', True, 'Pick from the list. Every name here must also be a row on the Customers sheet.', 30),
        ('Job name',    'text', True, 'What the job is called, e.g. Maharaja Atta 5kg.', 30),
    ]),
    ('Basics', [
        ('Form',        'list',     True,  'Pouch Form or Roll Form.', 13),
        ('Pouch type',  'openlist', False, 'Pick from the list, or type another. Leave blank for roll form.', 20),
        ('Pouch style', 'text',     False, 'e.g. Standy Zipper, Regular.', 18),
    ]),
    ('Film structure', [
        ('PET micron',           'num',      False, 'Microns.', 10),
        ('Metallised PET micron','num',      False, 'Microns. 0 if there is no metallised layer.', 11),
        ('Poly micron',          'num',      False, 'Microns.', 10),
        ('Number of layers',     'int',      False, '2 or 3.', 10),
        ('Poly type',            'openlist', False, 'Pick from the list, or type another.', 18),
        ('Printing type',        'openlist', False, '', 16),
        ('Final direction',      'list',     False, 'Readable or Unreadable. Leave blank if it does not apply.', 14),
    ]),
    ('Design and cylinders', [
        ('Design height (mm)',    'num',      False, '', 12),
        ('Design open width (mm)','num',      False, '', 13),
        ('Ups',                   'int',      False, 'Impressions across the web.', 8),
        ('Total cylinders',       'int',      False, 'How many cylinders the set has. May be fewer than the colours when some are shared.', 11),
        ('Design name',           'text',     False, 'e.g. Atta 5kg.', 18),
        ('Colours',               'openlist', False, 'e.g. CMYK, or CMYK & Brown.', 18),
        ('Cylinder supplier',     'openlist', False, 'Who engraved the set.', 18),
        ('Up 1',                  'text',     False, 'What prints on the first up.', 18),
        ('Up 2',                  'text',     False, 'What prints on the second up, if there are two.', 18),
    ]),
    ('Coating weights (GSM)', [
        ('Ink GSM',            'num',  False, '', 9),
        ('Poly GSM',           'num',  False, 'Poly micron multiplied by the density of that film.', 9),
        ('Adhesive GSM',       'num',  False, '', 10),
        ('Coating GSM',        'num',  False, '', 10),
        ('PET GSM',            'calc', False, 'Calculated: PET micron x 1.4. Do not type here.', 9),
        ('Metallised PET GSM', 'calc', False, 'Calculated: metallised PET micron x 1.4. Do not type here.', 11),
        ('Composite GSM',      'calc', False, 'Calculated: the five weights added up. Do not type here.', 11),
    ]),
    ('Machine and tooling', [
        ('Rubber size',             'num',  False, '', 11),
        ('Cylinder cell',           'num',  False, '', 11),
        ('Cylinder dia / repeat',   'num',  False, '', 12),
        ('Viscosity',               'text', False, 'A range is fine, e.g. 15-16. This column is text, so it will not turn into a date.', 11),
        ('Pouch plate size',        'text', False, 'e.g. 315.', 12),
        ('Single roll weight',      'text', False, 'A range is fine, e.g. 60-70. Text, so it will not turn into a date.', 13),
        ('Customer settles weight', 'list', False, 'Yes if the customer decides the roll weight. The slitter is then told to ask.', 13),
    ]),
    ('Pouch dimensions', [
        ('Pouch height (mm)',     'num',  False, '', 12),
        ('Pouch open width (mm)', 'num',  False, '', 13),
        ('D punch',               'list', False, 'Yes or No.', 9),
        ('D punch top size',      'text', False, 'e.g. 20mm.', 12),
        ('Gusset',                'list', False, 'Yes or No.', 9),
        ('Gusset size',           'text', False, 'e.g. 80.', 11),
        ('V notch',               'list', False, 'Yes or No.', 9),
    ]),
    ('Anything else', [
        ('Notes', 'text', False, 'Anything the works should know about this job.', 34),
    ]),
]

LISTS = {
    'Form':                   ['Pouch Form', 'Roll Form'],
    'Pouch type':             ['Center & Top Seal', 'Top & Side Seal', 'Side & Top Seal',
                               'Bottom & Side Seal', 'Three Side Seal', 'Side Seal',
                               'Standy Zipper Pouch'],
    'Poly type':              ['Nat Metlocene', 'W/O Metlocene', 'Natural LDPE', 'White LDPE',
                               'Natural GP', 'Pearl BOPP'],
    'Printing type':          ['Reverse Printing', 'Surface Printing', 'Blank'],
    'Final direction':        ['Readable', 'Unreadable'],
    'Colours':                ['CMYK', 'CMYK & White', 'CMYK & Brown', 'CMYK & Red'],
    'Cylinder supplier':      ['Shilp Gravures', 'Techno Plast', 'Techno Engineering',
                               'Afflatus Gravures'],
    'Customer settles weight':['Yes', 'No'],
    'D punch':                ['Yes', 'No'],
    'Gusset':                 ['Yes', 'No'],
    'V notch':                ['Yes', 'No'],
}

# Made up on purpose: the template goes out to people outside the works, so the
# worked example must not carry a real customer's contact details.
CUSTOMER_EXAMPLE = ['Example Foods', 'Sample Contact', '9000000000', '', 'example@example.com',
                    'Example Road, MIDC', 'Nashik', 'Nashik', '422003',
                    '27AAAAA0000A1Z5']

JOB_EXAMPLE = {
    'Job code': 'YPP2500001', 'Company name': 'Example Foods', 'Job name': 'Example Wafers 10Rs.',
    'Form': 'Roll Form', 'Pouch type': '', 'Pouch style': '',
    'PET micron': 12, 'Metallised PET micron': 12, 'Poly micron': 25, 'Number of layers': 3,
    'Poly type': 'Nat Metlocene', 'Printing type': 'Reverse Printing', 'Final direction': 'Readable',
    'Design height (mm)': 200, 'Design open width (mm)': 345, 'Ups': 1, 'Total cylinders': 5,
    'Design name': 'Example Wafers 10 Rs', 'Colours': 'CMYK & White', 'Cylinder supplier': 'Shilp Gravures',
    'Up 1': 'Example Wafers 10 Rs', 'Up 2': '',
    'Ink GSM': 2, 'Poly GSM': 23, 'Adhesive GSM': 1.5, 'Coating GSM': 1.5,
    'Rubber size': 350, 'Cylinder cell': 425, 'Cylinder dia / repeat': 400,
    'Viscosity': '14-15', 'Pouch plate size': '', 'Single roll weight': '10',
    'Customer settles weight': 'No',
    'Pouch height (mm)': 200, 'Pouch open width (mm)': 345, 'D punch': 'No',
    'D punch top size': '', 'Gusset': 'No', 'Gusset size': '', 'V notch': 'No',
    'Notes': '',
}


def flatten(groups):
    out = []
    for gi, (title, cols) in enumerate(groups):
        for name, kind, req, note, width in cols:
            out.append((title, gi, name, kind, req, note, width))
    return out


def build_sheet(ws, groups, example, problem_formula, freeze):
    cols = flatten(groups)
    last = len(cols) + 1                      # +1 for the Problems column
    ws.sheet_view.showGridLines = False

    # group band
    start = 1
    for gi, (title, members) in enumerate(groups):
        end = start + len(members) - 1
        if end > start:
            ws.merge_cells(start_row=1, start_column=start, end_row=1, end_column=end)
        c = ws.cell(1, start, title.upper())
        c.font = Font(name=F, size=8, bold=True, color=INK)
        c.fill = PatternFill('solid', fgColor=GROUPS[gi % len(GROUPS)])
        c.alignment = Alignment(horizontal='center', vertical='center')
        for col in range(start, end + 1):
            ws.cell(1, col).fill = PatternFill('solid', fgColor=GROUPS[gi % len(GROUPS)])
            ws.cell(1, col).border = BOX
        start = end + 1
    head(ws, 1, last, 'CHECK', '7A1F2A')

    # headers
    for i, (_t, _gi, name, kind, req, note, width) in enumerate(cols, start=1):
        c = head(ws, 2, i, name, '3B2E6E' if kind == 'calc' else HEAD_BG)
        if req:
            c.value = CellRichText(
                TextBlock(InlineFont(rFont=F, sz=9, b=True, color='FFFFFF'), name),
                TextBlock(InlineFont(rFont=F, sz=9, b=True, color='FFC24D'), ' \u2605'),
            )
        if note or kind == 'calc':
            body = note or ''
            if kind == 'calc':
                body = (body + '  ').strip()
            c.comment = Comment(body, 'Yuva Polyprint')
            c.comment.width, c.comment.height = 300, 90
        ws.column_dimensions[get_column_letter(i)].width = width
    head(ws, 2, last, 'Problems', '7A1F2A')
    ws.column_dimensions[get_column_letter(last)].width = 34
    ws.row_dimensions[1].height = 16
    ws.row_dimensions[2].height = 34

    # body formatting + example row
    for r in range(FIRST, FIRST + ROWS):
        is_eg = r == FIRST and WITH_EXAMPLE
        for i, (_t, _gi, name, kind, _req, _note, _w) in enumerate(cols, start=1):
            c = ws.cell(r, i)
            c.border = BOX
            c.font = Font(name=F, size=10,
                          italic=(kind == 'calc'),
                          color='6B7280' if kind == 'calc' else INK)
            if kind == 'calc':
                c.fill = PatternFill('solid', fgColor=CALC_BG)
            elif is_eg:
                c.fill = PatternFill('solid', fgColor=EG_BG)
            if kind in ('num', 'calc'):
                c.number_format = '0.###'
            elif kind == 'int':
                c.number_format = '0'
            else:
                c.number_format = '@'          # keeps 14-15 from becoming a date
            if is_eg and kind != 'calc' and example is not None:
                v = example.get(name) if isinstance(example, dict) else None
                if v not in (None, ''):
                    c.value = v
        p = ws.cell(r, last)
        p.border = BOX
        p.font = Font(name=F, size=9, bold=True, color=REQ)
        p.alignment = Alignment(horizontal='left', vertical='center')
        p.value = problem_formula(r, last)
        if is_eg:
            p.fill = PatternFill('solid', fgColor=EG_BG)

    ws.freeze_panes = freeze
    ws.auto_filter.ref = f'A2:{get_column_letter(last)}{FIRST + ROWS - 1}'
    return cols, last


wb = Workbook()

# ---------------------------------------------------------------- Lists ----
lists = wb.active
lists.title = 'Lists'
lists.sheet_view.showGridLines = False
lists['A1'] = 'The choices behind the dropdowns. Add a row to a column to offer another choice.'
lists['A1'].font = Font(name=F, size=10, italic=True, color='6B7280')
for ci, (name, values) in enumerate(LISTS.items(), start=1):
    head(lists, 3, ci, name)
    lists.column_dimensions[get_column_letter(ci)].width = max(len(name) + 3, 20)
    for ri, v in enumerate(values, start=4):
        c = lists.cell(ri, ci, v)
        c.font = Font(name=F, size=10)
        c.border = BOX
LIST_LAST = 4 + max(len(v) for v in LISTS.values()) + 30   # headroom for new choices

def _slug(name):
    return 'list_' + ''.join(ch if ch.isalnum() else '_' for ch in name)

# A name per list, sized by how many choices the column actually holds, so
# adding a row to Lists offers it immediately and the dropdown never shows a
# run of blanks. OFFSET and COUNTA are old enough to work everywhere; a
# cross-sheet range written straight into the validation is not.
list_ref = {}
for ci, name in enumerate(LISTS, start=1):
    col = get_column_letter(ci)
    ref = (f"OFFSET(Lists!${col}$4,0,0,MAX(1,COUNTA(Lists!${col}$4:${col}${LIST_LAST})),1)")
    wb.defined_names.add(DefinedName(_slug(name), attr_text=ref))
    list_ref[name] = '=' + _slug(name)

wb.defined_names.add(DefinedName('list_Companies', attr_text=(
    f"OFFSET(Customers!$A${FIRST},0,0,"
    f"MAX(1,COUNTA(Customers!$A${FIRST}:$A${FIRST + ROWS - 1})),1)")))

# ------------------------------------------------------------ Customers ----
cust = wb.create_sheet('Customers')
ccols, clast = build_sheet(
    cust, CUSTOMER_COLS,
    {n: v for (n, v) in zip([c[0] for g in CUSTOMER_COLS for c in g[1]], CUSTOMER_EXAMPLE)},
    lambda r, last: (
        f'=IF(COUNTA(A{r}:{get_column_letter(last - 1)}{r})=0,"",'
        f'IF(A{r}="","Company name is needed",'
        f'IF(COUNTIF($A${FIRST}:$A${FIRST + ROWS - 1},A{r})>1,"This company is listed twice",'
        f'IF(C{r}="","Mobile number is needed",'
        f'IF(AND(I{r}<>"",LEN(I{r})<>6),"Pincode should be 6 digits",'
        f'IF(AND(J{r}<>"",LEN(J{r})<>15),"GSTIN should be 15 characters",""))))))'
    ),
    'B3')

# ----------------------------------------------------------------- Jobs ----
jobs = wb.create_sheet('Jobs')

# The columns a person actually types in, as A1 ranges with the calculated
# block cut out. A formula that evaluates to "" is still counted by COUNTA, so
# including PET GSM / Met PET GSM / Composite GSM here would make every empty
# row report "Job code is needed".
_jflat = flatten(JOB_COLS)
_typed = [i for i, (_t, _g, _n, k, _r, _no, _w) in enumerate(_jflat, start=1) if k != 'calc']
def _runs(nums):
    out, start, prev = [], nums[0], nums[0]
    for n in nums[1:]:
        if n != prev + 1:
            out.append((start, prev)); start = n
        prev = n
    out.append((start, prev))
    return out
_TYPED_RUNS = _runs(_typed)
def TYPED_RANGES(r):
    return ','.join(f'{get_column_letter(a)}{r}:{get_column_letter(b)}{r}'
                    for a, b in _TYPED_RUNS)

jcols, jlast = build_sheet(
    jobs, JOB_COLS, JOB_EXAMPLE,
    lambda r, last: (
        f'=IF(COUNTA({TYPED_RANGES(r)})=0,"",'
        f'IF(A{r}="","Job code is needed",'
        f'IF(COUNTIF($A${FIRST}:$A${FIRST + ROWS - 1},A{r})>1,"This job code is used twice",'
        f'IF(C{r}="","Job name is needed",'
        f'IF(B{r}="","Company name is needed",'
        f'IF(COUNTIF(Customers!$A${FIRST}:$A${FIRST + ROWS - 1},B{r})=0,'
        f'"This company is not on the Customers sheet",'
        f'IF(D{r}="","Form is needed","")))))))'
    ),
    'D3')

# move the Jobs sheet in front of Customers' neighbours in a sensible order later
jname = {name: i for i, (_t, _gi, name, _k, _r, _n, _w) in enumerate(jcols, start=1)}
L = lambda n: get_column_letter(jname[n])

# calculated columns
for r in range(FIRST, FIRST + ROWS):
    jobs[f'{L("PET GSM")}{r}']            = f'=IF({L("PET micron")}{r}="","",ROUND({L("PET micron")}{r}*1.4,2))'
    jobs[f'{L("Metallised PET GSM")}{r}'] = f'=IF({L("Metallised PET micron")}{r}="","",ROUND({L("Metallised PET micron")}{r}*1.4,2))'
    jobs[f'{L("Composite GSM")}{r}'] = (
        f'=IF(COUNT({L("Ink GSM")}{r},{L("PET GSM")}{r},{L("Metallised PET GSM")}{r},'
        f'{L("Poly GSM")}{r},{L("Adhesive GSM")}{r})=0,"",'
        f'ROUND(SUM({L("Ink GSM")}{r},{L("PET GSM")}{r},{L("Metallised PET GSM")}{r},'
        f'{L("Poly GSM")}{r},{L("Adhesive GSM")}{r}),2))'
    )

# ---------------------------------------------------------- validation ----
def add_list_validation(ws, col_letter, ref, strict):
    # Excel stores a name here bare; a leading = is not what it writes itself.
    dv = DataValidation(type='list', formula1=ref.lstrip('='), allow_blank=True,
                        showErrorMessage=strict)
    if strict:
        dv.error = 'Please choose one of the values in the list.'
        dv.errorTitle = 'Not one of the choices'
    ws.add_data_validation(dv)
    dv.add(f'{col_letter}{FIRST}:{col_letter}{FIRST + ROWS - 1}')

for _t, _gi, name, kind, _r, _n, _w in jcols:
    letter = L(name)
    if kind == 'list':
        add_list_validation(jobs, letter, list_ref[name], strict=True)
    elif kind == 'openlist':
        add_list_validation(jobs, letter, list_ref[name], strict=False)
    elif kind == 'cust':
        add_list_validation(jobs, letter, '=list_Companies', strict=False)
    elif kind in ('num', 'int'):
        dv = DataValidation(type='decimal', operator='greaterThanOrEqual',
                            formula1='0', allow_blank=True, showErrorMessage=True)
        dv.error = 'This column takes a number. For a range such as 15-16, use Viscosity or Single roll weight.'
        dv.errorTitle = 'Numbers only'
        jobs.add_data_validation(dv)
        dv.add(f'{letter}{FIRST}:{letter}{FIRST + ROWS - 1}')

# ----------------------------------------------------------- Start here ----
start = wb.create_sheet('Start here')
start.sheet_view.showGridLines = False
start.column_dimensions['A'].width = 3
start.column_dimensions['B'].width = 30
start.column_dimensions['C'].width = 96

def line(row, label, body, *, size=10, bold=False, colour=INK, gap=0):
    if label:
        c = start.cell(row, 2, label)
        c.font = Font(name=F, size=size, bold=True, color=colour)
        c.alignment = Alignment(vertical='top')
    if body:
        c = start.cell(row, 3, body)
        c.font = Font(name=F, size=size, bold=bold, color=colour)
        c.alignment = Alignment(vertical='top', wrap_text=True)
        start.row_dimensions[row].height = max(15, 13 * (1 + len(body) // 96) + gap)
    return row + 1

r = 2
c = start.cell(r, 2, 'Job data for Yuva Polyprint')
c.font = Font(name=F, size=18, bold=True, color=INK)
r += 2
r = line(r, '', 'One row for each job you print with us, and one row for each company those jobs '
               'belong to. Fill it in, send it back, and it loads straight into our system — '
               'nobody retypes anything, so nothing gets mistyped.')
r += 1

c = start.cell(r, 2, 'The two sheets')
c.font = Font(name=F, size=12, bold=True, color=BRAND)
r += 1
r = line(r, 'Customers', 'Every company, once. Fill this one in first — the Jobs sheet picks '
                         'company names from it.')
r = line(r, 'Jobs', 'Every job. Pick the company from the dropdown in column B.')
r = line(r, 'Lists', 'The choices behind the dropdowns. You can add to a column if a choice '
                     'you need is missing.')
r += 1

c = start.cell(r, 2, 'How to fill it in')
c.font = Font(name=F, size=12, bold=True, color=BRAND)
r += 1
steps = [
    'Start on the Customers sheet. The Jobs sheet cannot name a company that is not listed there.',
    'A header marked with a gold star is needed. Everything else you can leave blank — blank means '
    '"we do not know", which is better than a guess.',
]
if WITH_EXAMPLE:
    steps.append(
        'Row 3 on both sheets is a filled-in example, shaded yellow. Look at it, then delete that '
        'row before you send the file back.')
else:
    steps.append(
        'Both sheets already hold the jobs and companies we have on file. Every row is real — '
        'correct what is wrong and fill what is missing, but do not delete a row to tidy it up.')
steps += [
    'Watch the CHECK column at the far right. It stays empty while a row is fine and tells you '
    'what is wrong when it is not. Send the file when every CHECK cell is empty.',
    'The grey columns work themselves out from what you type. Leave them alone.',
    'Do not rename the sheets, move the columns, or insert a column in the middle. Adding rows at '
    'the bottom is fine.',
]
for n, body in enumerate(steps, start=1):
    r = line(r, f'{n}.', body)
r += 1

c = start.cell(r, 2, 'Two things that catch people out')
c.font = Font(name=F, size=12, bold=True, color=BRAND)
r += 1
r = line(r, 'Ranges', 'Viscosity and Single roll weight take a range such as 15-16 or 60-70. '
                      'Those columns are already set to text, so Excel will not quietly turn '
                      '15-16 into a date. It has done exactly that in the old sheet.')
r = line(r, 'One code, one job', 'A job code may be used only once. In the old sheet '
                                 'twenty-two codes were shared by different jobs over sixty-four '
                                 'rows, and we cannot tell which is which. The CHECK column flags '
                                 'a repeat.')
r += 1

c = start.cell(r, 2, 'What the colours mean')
c.font = Font(name=F, size=12, bold=True, color=BRAND)
r += 1
swatches = [
    ('Type here',   'FFFFFF', 'A white cell is yours to fill in.'),
    ('Worked out',  CALC_BG,  'A grey cell calculates itself. Typing over it breaks the sum.'),
]
if WITH_EXAMPLE:
    swatches.append(('Example', EG_BG, 'Row 3 on each sheet. Delete it before sending.'))
for label, fill, body in swatches:
    swatch = start.cell(r, 2, label)
    swatch.font = Font(name=F, size=10, bold=True, color=INK)
    swatch.fill = PatternFill('solid', fgColor=fill)
    swatch.border = BOX
    swatch.alignment = Alignment(horizontal='center')
    r = line(r, None, body)
r += 1

r = line(r, 'Stuck?', 'Leave the cell blank and write what you meant in the Notes column, or '
                      'ring the office. A blank we can ask about beats a guess we cannot see.',
         colour='6B7280')

order = ['Start here', 'Jobs', 'Customers', 'Lists']
wb._sheets = [wb[name] for name in order]
wb.active = 0
wb.save(OUT)
print('wrote', OUT)
