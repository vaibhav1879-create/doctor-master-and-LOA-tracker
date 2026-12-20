"""
Import the hospital MASTER workbook into the doctor records built from the Doctors Master folder.

Used by build_database.py. Workbook = newest "Master*LOA Status*.xlsx" in the project, or --master <path>.

Order of trust (a later source never overwrites a value an earlier one set):
  1. sheet "MASTER"      - codes, PAN, speciality, team, LOA status / dates, account no., payout status
  2. sheet "Sun Master"  - PAN (on Sun Code = Supplier Code); bank name, IFSC, branch, account name looked up by the
                           MASTER account number (the sheet's bank columns are shifted against the supplier rows)
  3. older sheets        - contacts, DOB, address, qualification, MMC, indemnity, education (only empty fields)
Every value set here is recorded with its source sheet in `sources` (-> table field_sources).
MASTER rows that match no folder become new doctors (folder = None).
"""
import difflib, glob, os, re
from collections import defaultdict
from xlsx_read import read_xlsx, excel_date

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LOA_MAP = {'valid agreement': 'Valid', 'invalid agreement': 'Invalid', 'agreement not available': 'Agreement Not Available',
           'ceo off. mail confirmation': 'CEO Off. Mail confirmation', 'kmp invalid agreement': 'KMP Invalid'}
PAN_RE = re.compile(r'^[A-Z]{5}\d{4}[A-Z]$')
ORG_RE = re.compile(r'\b(institute|llp|services|hospital|clinic|care|pvt|private|limited|ltd|centre|center|foundation|trust|associates)\b', re.I)


def find_workbook():
    c = [p for p in glob.glob(os.path.join(ROOT, '**', 'Master*LOA Status*.xlsx'), recursive=True) if not os.path.basename(p).startswith('~$')]
    return max(c, key=os.path.getmtime) if c else None


def blank(v):
    return v is None or (isinstance(v, str) and (not v.strip() or v.strip().upper() in ('N.A.', 'NA', 'N.A', 'NIL', '-', '#REF!', '#VALUE!', '#N/A', 'PAN NOT AVBL', 'NOT AVAILABLE')))


def txt(v):
    if blank(v):
        return None
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return re.sub(r'\s+', ' ', str(v)).strip()


def toks(n):
    n = re.sub(r'\(.*?(\)|$)', ' ', str(n or ''))
    n = re.sub(r'(?i)\b(dr|kmp|mr|mrs|ms|prof)\b\.?', ' ', n)
    n = re.sub(r'[^A-Za-z ]', ' ', n)
    return [t.lower() for t in n.split() if len(t) > 1]


class Matcher:
    def __init__(self, doctors):
        self.idx = defaultdict(list)
        self.docs = doctors
        for d in doctors:
            self.add(d)

    def add(self, d):
        t = toks(d['name'])
        if t:
            self.idx[(t[0], t[-1])].append(d)

    def find(self, name):
        t = toks(name)
        if not t:
            return None, 'no name'
        keys = [((t[0], t[-1]), 'exact'), ((t[-1], t[0]), 'reversed name')]
        if len(t) > 2:
            keys += [((t[0], t[1]), 'first + middle'), ((t[1], t[0]), 'reversed name')]
        for k, how in keys:
            c = self.idx.get(k, [])
            if len(c) == 1:
                return c[0], how
            if len(c) > 1:
                return max(c, key=lambda d: d.get('files', 0)), how + ' (duplicate folders - used the fuller one)'
        best = []
        for (a, b), ds in self.idx.items():
            s = min(difflib.SequenceMatcher(None, a, t[0]).ratio(), difflib.SequenceMatcher(None, b, t[-1]).ratio())
            if s >= .84:
                best.append((s, ds))
        if best:
            best.sort(key=lambda x: -x[0])
            top = [ds for s, ds in best if s == best[0][0]]
            if len(top) == 1 or all(d.get('possible_duplicate_of') for ds in top for d in ds):
                ds = top[0]
                return max(ds, key=lambda d: d.get('files', 0)), 'similar spelling'
        return None, 'not matched'


def date_in(v):
    """Date from a cell that may be a serial, a date string, or text like 'valid upto 30/03/2023'."""
    d = excel_date(v)
    if d:
        return d
    m = re.search(r'(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})', str(v or ''))
    return excel_date(m.group(1).replace('.', '/')) if m else None


def import_master(doctors, path=None, new_id=None):
    """Mutates `doctors` (build_database dicts). Returns (report rows, sources {(doctor id, field): sheet})."""
    path = path or find_workbook()
    if not path:
        print('  no MASTER workbook found - skipped')
        return [], {}, None
    print('  MASTER workbook:', os.path.relpath(path, ROOT))
    wb = read_xlsx(path)
    sources, report = {}, []
    m = Matcher(doctors)

    GUESSED = {'qual', 'ug_degree', 'pg_degree', 'super_spec', 'fellowships'}   # values guessed from file names - a sheet value is better

    def put(d, field, value, sheet, overwrite=False):
        if value is None or value == '':
            return
        if d.get(field) not in (None, '') and not overwrite and not (field in GUESSED and (d['id'], field) not in sources):
            return
        d[field] = value
        sources[(d['id'], field)] = sheet

    # ---- 1. MASTER sheet
    rows = wb.get('MASTER', [])
    h = {str(c).strip(): i for i, c in enumerate(rows[0])} if rows else {}
    g = lambda r, col: r[h[col]] if col in h and h[col] < len(r) else None
    for n, r in enumerate(rows[1:], start=2):
        name = txt(g(r, 'Doctor Name'))
        if not name:
            continue
        d, how = m.find(name)
        shared = d is not None and d.get('master_row')
        if shared:    # a second, different doctor with the same short name as an already matched folder
            first = d
            first['match_note'] = 'Another MASTER doctor (%s) has a similar name - check that this folder is theirs' % name
            d = None
        if d is None:
            org = bool(ORG_RE.search(name))
            d = dict(id=new_id('MASTER:' + (txt(g(r, 'Dr. Code')) or name)), folder=None, name=(name if org else 'Dr. ' + re.sub(r'\s*\(?\bkmp\b\)?', '', name, flags=re.I).strip()),
                     spec=None, spec_all=None, type='Visiting', source_status=None, qual=None, ug_degree=None, pg_degree=None,
                     super_spec=None, fellowships=None, cv_institutions=None, cv_first_year=None, resume_date=None, qual_source=None,
                     possible_duplicate_of=None, loa_hint=None, loa_hint_file=None, files=0, classified=0, no_folder=1)
            doctors.append(d)
            m.add(d)
            how = 'new - no folder'
            if shared:
                how += ' (folder "%s" is matched to %s)' % (first['folder'], first['master_name'])
                d['match_note'] = 'Same short name as %s - their folder may hold this doctor\'s files' % first['name']
        if how in ('similar spelling', 'first + middle', 'reversed name') or how.startswith('exact (duplicate'):
            d['match_note'] = d.get('match_note') or 'Matched to the folder by %s ("%s") - confirm it is the same doctor' % (how, name)
        d['master_row'] = n
        d['master_name'] = name
        d['match'] = how
        report.append(dict(sheet='MASTER', row=n, name=name, doctor=d['id'], how=how))
        S = 'MASTER'
        put(d, 'dr_code', txt(g(r, 'Dr. Code')), S, True)
        gl = txt(g(r, 'Sun Code'))
        put(d, 'sun_code', gl if gl and re.fullmatch(r'\d{9,12}', gl) else None, S, True)
        if gl and not re.fullmatch(r'\d{9,12}', gl):
            put(d, 'group_code', gl, S, True)
        put(d, 'team_leader', txt(g(r, 'Paying Doctors Name [ Team Leader / Team Name ]')), S, True)
        put(d, 'grouping', txt(g(r, 'Doctors Grouping')), S, True)
        pan = (txt(g(r, 'PAN')) or '').upper()
        put(d, 'pan', pan if PAN_RE.match(pan) else None, S, True)
        sp = txt(g(r, 'Speciality'))
        if sp:
            d['spec_all'] = '; '.join(dict.fromkeys([sp] + [x for x in (d.get('spec_all') or '').split('; ') if x]))
            put(d, 'spec', sp, S, True)
        aff = g(r, 'Affiliation')
        put(d, 'affiliation', ('%g%%' % (aff * 100)) if isinstance(aff, (int, float)) and aff <= 1 else txt(aff), S, True)
        put(d, 'payout_status', txt(g(r, 'Status Of Payout')), S, True)
        loa = (txt(g(r, 'LOA Status')) or '').lower()
        put(d, 'loa_status', LOA_MAP.get(loa, txt(g(r, 'LOA Status'))), S, True)
        for col, f in (('LOA Start', 'loa_start'), ('LOA End', 'loa_end')):
            v = g(r, col)
            put(d, f, excel_date(v), S, True)
            if txt(v) and not excel_date(v):
                d['loa_note'] = txt(v)          # e.g. "On Mail confirmation"
        acc = txt(g(r, 'BENIFICIARY ACCOUNT NO.'))
        put(d, 'bank_account', acc if acc and re.fullmatch(r'\d{6,20}', acc) else None, S, True)

    # ---- 2. Sun Master (supplier master) on Sun Code
    rows = wb.get('Sun Master', [])
    if rows:
        h = {str(c).strip(): i for i, c in enumerate(rows[0]) if c}
        sun = {}
        for r in rows[1:]:
            code = txt(r[h['Supplier Code']]) if h['Supplier Code'] < len(r) else None
            if code:
                sun[code] = r
        # NOTE: in this sheet the bank block (Bank Account Name ... Bank Branch) is shifted against the supplier rows -
        # the bank details on a supplier's row belong to someone else. So bank details are looked up by ACCOUNT NUMBER
        # (from the MASTER sheet) and used only when the account holder's name agrees with the doctor's name.
        # Supplier-level columns (PAN) are aligned and are still read by Sun Code.
        g_ = lambda r, col: txt(r[h[col]]) if col in h and h[col] < len(r) else None
        by_acc = {}
        for r in rows[1:]:
            a = g_(r, 'Bank Account Number')
            if a:
                by_acc.setdefault(a, []).append(r)
        words = lambda x: {w for w in re.sub(r'[^a-z ]', ' ', (x or '').lower()).split() if len(w) > 2 and w not in ('the', 'and', 'pvt', 'ltd')}
        for d in doctors:
            r = sun.get(d.get('sun_code') or '')
            S = 'Sun Master'
            if r:
                pan = (g_(r, 'PAN') or '').upper()
                put(d, 'pan', pan if PAN_RE.match(pan) else None, S)
            acc = d.get('bank_account')
            hits = [x for x in by_acc.get(acc or '', []) if words(g_(x, 'Bank Account Name')) & words(d.get('name') or d.get('master_name'))]
            if not hits:
                continue
            x = hits[0]
            S = 'Sun Master (by account no.)'
            put(d, 'bank_name', g_(x, 'Bank Name'), S)
            ifsc = (g_(x, 'Bank Sort Code') or '').upper()
            put(d, 'ifsc', ifsc if re.fullmatch(r'[A-Z]{4}0[A-Z0-9]{6}', ifsc) else None, S)
            put(d, 'branch', g_(x, 'Bank Branch'), S)
            put(d, 'account_name', g_(x, 'Bank Account Name'), S)

    # ---- 3. older sheets - fill only what is still empty
    def older(sheet, name_col, fields):
        rows = wb.get(sheet, [])
        if not rows:
            return
        hdr = [str(c).strip() if c is not None else '' for c in rows[0]]
        for n, r in enumerate(rows[1:], start=2):
            nm = name_col(r)
            if not nm:
                continue
            d, how = m.find(nm)
            if d is None:
                report.append(dict(sheet=sheet, row=n, name=nm, doctor='', how='not matched'))
                continue
            report.append(dict(sheet=sheet, row=n, name=nm, doctor=d['id'], how=how))
            for field, (col, conv) in fields.items():
                i = col if isinstance(col, int) else (hdr.index(col) if col in hdr else None)
                if i is None or i >= len(r):
                    continue
                put(d, field, conv(r[i]), sheet + ' (older sheet)')

    def mobile(v):
        s = re.sub(r'\D', '', str(v or ''))[-10:]
        return s if re.fullmatch(r'[6-9]\d{9}', s) else None

    def email(v):
        s = (txt(v) or '').strip().lower()
        return s if re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]{2,}', s) else None

    def pan(v):
        s = (txt(v) or '').upper()
        return s if PAN_RE.match(s) else None

    def regno(v):
        s = txt(v)
        return s if s and re.search(r'\d{3,}', s) else None

    def year(v):
        s = txt(v)
        return int(s) if s and re.fullmatch(r'(19[5-9]\d|20[0-3]\d)', s) else None

    def num(v):
        try:
            x = float(v)
            return x if 0 < x < 70 else None
        except (TypeError, ValueError):
            return None

    common = {'mobile': ('Contact no', mobile), 'email': ('Email ID', email), 'dob': ('Date of Birth', date_in),
              'qual': ('Qualification', txt), 'address': ('Residence Address', txt), 'pan': ('PAN No.', pan),
              'mmc_no': ('MMC Registration Number', regno), 'mmc_valid': ('Registration Valid upto', date_in),
              'indemnity_date': ('Date of PROFESSIONAL INDEMNITY', date_in), 'experience_years': ('Total (In Years)', num)}
    older('old data', lambda r: txt(r[1]) if len(r) > 1 else None, common)
    older('Old data4', lambda r: txt(r[1]) if len(r) > 1 else None, common)
    older('Old data3', lambda r: txt(r[1]) if len(r) > 1 else None,
          {'qual': ('QUALIFICATION', txt), 'mobile': ('CONTACT', mobile), 'email': ('Email ID', email), 'pan': ('PAN NO', pan),
           'address': ('RESIDENCE ADDRESS', txt), 'indemnity_date': ('DATE OF PROFESSIONAL INDEMNITY', date_in), 'mmc_valid': ('VALIDITY OF MMC REGISTRATION', date_in)})
    older('OLD DATA2', lambda r: txt(r[1]) if len(r) > 1 else None,
          {'qual': ('QUALIFICATION', txt), 'mmc_no': ('Registration Number', regno), 'mobile': ('CONTACT', mobile), 'email': ('Email ID', email),
           'pan': ('PAN No', pan), 'address': ('RESIDENCE ADDRESS', txt), 'mmc_valid': ('VALIDITY OF MMC REGISTRATION', date_in),
           'indemnity_date': ('DATE OF PROFESSIONAL INDEMNITY', date_in)})
    older('old data6', lambda r: txt(r[0]) if r else None,
          {'mobile': (5, mobile), 'email': (6, email), 'experience_years': (4, num),
           'ug_degree': (7, txt), 'ug_institute': (8, txt), 'ug_year': (9, year),
           'pg_degree': (10, txt), 'pg_institute': (11, txt), 'pg_year': (12, year),
           'super_spec': (13, txt), 'super_institute': (14, txt), 'super_year': (15, year),
           'fellowships': (16, txt), 'mmc_no': (19, regno), 'mmc_council': (20, txt), 'mmc_year': (21, year)})
    older('Old data7', lambda r: txt(r[1]) if len(r) > 1 else None, {'mmc_no': (2, regno)})
    # Old data5 carries DOCTOR ID (= Dr Code) with bank details
    rows = wb.get('Old data5', [])
    by_code = {d.get('dr_code'): d for d in doctors if d.get('dr_code')}
    for n, r in enumerate(rows[1:], start=2):
        code = txt(r[5]) if len(r) > 5 else None
        d = by_code.get(code)
        if not d:
            continue
        S = 'Old data5 (older sheet)'
        acc = txt(r[8]) if len(r) > 8 else None
        put(d, 'bank_account', acc if acc and re.fullmatch(r'\d{6,20}', acc) else None, S)
        put(d, 'bank_name', txt(r[9]) if len(r) > 9 else None, S)
        ifsc = (txt(r[11]) if len(r) > 11 else '') or ''
        put(d, 'ifsc', ifsc.upper() if re.fullmatch(r'[A-Za-z]{4}0[A-Za-z0-9]{6}', ifsc) else None, S)
        put(d, 'account_name', txt(r[12]) if len(r) > 12 else None, S)
        put(d, 'pan', pan(r[7]) if len(r) > 7 else None, S)
        report.append(dict(sheet='Old data5', row=n, name=txt(r[0]), doctor=d['id'], how='Dr Code'))

    team_payees(doctors, sources)
    return report, sources, path


def team_payees(doctors, sources):
    """Doctors who work in a team are paid through the team leader ("Paying Doctor (Team Leader / Team)").
    The Excel carries the TEAM LEADER's PAN against the member's Dr Code - that is not the member's PAN.
    For such members: PAN is removed, the leader's PAN is kept as payee_pan, and a remark is added.
    A member with their OWN PAN (different from the leader's) keeps it."""
    teams = {}
    for d in doctors:
        if d.get('team_leader'):
            teams.setdefault(d['team_leader'].strip(), []).append(d)
    for tl, members in teams.items():
        company = bool(ORG_RE.search(tl))
        key = ' '.join(toks(tl))
        leader = None if company else max(members, key=lambda d: difflib.SequenceMatcher(None, key, ' '.join(toks(d['name'].replace('Dr.', '')))).ratio())
        if leader and difflib.SequenceMatcher(None, key, ' '.join(toks(leader['name'].replace('Dr.', '')))).ratio() < .8:
            leader = None
        pans = [d['pan'] for d in members if d.get('pan')]
        tl_pan = leader.get('pan') if leader else (max(set(pans), key=pans.count) if pans and pans.count(max(set(pans), key=pans.count)) >= 2 else None)
        payee = leader['name'] if leader else (tl if company else 'Dr. ' + tl)
        if leader:
            leader.update(payee_type='Self (team leader)', team_size=len(members))
            sources[(leader['id'], 'payee_type')] = 'MASTER (team leader column)'
        for d in members:
            if d is leader:
                continue
            d.update(payee_type='Team leader', payee_name=payee, payee_id=leader['id'] if leader else None)
            sources[(d['id'], 'payee_type')] = sources[(d['id'], 'payee_name')] = 'MASTER (team leader column)'
            # a company / LLP team leader: a firm or company PAN (4th letter not P) on the member's row is the payee's PAN
            if company and not tl_pan and d.get('pan') and d['pan'][3] != 'P':
                tl_pan = d['pan']
            if tl_pan and d.get('pan') == tl_pan:
                d['payee_pan'] = tl_pan
                sources[(d['id'], 'payee_pan')] = 'MASTER (team leader PAN on member row)'
                d['pan'] = None
                sources.pop((d['id'], 'pan'), None)
                d['pan_note'] = f'Final payment to {payee} — PAN not updated'
                sources[(d['id'], 'pan_note')] = 'MASTER (team leader PAN removed)'
