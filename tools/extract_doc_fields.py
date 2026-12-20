r"""
Read values for the newer master columns from documents already read on this PC (database\ocr_cache), and write
them as SUGGESTIONS for the app (frontend\prototype\docfields_data.js -> window.DOC_SUGGEST).

  python tools\extract_doc_fields.py

Columns: indemnity insurer / policy no / valid from / valid to / sum insured, registration council / date,
PG registration (no, date), UG / PG awarding university.
Nothing is written to the master: in the app, Approvals -> "Fill new columns from documents" raises each suggestion
as an approval request marked "derived from <document>", to be checked against the document before approval.
Read-only on the Doctors Master folder; nothing leaves this PC. Standard library only.
"""
import collections, datetime, json, os, re, sqlite3, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import build_database as bd  # noqa: E402

ROOT = bd.ROOT
OCR_CACHE = os.path.join(ROOT, 'database', 'ocr_cache')
OUT = os.path.join(ROOT, 'frontend', 'prototype', 'docfields_data.js')
REPORT = os.path.join(ROOT, 'reports', 'doc_field_suggestions.csv')

MON = {m: i for i, m in enumerate(['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'], 1)}
DATE_RX = re.compile(r'(?<!\d)(\d{1,2})\s*(?:[/\-.]\s*(\d{1,2})\s*[/\-.]|[\s\-/.,]*(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*[\s\-/.,]*)\s*((?:19|20)\d\d)(?!\d)')


def dates(U):
    """[(date, position)] for dd/mm/yyyy, dd-mm-yyyy, dd.mm.yyyy, dd Mon yyyy, dd-Mon-yyyy."""
    U = re.sub(r'(?<![\d/])([0-3]\d)[1I|](0[1-9]|1[0-2])\s*/\s*((?:19|20)\d\d)', r'\1/\2/\3', U)   # OCR read "/" as 1
    out = []
    for m in DATE_RX.finditer(U):
        d, mm, mon, y = m.groups()
        try:
            out.append((datetime.date(int(y), int(mm) if mm else MON[mon], int(d)), m.start()))
        except ValueError:
            pass
    return out


def around(U, pos, n=70):
    return re.sub(r'\s+', ' ', U[max(0, pos - 25):pos + n]).strip()


INSURERS = [('NEW INDIA', 'The New India Assurance Co. Ltd'), ('ORIENTAL INSURANCE', 'The Oriental Insurance Co. Ltd'),
            ('NATIONAL INSURANCE', 'National Insurance Co. Ltd'), ('UNITED INDIA', 'United India Insurance Co. Ltd'),
            ('ICICI', 'ICICI Lombard General Insurance Co. Ltd'), ('BAJAJ', 'Bajaj Allianz General Insurance Co. Ltd'),
            ('TATA AIG', 'Tata AIG General Insurance Co. Ltd'), ('HDFC', 'HDFC ERGO General Insurance Co. Ltd'),
            ('RELIANCE GENERAL', 'Reliance General Insurance Co. Ltd'), ('SBI GENERAL', 'SBI General Insurance Co. Ltd'),
            ('IFFCO', 'IFFCO Tokio General Insurance Co. Ltd'), ('CHOLAMANDALAM', 'Cholamandalam MS General Insurance Co. Ltd'),
            ('FUTURE GENERALI', 'Future Generali India Insurance Co. Ltd'), ('GO DIGIT', 'Go Digit General Insurance Ltd'),
            ('ROYAL SUNDARAM', 'Royal Sundaram General Insurance Co. Ltd'), ('UNIVERSAL SOMPO', 'Universal Sompo General Insurance Co. Ltd'),
            ('LIBERTY', 'Liberty General Insurance Ltd'), ('KOTAK', 'Kotak Mahindra General Insurance Co. Ltd')]


def indemnity(U):
    out = {}
    hits = [(U.find(k), name) for k, name in INSURERS if k in U]
    if hits:
        pos, name = min(hits)
        out['indemInsurer'] = (name, around(U, pos))
    m = re.search(r'POLICY\s*(?:NO|NUMBER)\.?\s*[:\-•.]*\s*([A-Z0-9][A-Z0-9/\-]{7,40})', U)
    if m and sum(ch.isdigit() for ch in m.group(1)) >= 5:
        out['indemPolicy'] = (m.group(1).strip('-/'), around(U, m.start()))
    ds = dates(U)
    best = None
    near = [m.end() for m in re.finditer(r'PERIOD|FROM|VALID|EFFECTIVE|COMMENC', U)]
    for a, pa in ds:                       # a policy year: two dates ~ one year apart; dates next to "period / from" first
        for b, pb in ds:
            if 360 <= (b - a).days <= 367:
                rank = (any(0 <= pa - n <= 60 for n in near), b)
                if best is None or rank > best[3]:
                    best = (a, b, min(pa, pb), rank)
    if best:
        out['indemFrom'] = (best[0].isoformat(), around(U, best[2], 110))
        out['indemTo'] = (best[1].isoformat(), around(U, best[2], 110))
    m = None
    for lab in (r'SUM\s*INSURED', r'(?:INDEMNITY\s*LIMIT|LIMIT\s*OF\s*(?:INDEMNITY|LIABILITY))', r'ANY\s*ONE\s*(?:CLAIM|ACCIDENT)'):
        m = re.search(lab + r'[^0-9]{0,30}?(?:RS\.?|INR|₹)?\s*([\d,]{6,})', U)
        if m:
            break
    if m:
        v = int(m.group(1).replace(',', ''))
        if 100000 <= v <= 500000000:
            out['indemSum'] = (str(v), around(U, m.start()))
    return out


STATES = r'MAHARASHTRA|GUJARAT|KARNATAKA|DELHI|TAMIL\s*NADU|KERALA|TRAVANCORE[\s\-]*COCHIN|ANDHRA\s*PRADESH|TELANGANA|MADHYA\s*PRADESH|RAJASTHAN|UTTAR\s*PRADESH|WEST\s*BENGAL|BIHAR|GOA|PUNJAB|HARYANA|ORISSA|ODISHA|ASSAM|JHARKHAND|CHHATTISGARH|UTTARAKHAND|HIMACHAL\s*PRADESH|JAMMU\s*(?:AND|&)\s*KASHMIR'


def council(U):
    out = {}
    m = re.search(r'NATIONAL\s*MEDICAL\s*COMMISSION|MEDICAL\s*COUNCIL\s*OF\s*INDIA|(' + STATES + r')\s*(?:STATE\s*)?MEDICAL\s*COUNCIL', U[:1500])
    if m:
        name = 'National Medical Commission' if 'COMMISSION' in m.group(0) else 'Medical Council of India' if 'OF INDIA' in m.group(0) \
            else re.sub(r'\s+', ' ', m.group(1)).title() + ' Medical Council'
        out['regCouncil'] = (name, around(U, m.start()))
    m = re.search(r'DATE\s*OF\s*REGISTRATION|REGISTERED\s*ON|REGISTRATION\s*NO\.?[^A-Z]{0,30}DATED', U)
    if m:
        ds = [d for d, p in dates(U[m.end():m.end() + 60])]
        if ds and 1960 <= ds[0].year <= datetime.date.today().year:
            out['regDate'] = (ds[0].isoformat(), around(U, m.start()))
    return out


def pg_registration(U):
    m = re.search(r'REGISTRATION\s*NO\.?\s*[:\-.]*\s*(\d{2,4}\s*/\s*\d{1,2}\s*/\s*\d{2,6}|\d{4,10})', U)
    if not m:
        return {}
    no = re.sub(r'\s+', '', m.group(1))
    d = re.search(r'DATED\s*[:\-.]*', U[m.end():m.end() + 120])
    ds = [x for x, p in dates(U[m.end() + d.end():m.end() + d.end() + 40])] if d else []
    return {'pgRegNo': (no + (', ' + ds[0].strftime('%d-%m-%Y') if ds else ''), around(U, m.start()))}


# known awarding bodies (OCR of seals / Gothic script is too noisy to take an unknown name as it is)
UNIS = [(r'MAHARASHTRA\s*UNIVERSITY\s*OF\s*HEALTH|\bMUHS\b', 'Maharashtra University of Health Sciences, Nashik'),
        (r'UNIVERSITY\s*OF\s*(MUMBAI|BOMBAY)|(MUMBAI|BOMBAY)\s*UNIVERSITY', 'University of Mumbai'),
        (r'NATIONAL\s*BOARD\s*OF\s*EXAM', 'National Board of Examinations in Medical Sciences, New Delhi'),
        (r'COLLEGE\s*OF\s*PHYSICIANS\s*(AND|&)\s*SURGEONS', 'College of Physicians & Surgeons, Mumbai'),
        (r'SAVITRIBAI\s*PHULE|UNIVERSITY\s*OF\s*(PUNE|POONA)|(PUNE|POONA)\s*UNIVERSITY', 'Savitribai Phule Pune University (University of Pune)'),
        (r'NAGPUR\s*UNIVERSITY|UNIVERSITY\s*OF\s*NAGPUR|TUKADOJI', 'RTM Nagpur University'),
        (r'SHIVAJI\s*UNIVERSITY', 'Shivaji University, Kolhapur'),
        (r'MARATHWADA\s*UNIVERSITY|BABASAHEB\s*AMBEDKAR\s*MARATHWADA', 'Dr. Babasaheb Ambedkar Marathwada University'),
        (r'RAMANAND\s*TEERTH', 'Swami Ramanand Teerth Marathwada University'),
        (r'AMRAVATI\s*UNIVERSITY|SANT\s*GADGE\s*BABA', 'Sant Gadge Baba Amravati University'),
        (r'NORTH\s*MAHARASHTRA\s*UNIVERSITY', 'North Maharashtra University'),
        (r'RAJIV\s*GANDHI\s*UNIVERSITY\s*OF\s*HEALTH', 'Rajiv Gandhi University of Health Sciences, Karnataka'),
        (r'NTR\s*UNIVERSITY', 'Dr. NTR University of Health Sciences'),
        (r'M\.?\s*G\.?\s*R\.?\s*MEDICAL\s*UNIVERSITY', 'The Tamil Nadu Dr. M.G.R. Medical University'),
        (r'KERALA\s*UNIVERSITY\s*OF\s*HEALTH', 'Kerala University of Health Sciences'),
        (r'GUJARAT\s*UNIVERSITY', 'Gujarat University'), (r'SAURASHTRA\s*UNIVERSITY', 'Saurashtra University'),
        (r'SAYAJIRAO', 'Maharaja Sayajirao University of Baroda'), (r'SOUTH\s*GUJARAT\s*UNIVERSITY', 'Veer Narmad South Gujarat University'),
        (r'ALIGARH\s*MUSLIM', 'Aligarh Muslim University'), (r'BANARAS\s*HINDU', 'Banaras Hindu University'),
        (r'UNIVERSITY\s*OF\s*DELHI|DELHI\s*UNIVERSITY', 'University of Delhi'), (r'UNIVERSITY\s*OF\s*CALCUTTA', 'University of Calcutta'),
        (r'UNIVERSITY\s*OF\s*INDORE|DEVI\s*AHILYA', 'Devi Ahilya Vishwavidyalaya (University of Indore)'),
        (r'D\.?\s*Y\.?\s*PATIL', 'Dr. D. Y. Patil Vidyapeeth (deemed university)'), (r'BHARATI\s*VIDYAPEETH', 'Bharati Vidyapeeth (deemed university)'),
        (r'DATTA\s*MEGHE', 'Datta Meghe Institute of Medical Sciences (deemed university)'),
        (r'KRISHNA\s*INSTITUTE\s*OF\s*MEDICAL', 'Krishna Institute of Medical Sciences (deemed university)'),
        (r'MANIPAL\s*(ACADEMY|UNIVERSITY)', 'Manipal Academy of Higher Education'), (r'SULTAN\s*QABOOS', 'Sultan Qaboos University'),
        (r'NARSEE\s*MONJEE|NMIMS', 'SVKM\'s NMIMS (deemed university)')]
UNIS = [(re.compile(r), n) for r, n in UNIS]


def university(U):
    hits = [(m.start(), n) for rx, n in UNIS for m in [rx.search(U[:1500])] if m]
    if not hits:
        return None
    pos, name = min(hits)
    return (name, around(U, pos))


# Aadhaar: 12 digits (first 2-9) with a valid Verhoeff check digit; masked cards (XXXX XXXX 1234) give nothing
_VD = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],
       [5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]]
_VP = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],
       [4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]]


def aadhaar_ok(n):
    c = 0
    for i, ch in enumerate(reversed(n)):
        c = _VD[c][_VP[i % 8][int(ch)]]
    return c == 0


def aadhaar(U):
    found = {}
    for m in re.finditer(r'(?<![\dX])([2-9]\d{3})\s?(\d{4})\s?(\d{4})(?!\d)', U):
        n = ''.join(m.groups())
        if aadhaar_ok(n) and not re.search(r'VID\s*:?\s*$', U[max(0, m.start() - 8):m.start()]):
            found.setdefault(n, m.start())
    if len(found) != 1:                    # none, or two different numbers on one document: leave it
        return {}
    n, pos = next(iter(found.items()))
    return {'aadhaar': (n, re.sub(r'\d{4}(?=\D*\d{4}\D*$)', 'XXXX', around(U, pos, 40))[:0] + 'Aadhaar number ending ' + n[-4:])}


TYPES = {'Aadhaar / ID proof': aadhaar, 'Professional indemnity': indemnity, 'MMC reg. UG': council, 'MMC renewal': council, 'MMC reg. PG': pg_registration,
         'MBBS degree': lambda U: {'ugUniversity': university(U)} if university(U) else {},
         'MBBS passing': lambda U: {'ugUniversity': university(U)} if university(U) else {},
         'PG degree': lambda U: {'pgUniversity': university(U)} if university(U) else {},
         'PG passing': lambda U: {'pgUniversity': university(U)} if university(U) else {}}


def main():
    con = sqlite3.connect(bd.DB)
    names = {i: [w for w in re.findall(r'[A-Z]{3,}', (n or '').upper()) if w not in ('DR', 'DOCTOR')] for i, n in con.execute('SELECT id, name FROM doctors')}
    rows = con.execute('SELECT a.doctor_id, a.doc_type, a.rel_path, a.sha256, a.modified FROM attachments a WHERE a.doc_type IN (%s)'
                       % ','.join('?' * len(TYPES)), list(TYPES)).fetchall()
    con.close()
    best = {}
    read = 0
    skipped = []
    for did, t, rel, sha, mod in rows:
        c = os.path.join(OCR_CACHE, (sha or '') + '.json')
        if not sha or not os.path.exists(c):
            continue
        j = json.load(open(c, encoding='utf-8'))
        U = (j.get('text') or '').upper()
        if len(U) < 40:
            continue
        read += 1
        got = TYPES[t](U)
        if 'aadhaar' in got and not any(w in U for w in names.get(did, [])):
            skipped.append((did, rel))     # doctor's name not on the card: may be someone else's Aadhaar
            continue
        for key, (val, ev) in got.items():
            k = (did, key)
            rank = (val if key in ('indemTo', 'indemFrom') else '', mod or '')     # latest policy / newest file wins
            if k not in best or rank > best[k]['rank']:
                best[k] = dict(id=did, key=key, val=val, doc=t, file=rel.split('/')[-1], path=rel, ev=ev[:140], rank=rank)
    # indemnity fields must come from the same policy document as the expiry date
    for (did, key), s in list(best.items()):
        to = best.get((did, 'indemTo'))
        if key.startswith('indem') and key != 'indemTo' and to and s['path'] != to['path']:
            del best[(did, key)]
    out = [{k: v for k, v in s.items() if k != 'rank'} for s in sorted(best.values(), key=lambda s: (s['id'], s['key']))]
    # the same Aadhaar in two doctors' folders: a duplicate record or a misfiled card - hold for review, file neither
    seen = {}
    for x in out:
        if x['key'] == 'aadhaar':
            seen.setdefault(x['val'], set()).add(x['id'])
    shared = {v: ids for v, ids in seen.items() if len(ids) > 1}
    if shared:
        with open(os.path.join(ROOT, 'reports', 'aadhaar_shared_review.csv'), 'w', encoding='utf-8-sig', newline='') as f:
            import csv as _csv; w = _csv.writer(f); w.writerow(['aadhaar_last4', 'doctor_ids', 'files'])
            for v, ids in shared.items():
                w.writerow(['XXXX XXXX ' + v[-4:], ' + '.join(sorted(ids)), ' | '.join(x['path'] for x in out if x['key'] == 'aadhaar' and x['val'] == v)])
        out = [x for x in out if not (x['key'] == 'aadhaar' and x['val'] in shared)]
        print('Aadhaar held for review (same number in two doctors\' folders): %d numbers -> reports\\aadhaar_shared_review.csv' % len(shared))
    with open(OUT, 'w', encoding='utf-8') as fh:
        fh.write('/* Generated by tools/extract_doc_fields.py - suggestions only, raised for approval in the app. Keep inside the hospital network. */\n')
        fh.write('window.DOC_SUGGEST = ' + json.dumps({'builtAt': datetime.datetime.now().isoformat(timespec='seconds'), 'items': out}, ensure_ascii=False) + ';\n')
    import csv
    with open(REPORT, 'w', newline='', encoding='utf-8-sig') as fh:
        w = csv.writer(fh)
        w.writerow(['doctor_id', 'column', 'value', 'document_type', 'file', 'text_seen'])
        w.writerows([[s['id'], s['key'], ('XXXX XXXX ' + s['val'][-4:]) if s['key'] == 'aadhaar' else s['val'], s['doc'], s['path'], s['ev']] for s in out])
    print('documents read: %d of %d' % (read, len(rows)))
    print('Aadhaar numbers left out (doctor\'s name not on the card): %d' % len(skipped))
    print('suggestions: %d for %d doctors -> %s' % (len(out), len({s['id'] for s in out}), OUT))
    for k, n in collections.Counter(s['key'] for s in out).most_common():
        print('   %-14s %d' % (k, n))


if __name__ == '__main__':
    main()
