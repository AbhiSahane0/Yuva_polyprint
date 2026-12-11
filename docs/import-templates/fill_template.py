"""
The same fill, plus the company each job belongs to as the ERP worked it out.

fill_from_sheet.py leaves the company blank on every row the sheet does not
name one — 356 of 446. The ERP resolved most of them when the legacy CSV was
imported, mostly from the brand at the front of the job name, and that work is
worth keeping if the works would rather check a guess than type a name.

    npm run dump:template-data -w @yuva/api
    python3 docs/import-templates/fill_template.py

Row positions have drifted between the workbook and the CSV the ERP was built
from — only 100 of 419 still line up — so jobs are matched on name first and
code second.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sheet_source as S                                          # noqa: E402
import fill_from_sheet as F                                       # noqa: E402

ERP = os.environ.get('ERP_JSON', os.path.join(
    S.HERE, '..', '..', 'apps', 'api', 'import-reports', 'erp-jobs.json'))
OUT = os.environ.get('TEMPLATE_FILLED_OUT', os.path.join(
    S.HERE, 'yuva-job-data-filled-with-erp-companies.xlsx'))


def erp_lookups(erp):
    """Job name and job code to company, kept apart by how the ERP got it.

    The ERP holds some companies the sheet named outright and parsed properly
    ("Maharaja Atta, Hare Ram Agencies, ..." -> "Maharaja Atta (Hare Ram
    Agencies)"), and others it merely guessed from the brand at the front of
    the job name. A guess must never beat a company the sheet states on the row
    itself, so the two are never mixed.
    """
    stores = {'EXPLICIT': ({}, {}), 'INFERRED': ({}, {})}
    clashes = set()
    for j in erp['jobs']:
        co = (j.get('customer') or {}).get('companyName')
        bucket = stores.get(j.get('customerSource'))
        if not co or bucket is None:
            continue
        for key, store in ((S.norm(j['jobName']), bucket[0]),
                           (S.norm(j['jobCode']), bucket[1])):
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
    return stores


def main():
    src, rows = F.open_source()
    customers, row_company, conflicts = F.customers_from_sheet(src, rows)

    if not os.path.exists(ERP):
        sys.exit(f'no ERP dump at {ERP}\n'
                 f'run: npm run dump:template-data -w @yuva/api')
    erp = json.load(open(ERP))
    stores = erp_lookups(erp)

    def company_for(r):
        name, code = S.norm(S.raw(src, r, 'jobName')), S.norm(S.raw(src, r, 'jobCode'))
        for source, label in (
                ('EXPLICIT', 'named on the sheet, as the ERP parsed it'),
                (None, None),                      # what this row itself says
                ('INFERRED', 'guessed by the ERP from the brand name')):
            if source is None:
                if row_company.get(r):
                    S.tally['company read off this row'] += 1
                    return row_company[r]
                continue
            by_name, by_code = stores[source]
            if name in by_name:
                S.tally[f'company {label}'] += 1
                return by_name[name]
            if code in by_code:
                S.tally[f'company {label} (matched on job code)'] += 1
                return by_code[code]
        S.tally['NO COMPANY — the works must say'] += 1
        return ''

    chosen = {r: company_for(r) for r in rows}

    # The ERP's own customer records are fuller than anything the sheet holds,
    # and every company it names needs a row of its own or the CHECK column
    # will object to the job that points at it.
    S.scrub_test_contacts(erp['customers'])
    known = {c['companyName']: c for c in customers}
    for c in erp['customers']:
        held = known.get(c['companyName'])
        if held is None:
            known[c['companyName']] = {
                k: ('' if str(v).strip().upper() == 'NA' else v)
                for k, v in c.items()}
            S.tally['customer taken from the ERP'] += 1
            continue
        for f, v in c.items():                     # fill only what the sheet lacked
            v = '' if str(v).strip().upper() == 'NA' else str(v).strip()
            if v and not str(held.get(f, '')).strip():
                held[f] = v
    for name in set(chosen.values()):
        if name and name not in known:
            known[name] = {'companyName': name, 'contactPerson': '', 'address': '',
                           'city': '', 'district': '', 'pincode': '', 'mobile': '',
                           'altPhone': '', 'email': '', 'gstNumber': ''}
            S.tally['customer added from a company name alone'] += 1

    F.write_workbook(src, rows,
                     sorted(known.values(), key=lambda c: c['companyName'].lower()),
                     lambda r: chosen.get(r, ''), out=OUT, extra_tally=conflicts)


if __name__ == '__main__':
    main()
