"""
Build the Doctor Master database from the "Doctors Master" folder.

  python tools\\build_database.py            # scan, classify, write database + app data file
  python tools\\build_database.py --stats    # same, and print classification statistics

What it does (the folder itself is only READ - nothing is moved, renamed or deleted):
- One doctor per folder "<Name> - <Speciality>" (the "_NOT MATCHED - REVIEW" folder is skipped).
- Every file in the doctor folder (sub-folders included) becomes an attachment row.
- Each attachment is put into a document type from its file name, its sub-folder name and the name of
  the ORIGINAL source folder (from the copy manifest in reports\\), e.g. "CVs" -> Resume.
  Rule used is stored in column `rule` and `confidence` (high / medium / low) so it can be reviewed.
- Qualifications (MBBS, MD, MS, DNB, DM, MCh, fellowships...) are picked up from certificate file names
  and from the text of Word (.docx) CVs and stored in the new resume / education columns.

Output
- database\\doctor_master.db        SQLite: doctors, attachments, qualifications, doc_types, build_runs
- frontend\\prototype\\master_data.js  same data for the browser app (window.MASTER_DATA)
- reports\\database_build_<stamp>.csv  one line per attachment with the classification, for review
"""
import csv, datetime, glob, json, os, re, sqlite3, sys, zipfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from import_master import import_master
from integration_db import ensure as ensure_integration_store

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MASTER = os.path.join(ROOT, 'Doctors Master')
DBDIR = os.path.join(ROOT, 'database')
DB = os.path.join(DBDIR, 'doctor_master.db')
APPDATA = os.path.join(ROOT, 'frontend', 'prototype', 'master_data.js')
REPORTS = os.path.join(ROOT, 'reports')
SKIP_DIRS = {'_NOT MATCHED - REVIEW'}
SKIP_FILES = {'desktop.ini', 'thumbs.db', '.ds_store'}

# document types: (name, owner, required-rule, group)  -- first 13 match the MASTER sheet "attached" columns
DOC_TYPES = [
    ('PAN card', 'hr', 'all', 'kyc'),
    ('Cancel cheque', 'fin', 'all', 'kyc'),
    ('Empanelment / Offer letter', 'hr', 'all', 'contract'),
    ('Resume', 'hr', 'all', 'resume'),
    ('MBBS passing', 'med', 'all', 'education'),
    ('MBBS degree', 'med', 'all', 'education'),
    ('PG passing', 'med', 'pg', 'education'),
    ('PG degree', 'med', 'pg', 'education'),
    ('MMC reg. UG', 'med', 'all', 'registration'),
    ('MMC reg. PG', 'med', 'pg', 'registration'),
    ('MMC renewal', 'med', 'all', 'registration'),
    ('Additional qualification', 'med', 'super', 'professional'),
    ('Professional indemnity', 'med', 'all', 'professional'),
    # new, not required - keep every attachment visible somewhere
    ('LOA / Agreement', 'fin', 'none', 'contract'),
    ('Aadhaar / ID proof', 'hr', 'none', 'kyc'),
    ('Experience certificate', 'hr', 'none', 'resume'),
    ('Education certificates (combined)', 'med', 'none', 'education'),
    ('Declarations & forms', 'hr', 'none', 'contract'),
    ('Photograph', 'hr', 'none', 'kyc'),
    ('Unlabelled image / scan', 'hr', 'none', 'other'),
    ('Combined documents', 'hr', 'none', 'other'),
    ('Other', 'hr', 'none', 'other'),
]

W = lambda *ws: re.compile(r'(?<![a-z])(' + '|'.join(ws) + r')(?![a-z])', re.I)
PG_WORDS = r'md|m\.d|ms|m\.s|dnb|d\.n\.b|dm|d\.m|mch|m\.ch|m ch|post ?grad\w*|pg|diploma|dch|dgo|da|dmrd|dmrt|dpm|dlo|dortho|d ortho|mds|frcs|mrcp|frcr|mrcog|frcog|fellowship'
RX = {
    'aadhaar': W(r'e?aa?dh?aa?r\w*', r'adhar\w*', 'aadar', 'uid', 'voter', 'passport', 'driving', 'licen[cs]e'),
    'pan': W('pan', r'pan ?card', 'pancard', r'p\.a\.n'),
    'cheque': W(r'canc?ell?e?d?', r'che?que?s?', 'cheq', 'chq', 'passbook', r'bank ?details?', 'bank', 'neft', 'ecs', 'mandate'),
    'indem': W(r'indemn\w*', r'ind[ea]mn\w*', r'inde?mini?t\w*', r'indimin\w*', 'malpractice', r'insurance', r'\w*policy\w*', 'pi'),
    'mmc': W(r'mmc\w*', 'mci', 'nmc', r'medical council', r'council', r'registration', r'reg', r'regn', r'reg\.', 'dmc', 'gmc', 'kmc'),
    'renew': W(r'renew\w*', 'rennewal', 'renewel', 'valid', 'till', 'upto', r'20[2-3]\d'),
    'resume': W('cv', r'c\.v', r'c v', r'resume', r'résumé', 'bio', r'bio ?data', 'biodata', r'curriculum', 'profile', 'cvs'),
    'offer': W(r'offer', r'empanel\w*', r'empanl\w*', r'empalnel\w*', r'appointment', r'joining', r'onboarding', 'adip', r'credential\w*', r'privileg\w*'),
    'loa': W('loa', r'agreement', r'contracts?', r'extension', r'addendum', r'annexure', r'renewal letter', r'mou', r'retainer', r'consultancy', r'doctor ?contract\w*'),
    'mbbs': W(r'bachelor of medicine', 'mbbs', r'm\.b\.b\.s', 'bams', 'bhms', 'bds', r'b\.d\.s', r'undergrad\w*', 'ug', 'internship'),
    'pg': re.compile(r'(?<![a-z])(' + PG_WORDS + r')(?![a-z])', re.I),
    'super': W('dm', r'd\.m', 'mch', r'm\.ch', r'super ?speciali\w*', r'fellowship', r'fellow', 'frcs', 'mrcp', 'frcr', 'mrcog', 'fnb', r'fic\w*', 'fccp', 'fesc', 'facc', 'idccm', 'ifccm', 'edic', 'ebir'),
    'addl': W(r'fellowship', r'fellow', r'course', r'training', r'workshop', r'cme', r'bls', r'acls', r'atls', r'pals', r'nals', r'membership', r'diploma', r'certi', r'robotic', r'observership'),
    'passing': W(r'pass\w*', r'mark ?sheets?', r'marksheet', r'marks', r'provisional', r'result', r'attempt', r'transcript'),
    'degree': W(r'degree', r'convocation', r'connocation', r'certificat\w*', r'cert'),
    'photo': W(r'photo', r'photograph', r'pic', r'passport size', r'passport photo'),
    'exp': W(r'experi\w*', r'experiewnce', 'exp', r'relieving', r'service certificate', r'work ?ex'),
    'edu': W(r'educat\w*', r'educatuional', r'qualifications?', r'academic\w*'),
    'forms': W(r'declarations?', r'hepatitis', r'immuni[sz]ation', r'code of conduct', r'confidentiality', r'non disclosure', r'nda', r'conflict of interest', r'profession tax', r'form ?16\w*', 'tds', r'receipt', r'consultation ?(code )?creation', r'undertaking', r'consent', r'self ?attest\w*'),
    'combined': W(r'docs?', r'documents?', r'kyc', r'supporting', r'details', r'all', r'files', r'scan', r'combined', r'merged'),
}
# original source-folder hints (from the copy manifest)
SRC_HINTS = [
    (re.compile(r'\\CVs\\', re.I), 'Resume', 'source folder "CVs"'),
    (re.compile(r'\\cancelled cheque\\', re.I), 'Cancel cheque', 'source folder "cancelled cheque"'),
    (re.compile(r'\\Consultant Offer Letter Scan\\', re.I), 'Empanelment / Offer letter', 'source folder "Consultant Offer Letter Scan"'),
    (re.compile(r'\\(Digital LOA|Digital Contracts|Digital contracts|Extension letter|Variable pay LOA|Visiting LOA|Internal Audit Doc July 2021 Loa)', re.I), 'LOA / Agreement', 'LOA / contract source folder'),
]
IMG = {'jpg', 'jpeg', 'png', 'jfif', 'gif', 'tif', 'tiff', 'bmp'}


def classify(fname, sub, src, surname=''):
    """Return (doc type, rule, confidence). fname = file name, sub = sub-folder path inside doctor folder."""
    base = os.path.splitext(fname)[0]
    t = re.sub(r'[_\-+()\[\],]+', ' ', base)
    ctx = re.sub(r'[_\-+()\[\],\\/]+', ' ', sub or '')
    ext = os.path.splitext(fname)[1].lower().lstrip('.')
    has = lambda k, s=t: bool(RX[k].search(s))
    pg, sup, mb = has('pg'), has('super'), has('mbbs')

    if has('aadhaar') and has('pan'):
        return 'Combined documents', 'PAN + Aadhaar in one file', 'medium'
    if has('pan') and not has('combined'):
        return 'PAN card', 'file name: PAN', 'high'
    if has('aadhaar'):
        return 'Aadhaar / ID proof', 'file name: Aadhaar / ID', 'high'
    if has('cheque'):
        return 'Cancel cheque', 'file name: cheque / bank', 'high'
    if has('indem'):
        return 'Professional indemnity', 'file name: indemnity / policy', 'high'
    if has('resume'):
        return 'Resume', 'file name: CV / resume', 'high'
    if has('mmc') and not (has('loa') and not has('renew')):
        if has('renew') and re.search(r'renew|valid|till|upto', t, re.I):
            return 'MMC renewal', 'file name: MMC + renewal', 'high'
        if pg or sup or re.search(r'(?<![a-z])(add\w*|additional)(?![a-z])', t, re.I):
            return 'MMC reg. PG', 'file name: MMC + PG degree', 'high'
        if has('renew'):
            return 'MMC renewal', 'file name: MMC + year', 'medium'
        return 'MMC reg. UG', 'file name: MMC registration', 'medium'
    if has('forms'):
        return 'Declarations & forms', 'file name: declaration / form', 'high'
    if has('exp'):
        return 'Experience certificate', 'file name: experience', 'high'
    if has('offer'):
        return 'Empanelment / Offer letter', 'file name: offer / empanelment', 'high'
    if has('loa'):
        return 'LOA / Agreement', 'file name: LOA / agreement', 'high'
    if mb and not (pg or sup):
        return ('MBBS passing', 'file name: MBBS + passing', 'high') if has('passing') else ('MBBS degree', 'file name: MBBS', 'high' if has('degree') else 'medium')
    if sup and not re.search(r'(?<![a-z])(md|ms|dnb)(?![a-z])', t, re.I):
        return 'Additional qualification', 'file name: DM / MCh / fellowship', 'high'
    if pg:
        return ('PG passing', 'file name: PG + passing', 'high') if has('passing') else ('PG degree', 'file name: PG degree', 'high' if has('degree') else 'medium')
    if has('edu'):
        return 'Education certificates (combined)', 'file name: educational qualifications', 'medium'
    if has('addl'):
        return 'Additional qualification', 'file name: certificate / course', 'medium'
    if has('passing') or has('degree'):
        return 'Education certificates (combined)', 'file name: certificate / degree (level not stated)', 'low'
    for rx, typ, why in SRC_HINTS:
        if rx.search(src or ''):
            return typ, why, 'medium'
    if ctx:
        r = classify(os.path.basename(sub) + '.x', '', '')
        if r[0] not in ('Other', 'Combined documents'):
            return r[0], 'sub-folder name: ' + r[1], 'low'
    if has('photo') and not re.search(r'photo-\d{4}', base, re.I):
        return 'Photograph', 'file name: photo', 'medium'
    if ext in IMG and (re.search(r'\d{4,}|^(img|image|dsc|scan|screenshot|new doc|documents?)', base, re.I) or len(t.split()) <= 1):
        return 'Unlabelled image / scan', 'image with camera / scanner name - open to identify', 'low'
    if has('combined') or re.search(r'\bdr\.?\s', t, re.I) or (surname and re.search(r'(?<![a-z])' + re.escape(surname) + r'(?![a-z])', t, re.I)):
        return 'Combined documents', 'file name: documents / doctor name only', 'low'
    return 'Other', 'no keyword matched', 'low'


DEG_RX = re.compile(r'(?<![A-Za-z])(MBBS|M\.B\.B\.S|BDS|MDS|MD|M\.D|MS|M\.S|DNB|D\.N\.B|DM|D\.M|MCh|M\.Ch|M\.CH|DCH|DGO|DA|DMRD|DMRT|DPM|DLO|D\.?Ortho|FRCS|MRCP|FRCR|MRCOG|FRCOG|FNB|FCPS|FICS|FACS|FACC|FESC|FCCP|IDCCM|IFCCM|EDIC|PhD|Fellowship)(?![A-Za-z])')
NORM = {'M.B.B.S': 'MBBS', 'M.D': 'MD', 'M.S': 'MS', 'D.N.B': 'DNB', 'D.M': 'DM', 'M.Ch': 'MCh', 'M.CH': 'MCh', 'MCH': 'MCh', 'D.Ortho': 'D Ortho', 'DOrtho': 'D Ortho', 'Fellowship': 'Fellowship'}
LEVEL = {'MBBS': 'UG', 'BDS': 'UG', 'MD': 'PG', 'MS': 'PG', 'DNB': 'PG', 'MDS': 'PG', 'DCH': 'PG Diploma', 'DGO': 'PG Diploma', 'DA': 'PG Diploma',
         'DMRD': 'PG Diploma', 'DMRT': 'PG Diploma', 'DPM': 'PG Diploma', 'DLO': 'PG Diploma', 'D Ortho': 'PG Diploma', 'DM': 'Super speciality', 'MCh': 'Super speciality',
         'PhD': 'Doctorate'}
ORDER = ['MBBS', 'BDS', 'MD', 'MS', 'DNB', 'MDS', 'DCH', 'DGO', 'DA', 'DMRD', 'DMRT', 'DPM', 'DLO', 'D Ortho', 'DM', 'MCh', 'PhD']
INST_RX = re.compile(r"([A-Z][A-Za-z.&' ]{2,60}(?:Medical College|College|University|Institute|Hospital|AIIMS|PGIMER|KEM|Seth G\.?S\.?)[A-Za-z.,&' ]{0,40})")
YEAR_RX = re.compile(r'(?<!\d)(19[6-9]\d|20[0-2]\d)(?!\d)')


def degrees_in(text):
    out = []
    for m in DEG_RX.finditer(text):
        d = NORM.get(m.group(1), m.group(1).replace('.', '').upper() if m.group(1) not in ('MCh', 'PhD', 'Fellowship') else m.group(1))
        d = {'MCH': 'MCh', 'DORTHO': 'D Ortho', 'FELLOWSHIP': 'Fellowship'}.get(d, d)
        if d not in out:
            out.append(d)
    return out


def docx_text(path):
    try:
        with zipfile.ZipFile(lp(path)) as z:
            xml = z.read('word/document.xml').decode('utf-8', 'ignore')
        xml = re.sub(r'</w:p>', '\n', xml)
        return re.sub(r'<[^>]+>', '', xml)
    except Exception:
        return ''


def lp(p):
    p = os.path.abspath(p)
    return p if p.startswith('\\\\?\\') or os.name != 'nt' else '\\\\?\\' + p


def load_manifest():
    """dest_rel (current folder names) -> (src, sha256)"""
    files = sorted(glob.glob(os.path.join(REPORTS, 'doctors_master_manifest_*.csv')))
    if not files:
        return {}
    ren = {}
    for rf in sorted(glob.glob(os.path.join(REPORTS, 'doctors_master_rename_*.csv'))):
        for r in csv.DictReader(open(rf, encoding='utf-8-sig')):
            if r.get('result') == 'renamed':
                ren[r['old_name']] = r['new_name']
    out = {}
    for r in csv.DictReader(open(files[-1], encoding='utf-8-sig')):
        rel = r['dest_rel']
        top, _, rest = rel.partition('\\')
        rel = ren.get(top, top) + ('\\' + rest if rest else '')
        out[rel.lower()] = (r['src'], r['sha256'])
    return out


def split_folder(name):
    if ' - ' in name:
        n, s = name.split(' - ', 1)
    else:
        n, s = name, ''
    s = '' if s.strip().lower() in ('speciality not known', 'review') else s.strip()
    specs = [x.strip() for x in s.split(';') if x.strip()]
    return n.strip(), specs


def main():
    stats = '--stats' in sys.argv
    man = load_manifest()
    now = datetime.datetime.now()
    stamp = now.strftime('%Y%m%d_%H%M%S')
    doctors, atts, quals = [], [], []
    folders = sorted(d for d in os.listdir(MASTER) if os.path.isdir(os.path.join(MASTER, d)) and d not in SKIP_DIRS)
    # keep the same Doctor ID for a folder across rebuilds (IDs are referenced by edits saved in the app)
    old = {}
    if os.path.exists(DB):
        try:
            con = sqlite3.connect(DB)
            cols = {r[1] for r in con.execute('PRAGMA table_info(doctors)')}
            mn = 'master_name' if 'master_name' in cols else 'NULL'
            old = {(f if f else 'MASTER:' + (str(c) if c else str(m))): i for f, i, c, m in con.execute(f'SELECT folder, id, dr_code, {mn} FROM doctors')}
            con.close()
        except sqlite3.Error:
            old = {}
    nxt = max([int(v[3:]) for v in old.values()] + [10000]) + 1
    # documents uploaded from the app (tools/serve.py): keep the type chosen at upload, and the doctor's ID
    # when the upload created the folder for a doctor who was on the MASTER sheet only
    upl = {}
    up_csv = os.path.join(ROOT, 'database', 'uploads_manifest.csv')
    if os.path.exists(up_csv):
        with open(up_csv, encoding='utf-8-sig', newline='') as fh:
            upl = {r['rel_path'].replace('/', '\\').lower(): r for r in csv.DictReader(fh)}
    used = set(old[f] for f in folders if f in old)
    for i, folder in enumerate(folders):
        claim = [r['doctor_id'] for k, r in upl.items() if k.startswith(folder.lower() + '\\') and r.get('doctor_id')]
        if folder in old:
            did = old[folder]
        elif claim and claim[0] in old.values() and claim[0] not in used:
            did = claim[0]
            used.add(did)
        else:
            did = 'DM-%05d' % nxt
            nxt += 1
        name, specs = split_folder(folder)
        srcs, degs_files, degs_cv, cv_insts, cv_years = [], [], [], [], []
        resume_dates, loa_ends = [], []
        base = os.path.join(MASTER, folder)
        for dp, dn, fn in os.walk(lp(base)):
            for f in sorted(fn):
                if f.lower() in SKIP_FILES or f.startswith('~$'):
                    continue
                full = os.path.join(dp, f)
                rel = os.path.relpath(full, lp(MASTER)).replace('/', '\\')
                sub = os.path.relpath(dp, lp(base))
                sub = '' if sub == '.' else sub
                src, sha = man.get(rel.lower(), ('', ''))
                if src:
                    srcs.append(src)
                typ, rule, conf = classify(f, sub, src, name.split()[-1] if name.split() else '')
                u = upl.get(rel.lower())
                if u:
                    typ, rule, conf, sha = u['doc_type'], 'Uploaded in the app by %s on %s' % (u['uploaded_by'], u['uploaded_at'][:16].replace('T', ' ')), 'high', u['sha256']
                st = os.stat(full)
                mdate = datetime.date.fromtimestamp(st.st_mtime).isoformat()
                a = dict(doctor_id=did, doc_type=typ, file_name=f, rel_path=rel.replace('\\', '/'), sub_folder=sub.replace('\\', '/'),
                         ext=os.path.splitext(f)[1].lower().lstrip('.'), size=st.st_size, modified=mdate, sha256=sha,
                         source_path=src, rule=rule, confidence=conf)
                atts.append(a)
                fd = degrees_in(os.path.splitext(f)[0] + ' ' + sub)
                if typ in ('MBBS passing', 'MBBS degree', 'PG passing', 'PG degree', 'Additional qualification', 'MMC reg. PG'):
                    for g in fd:
                        if g not in degs_files:
                            degs_files.append(g)
                        quals.append(dict(doctor_id=did, degree=g, level=LEVEL.get(g, 'Additional / professional'), source='certificate file name', evidence=a['rel_path']))
                if typ == 'LOA / Agreement':
                    yrs = [int(y) for y in YEAR_RX.findall(os.path.splitext(f)[0])]
                    if yrs:
                        loa_ends.append((max(yrs), min(yrs), a['rel_path']))
                if typ == 'Resume':
                    resume_dates.append(mdate)
                    if a['ext'] == 'docx':
                        txt = docx_text(full)
                        edu_lines = '\n'.join(l for l in txt.split('\n') if re.search(r'M\.?B\.?B\.?S|qualification|degree|universit|college|board|fellowship', l, re.I))
                        for g in degrees_in(edu_lines):
                            if g not in degs_cv:
                                degs_cv.append(g)
                                quals.append(dict(doctor_id=did, degree=g, level=LEVEL.get(g, 'Additional / professional'), source='CV text (.docx)', evidence=a['rel_path']))
                        cv_insts += [m.strip(' ,.') for m in INST_RX.findall(txt)][:6]
                        cv_years += YEAR_RX.findall(txt)
        my = [a for a in atts if a['doctor_id'] == did]
        fixed = sum('FIXED' in s.upper() for s in srcs)
        visit = sum('VISITING' in s.upper() for s in srcs)
        resigned = any('resigned' in s.lower() for s in srcs)
        alld = [g for g in ORDER if g in degs_files or g in degs_cv]
        extra = [g for g in degs_files + degs_cv if g not in ORDER and g not in ('Fellowship',)]
        extra = list(dict.fromkeys(extra))
        pick = lambda lv: ', '.join(g for g in alld if LEVEL.get(g) == lv) or None
        doctors.append(dict(
            id=did, folder=folder, name='Dr. ' + name, spec=specs[0] if specs else None, spec_all='; '.join(specs) or None,
            type='Fixed' if fixed > visit else ('Visiting' if visit or not fixed else 'Fixed'),
            source_status='Resigned (source folder "Resigned Fulltimers")' if resigned else None,
            qual=', '.join(alld + extra) or None,
            ug_degree=pick('UG'), pg_degree=', '.join(x for x in [pick('PG'), pick('PG Diploma')] if x) or None,
            super_spec=pick('Super speciality'), fellowships=', '.join(extra + (['Fellowship'] if 'Fellowship' in degs_files + degs_cv else [])) or None,
            cv_institutions='; '.join(dict.fromkeys(cv_insts)) or None,
            cv_first_year=min(cv_years) if cv_years else None,
            resume_date=max(resume_dates) if resume_dates else None,
            qual_source=' + '.join(x for x in ['certificate file names' if degs_files else '', 'CV text' if degs_cv else ''] if x) or None,
            loa_hint=('%d-%d' % (max(loa_ends)[1], max(loa_ends)[0]) if max(loa_ends)[1] != max(loa_ends)[0] else str(max(loa_ends)[0])) if loa_ends else None,
            loa_hint_file=max(loa_ends)[2] if loa_ends else None,
            files=len(my), classified=sum(a['doc_type'] not in ('Other', 'Combined documents') for a in my),
        ))
        if (i + 1) % 100 == 0:
            print(f'  scanned {i + 1}/{len(folders)} doctor folders')

    flag_duplicates(doctors)
    imp_report, sources, wb_path = [], {}, None
    if '--no-master' not in sys.argv:
        state = {'n': nxt}

        def new_id(key):
            if key in old:
                return old[key]
            i = 'DM-%05d' % state['n']
            state['n'] += 1
            return i
        mp = sys.argv[sys.argv.index('--master') + 1] if '--master' in sys.argv else None
        imp_report, sources, wb_path = import_master(doctors, mp, new_id)
        with open(os.path.join(REPORTS, f'master_import_{stamp}.csv'), 'w', newline='', encoding='utf-8-sig') as fh:
            w = csv.writer(fh)
            w.writerow(['Sheet', 'Row', 'Name in sheet', 'Doctor ID', 'Doctor in database', 'Folder', 'How matched'])
            byid = {d['id']: d for d in doctors}
            for r in imp_report:
                d = byid.get(r['doctor'], {})
                w.writerow([r['sheet'], r['row'], r['name'], r['doctor'], d.get('name', ''), d.get('folder') or '', r['how']])
    # "Dr." is kept in its own Title column - the name column holds the name only
    for d in doctors:
        m = re.match(r'^\s*(dr\.?|doctor)\s+', d['name'] or '', re.I)
        d['title'], d['name'] = ('Dr.', d['name'][m.end():].strip()) if m else (None, d['name'])
    write_db(doctors, atts, quals, now, sources, wb_path)
    write_appdata(doctors, atts, now, sources)
    rep = os.path.join(REPORTS, f'database_build_{stamp}.csv')
    with open(rep, 'w', newline='', encoding='utf-8-sig') as fh:
        w = csv.writer(fh)
        w.writerow(['Doctor ID', 'Doctor', 'Document type', 'Confidence', 'Rule', 'File', 'Path in Doctors Master', 'Original source'])
        names = {d['id']: d['name'] for d in doctors}
        for a in atts:
            w.writerow([a['doctor_id'], names[a['doctor_id']], a['doc_type'], a['confidence'], a['rule'], a['file_name'], a['rel_path'], a['source_path']])
    print(f'doctors: {len(doctors)}  attachments: {len(atts)}  qualifications found: {len(quals)}')
    print(f'database: {DB}\napp data: {APPDATA}\nreview list: {rep}')
    if stats:
        from collections import Counter
        for k, v in Counter(a['doc_type'] for a in atts).most_common():
            print(f'  {v:5}  {k}')
        print(Counter(a['confidence'] for a in atts))
    ensure_integration_store()   # sync state for the payout portal - kept across rebuilds


def flag_duplicates(doctors):
    """Same doctor in two folders (spelling differences) -> possible_duplicate_of, for review. Nothing is merged."""
    import difflib
    norm = lambda n: re.sub(r'[^a-z ]', '', n.lower().replace('dr. ', '')).split()
    for d in doctors:
        d['possible_duplicate_of'] = None
    for i, a in enumerate(doctors):
        na = norm(a['name'])
        for b in doctors[i + 1:]:
            nb = norm(b['name'])
            if not na or not nb:
                continue
            same_first = na[0] == nb[0] or (len(na[0]) > 3 and difflib.SequenceMatcher(None, na[0], nb[0]).ratio() > .8)
            if same_first and difflib.SequenceMatcher(None, na[-1], nb[-1]).ratio() > .82 and difflib.SequenceMatcher(None, ' '.join(na), ' '.join(nb)).ratio() > .85:
                b['possible_duplicate_of'] = b['possible_duplicate_of'] or a['id']
                a['possible_duplicate_of'] = a['possible_duplicate_of'] or b['id']


SCHEMA = """
CREATE TABLE doctors(
  id TEXT PRIMARY KEY, folder TEXT, title TEXT, name TEXT NOT NULL, dr_code TEXT, sun_code TEXT,
  doctor_type TEXT, speciality TEXT, speciality_all TEXT, source_status TEXT, possible_duplicate_of TEXT, loa_period_from_file_name TEXT, loa_latest_file TEXT,
  qualification TEXT,
  -- resume / education / professional qualification columns (new)
  resume_on_file INTEGER, resume_date TEXT, resume_summary TEXT, total_experience_years REAL,
  ug_degree TEXT, ug_institute TEXT, ug_year INTEGER,
  pg_degree TEXT, pg_institute TEXT, pg_year INTEGER,
  super_speciality TEXT, super_institute TEXT, super_year INTEGER,
  fellowships TEXT, professional_memberships TEXT,
  cv_institutions TEXT, cv_first_year INTEGER, qualification_source TEXT,
  education_certificates INTEGER, professional_certificates INTEGER,
  files INTEGER, files_classified INTEGER, created_at TEXT
);
CREATE TABLE doc_types(name TEXT PRIMARY KEY, owner TEXT, required_rule TEXT, doc_group TEXT, sort INTEGER);
CREATE TABLE attachments(
  id INTEGER PRIMARY KEY, doctor_id TEXT NOT NULL REFERENCES doctors(id), doc_type TEXT REFERENCES doc_types(name),
  file_name TEXT, rel_path TEXT UNIQUE, sub_folder TEXT, ext TEXT, size INTEGER, modified TEXT, sha256 TEXT,
  source_path TEXT, rule TEXT, confidence TEXT, reviewed INTEGER DEFAULT 0
);
CREATE TABLE qualifications(
  id INTEGER PRIMARY KEY, doctor_id TEXT NOT NULL REFERENCES doctors(id), degree TEXT, level TEXT,
  subject TEXT, institute TEXT, year INTEGER, source TEXT, evidence TEXT
);
CREATE TABLE build_runs(at TEXT, doctors INTEGER, attachments INTEGER, qualifications INTEGER);
CREATE INDEX ix_att_doc ON attachments(doctor_id, doc_type);
CREATE INDEX ix_q_doc ON qualifications(doctor_id);
CREATE VIEW v_doctor_documents AS
  SELECT d.id, d.name, d.speciality, t.name AS doc_type, t.required_rule, COUNT(a.id) AS files
  FROM doctors d CROSS JOIN doc_types t LEFT JOIN attachments a ON a.doctor_id = d.id AND a.doc_type = t.name
  GROUP BY d.id, t.name;
"""
EDU = {'MBBS passing', 'MBBS degree', 'PG passing', 'PG degree'}
PROF = {'Additional qualification', 'MMC reg. UG', 'MMC reg. PG', 'MMC renewal', 'Professional indemnity'}


IMPORT_COLS = ['dr_code', 'sun_code', 'group_code', 'master_name', 'master_row', 'match', 'team_leader', 'grouping', 'pan', 'affiliation',
               'payout_status', 'loa_status', 'loa_start', 'loa_end', 'loa_note', 'bank_account', 'bank_name', 'ifsc', 'branch', 'account_name',
               'mobile', 'email', 'dob', 'address', 'mmc_no', 'mmc_valid', 'mmc_council', 'mmc_year', 'indemnity_date', 'no_folder', 'match_note',
               'experience_years', 'ug_institute', 'ug_year', 'pg_institute', 'pg_year', 'super_institute', 'super_year',
               'payee_type', 'payee_name', 'payee_id', 'payee_pan', 'pan_note', 'team_size']
DB_NAME = {'match': 'match_method', 'experience_years': 'total_experience_years'}


def write_db(doctors, atts, quals, now, sources=None, wb_path=None):
    os.makedirs(DBDIR, exist_ok=True)
    tmp = DB + '.tmp'
    if os.path.exists(tmp):
        os.remove(tmp)
    c = sqlite3.connect(tmp)
    c.executescript(SCHEMA)
    have = {r[1] for r in c.execute('PRAGMA table_info(doctors)')}
    for k in IMPORT_COLS:
        if DB_NAME.get(k, k) not in have:
            c.execute(f'ALTER TABLE doctors ADD COLUMN {DB_NAME.get(k, k)}')
    c.execute('CREATE TABLE field_sources(doctor_id TEXT, field TEXT, source TEXT, workbook TEXT)')
    c.executemany('INSERT INTO doc_types VALUES(?,?,?,?,?)', [(n, o, r, g, i) for i, (n, o, r, g) in enumerate(DOC_TYPES)])
    for d in doctors:
        mine = [a for a in atts if a['doctor_id'] == d['id']]
        c.execute('INSERT INTO doctors(id,folder,title,name,doctor_type,speciality,speciality_all,source_status,qualification,resume_on_file,resume_date,'
                  'ug_degree,pg_degree,super_speciality,fellowships,cv_institutions,cv_first_year,qualification_source,education_certificates,'
                  'professional_certificates,files,files_classified,created_at,possible_duplicate_of,loa_period_from_file_name,loa_latest_file) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
                  (d['id'], d['folder'], d.get('title'), d['name'], d['type'], d['spec'], d['spec_all'], d['source_status'], d['qual'],
                   int(any(a['doc_type'] == 'Resume' for a in mine)), d['resume_date'], d['ug_degree'], d['pg_degree'], d['super_spec'],
                   d['fellowships'], d['cv_institutions'], d['cv_first_year'], d['qual_source'],
                   sum(a['doc_type'] in EDU for a in mine), sum(a['doc_type'] in PROF for a in mine), d['files'], d['classified'], now.isoformat(timespec='seconds'), d['possible_duplicate_of'], d['loa_hint'], d['loa_hint_file']))
    for d in doctors:
        c.execute('UPDATE doctors SET ' + ','.join(f'{DB_NAME.get(k, k)}=?' for k in IMPORT_COLS) + ', qualification=?, ug_degree=?, pg_degree=?, super_speciality=?, fellowships=?, speciality=?, speciality_all=? WHERE id=?',
                  [d.get(k) for k in IMPORT_COLS] + [d['qual'], d['ug_degree'], d['pg_degree'], d['super_spec'], d['fellowships'], d['spec'], d['spec_all'], d['id']])
    wb = os.path.relpath(wb_path, ROOT) if wb_path else None
    c.executemany('INSERT INTO field_sources VALUES(?,?,?,?)', [(i, DB_NAME.get(f, f), s, wb) for (i, f), s in (sources or {}).items()])
    c.executemany('INSERT INTO attachments(doctor_id,doc_type,file_name,rel_path,sub_folder,ext,size,modified,sha256,source_path,rule,confidence) '
                  'VALUES(:doctor_id,:doc_type,:file_name,:rel_path,:sub_folder,:ext,:size,:modified,:sha256,:source_path,:rule,:confidence)', atts)
    c.executemany('INSERT INTO qualifications(doctor_id,degree,level,source,evidence) VALUES(:doctor_id,:degree,:level,:source,:evidence)', quals)
    c.execute('INSERT INTO build_runs VALUES(?,?,?,?)', (now.isoformat(timespec='seconds'), len(doctors), len(atts), len(quals)))
    c.commit()
    c.close()
    if os.path.exists(DB):
        os.replace(DB, DB.replace('.db', '_previous.db'))
    os.replace(tmp, DB)


def write_appdata(doctors, atts, now, sources=None):
    sources = sources or {}
    by = {}
    for a in atts:
        by.setdefault(a['doctor_id'], []).append([a['doc_type'], a['file_name'], a['rel_path'], a['size'], a['modified'], a['sha256'], a['confidence'], a['rule']])
    data = {'builtAt': now.isoformat(timespec='seconds'), 'docTypes': DOC_TYPES,
            'doctors': [{k: d[k] for k in ('id', 'folder', 'title', 'name', 'spec', 'spec_all', 'type', 'source_status', 'qual', 'ug_degree', 'pg_degree',
                                            'super_spec', 'fellowships', 'cv_institutions', 'cv_first_year', 'resume_date', 'qual_source', 'possible_duplicate_of', 'loa_hint', 'loa_hint_file')}
                        | {k: d.get(k) for k in IMPORT_COLS if d.get(k) not in (None, '')}   # full PAN / account no. - masked only in reports
                        | {'src': {f: s for (i, f), s in sources.items() if i == d['id']}}
                        | {'files': by.get(d['id'], [])}
                        for d in doctors]}
    with open(APPDATA, 'w', encoding='utf-8') as fh:
        fh.write('/* Generated by tools/build_database.py - do not edit by hand. Contains real doctor data: keep inside the hospital network. */\n')
        fh.write('window.MASTER_DATA = ')
        json.dump(data, fh, ensure_ascii=False, separators=(',', ':'))
        fh.write(';\n')


if __name__ == '__main__':
    main()
