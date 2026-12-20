r"""
Bulk "split & sort" of combined PDFs for every doctor (runs on this computer only - Windows OCR, nothing sent out).

  python tools\bulk_split.py plan  [--workers 4] [--max-pages 60]   # read + sort every page -> reports\bulk_split_plan.csv
  python tools\bulk_split.py apply                                   # write the new PDFs listed in the plan
  python tools\build_database.py                                     # then rebuild so the app shows them

Which files: PDFs of 2+ pages that are sorted as a BUNDLE (Combined documents, Education certificates (combined),
Other, Unlabelled image / scan). Single documents that happen to have several pages (agreements, CVs, policies,
front/back of a PAN / Aadhaar / MMC card) are already filed under their field and are left alone.

Per page: the page text (Windows OCR, cached in database\ocr_cache like the app) is matched against certificate wording
(same rules as the app's Split dialog). Only pages that clearly belong to a document type with master fields are cut
out; a second copy of the same certificate is skipped; consecutive pages of the same type become one document;
pages that cannot be typed stay only in the original. Each new PDF goes into
Doctors Master\<doctor>\Uploaded and into database\uploads_manifest.csv (type, source file + pages), so the app
files it under that document type. Originals are never changed, moved or deleted.
Resumable: the plan is written as it goes and finished files are skipped on a re-run.
"""
import collections, concurrent.futures as cf, csv, datetime, hashlib, json, os, re, sqlite3, subprocess, sys, tempfile, shutil, threading, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pdf_split  # noqa: E402
import build_database as bd  # noqa: E402

ROOT = bd.ROOT
FILES = bd.MASTER
OCR_CACHE = os.path.join(ROOT, 'database', 'ocr_cache')
OCR_PS = os.path.join(ROOT, 'tools', 'doc_text.ps1')
OCR_READER = 2
MANIFEST = os.path.join(ROOT, 'database', 'uploads_manifest.csv')
PLAN = os.path.join(ROOT, 'reports', 'bulk_split_plan.csv')
DONE = os.path.join(ROOT, 'reports', 'bulk_split_done.csv')
BUNDLE_TYPES = {'Combined documents', 'Education certificates (combined)', 'Other', 'Unlabelled image / scan'}
BAD = re.compile(r'[\\/:*?"<>|\x00-\x1f]')

# [type, regex on upper-case page text, reason] - first match wins (kept the same as frontend/prototype/split.js)
RULES = [
    ('Declarations & forms', r'CHECK\s*-?LIST|FOR\s*OFFICE\s*USE|APPLICATION\s*FOR\s*(ADDITIONAL|REGISTRATION|RENEWAL|THE\s*POST|EMPANEL)|APPLICATION\s*FORM', 'application form / checklist'),
    ('LOA / Agreement', r'M[OA0]\w?TE?\s*TO\s*L\s*I\s*FE|\bNABH\b|GLENEAGLES|\bGLOBA[A-Z]{0,2}\b|POLICY\s*NO\.?\s*:?\s*GH/|PRIVILEGES?\s*CRITERIA|CONFIDENTIAL\s*INFORMATION|SUSPECTED\s*FRAUD|DATE\s*OF\s*JOINING|\bYOU\s*SHALL\b|HEREINAFTER|\bWHEREAS\b|IN\s*WITNESS\s*WHEREOF|THE\s*COMPANY\s*SHALL', 'hospital letterhead / agreement clauses (not a certificate)'),
    ('Resume', r'CURRICULUM\s*VITAE|\bRESUME\b|BIO-?\s?DATA', 'CV / resume'),
    ('PAN card', r'INCOME\s*TAX\s*DEPARTMENT|PERMANENT\s*ACCOUNT\s*NUMBER', 'Income Tax Department / Permanent Account Number'),
    ('Aadhaar / ID proof', r'UNIQUE\s*IDENTIFICATION|ENROL+MENT\s*NO|\bVID\b|AADHAAR[\s\S]{0,200}\b\d{4}\s\d{4}\s\d{4}\b|\b\d{4}\s\d{4}\s\d{4}\b[\s\S]{0,200}AADHAAR|REPUBLIC\s*OF\s*INDIA[\s\S]*PASSPORT|ELECTION\s*COMMISSION|DRIVING\s*LICEN', 'identity document wording'),
    ('Cancel cheque', r'\bIFSC\b|CHEQUE|OR\s*BEARER|\bA/C\s*NO', 'cheque / bank wording'),
    ('Professional indemnity', r'INDEMNITY|SUM\s*INSURED|POLICY\s*(NO|NUMBER|PERIOD)|INSURANCE', 'insurance policy wording'),
    ('MMC renewal', r'(MEDICAL\s*COUNCIL|\bMMC\b)[\s\S]*(RENEW|VALID\s*(UP\s*TO|TILL|UPTO))', 'Medical Council + renewal / valid up to'),
    ('MMC reg. PG', r'(MEDICAL\s*COUNCIL|\bMMC\b)[\s\S]*(ADDITIONAL\s*QUALIFICATION|POST\s*-?GRADUATE|\bM\.?\s?D\b|\bDNB\b)', 'Medical Council + additional / PG qualification'),
    ('MMC reg. UG', r'MEDICAL\s*COUNCIL', 'Medical Council registration'),
    ('Additional qualification', r'FELLOWSHIP|FELLOW\s*OF|\bD\.\s?M\.|\bM\.\s?CH\b|DOCTORATE\s*OF\s*MEDICINE|MAGISTER\s*CHIRURGIAE', 'fellowship / super-speciality'),
    ('PG degree', r'NATIONAL\s*BOARD|\bNBE\b|DIPLOMATE|DOCTOR\s*OF\s*MEDICINE|MASTER\s*OF\s*SURGERY|\bM\.\s?D\.|\bM\.\s?S\.\s|POST\s*-?GRADUATE\s*(DEGREE|DIPLOMA)|DIPLOMA\s*IN\s*[A-Z]', 'PG degree / DNB / diploma wording'),
    ('MBBS', r'M\.?\s?B\.?\s?,?\s?B\.?\s?S\b|BACHELOR\s*OF\s*MEDICINE', 'MBBS / Bachelor of Medicine'),
    ('Experience certificate', r'EXPERIENCE\s*CERTIFICATE|TO\s*WHOM\s*IT\s*MAY\s*CONCERN|RELIEVING|WORKED\s*(WITH|AS|AT)', 'experience letter'),
    ('Resume', r'CURRICULUM\s*VITAE|\bRESUME\b|BIO-?\s?DATA', 'CV / resume'),
    ('Empanelment / Offer letter', r'EMPANEL|OFFER\s*LETTER|LETTER\s*OF\s*APPOINTMENT|APPOINTMENT\s*LETTER', 'offer / empanelment letter'),
    ('LOA / Agreement', r'AGREEMENT|LETTER\s*OF\s*ARRANGEMENT|\bLOA\b|PROFESSIONAL\s*FEE', 'agreement / LOA wording'),
    ('Declarations & forms', r'DECLARATION|UNDERTAKING', 'declaration / undertaking'),
]
RULES = [(t, re.compile(r), why) for t, r, why in RULES]
PASSING = re.compile(r'INTERNSHIP|PASSING|PASSED|PROVISIONAL|STATEMENT\s*OF\s*MARKS|MARKS\s*(OBTAINED|SHEET)|RESULT')
CONFER = re.compile(r'CONFERRED|ADMITTED\s*(HER|HIM|TO)|DEGREE\s*OF\s*(BACHELOR|DOCTOR|MASTER)')
# types cut out of a bundle: one-page-ish certificates / IDs that prove master fields.
# (Agreements, CVs and offer letters run over many pages - their later pages carry no heading, so they are not cut.)
CUT_TYPES = {'PAN card', 'Aadhaar / ID proof', 'Cancel cheque', 'Professional indemnity', 'MMC renewal', 'MMC reg. PG', 'MMC reg. UG',
             'Additional qualification', 'PG degree', 'PG passing', 'MBBS degree', 'MBBS passing'}


def lp(p):
    return pdf_split.lp(p)


def file_sha(full):
    h = hashlib.sha256()
    with open(lp(full), 'rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''):
            h.update(b)
    return h.hexdigest()


def good_lines(page):
    """Lines that look like real words (drops OCR noise from Gothic / handwritten script)."""
    out = []
    for ln in page.split('\n'):
        toks = re.findall(r"[A-Za-z][A-Za-z.'-]*", ln)
        if not toks:
            continue
        ok = [t for t in toks if not re.search(r'[bcdfghjklmnpqrstvwxz]{5,}', t, re.I) and not re.search(r'[A-Z][a-z]+[A-Z]', t)]
        if len(ok) / len(toks) >= 0.7 and any(len(t) >= 4 for t in ok):
            out.append(ln)
    return out


def classify(page):
    U = page.upper()
    n = len(good_lines(page))
    cv = len(set(re.findall(r'WORK\s*EXPERIENCE|PROFESSIONAL\s*EXPERIENCE|PUBLICATIONS?|MEMBERSHIPS?|CONFERENCES?|PRESENTATIONS?|EDUCATIONAL\s*QUALIFICATIONS?|ACHIEVEMENTS|PERSONAL\s*(DETAILS|PROFILE)|DATE\s*OF\s*BIRTH|E-?MAIL\s*:|CAREER|AREAS?\s*OF\s*INTEREST', U)))
    if cv >= 3 and not re.search(r'CERTIFY|CONFERRED|AWARDED|INCOME\s*TAX|POLICY\s*(NO|NUMBER)', U):
        return 'Resume', 'CV sections (%d) without certificate wording' % cv, 'high' if n >= 3 else 'medium'
    for t, rx, why in RULES:
        if not rx.search(U):
            continue
        conf = 'high' if n >= 3 else 'medium'
        if t == 'MBBS':
            if PASSING.search(U) and not CONFER.search(U):
                return 'MBBS passing', why + ' + passing / internship', conf
            return 'MBBS degree', why, conf
        if t == 'PG degree' and PASSING.search(U) and not CONFER.search(U) and not re.search(r'DIPLOMATE|CONVOCATION', U):
            return 'PG passing', why + ' + passing / marks', 'medium'
        return t, why, conf
    return ('Unlabelled image / scan', 'almost no readable text', 'low') if n < 2 else ('Other', 'no certificate wording found', 'low')


def cert_no(page):
    m = re.search(r'\bNO\.?\s*:?\s*([A-Z0-9][A-Z0-9/\-_ ]{3,30}\d)', page.upper())
    return re.sub(r'[^A-Z0-9]', '', m.group(1)) if m else ''


def words(page):
    return set(re.findall(r'[a-z0-9]{3,}', page.lower()))


def ocr(full, sha, timeout=1800):
    cache = os.path.join(OCR_CACHE, sha + '.json')
    if os.path.exists(cache):
        old = json.load(open(cache, encoding='utf-8'))
        if old.get('reader', 1) >= OCR_READER:
            return old
    tmp = None
    if len(full) > 240:                    # over the Windows path limit: read a temporary copy (the original is not touched)
        tmp = tempfile.mkdtemp(prefix='ocr_')
        src, full = full, os.path.join(tmp, 'doc' + os.path.splitext(full)[1])
        shutil.copyfile(lp(src), full)
    try:
        r = subprocess.run(['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', OCR_PS, '-Path', full],
                           capture_output=True, timeout=timeout, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    finally:
        if tmp:
            shutil.rmtree(tmp, ignore_errors=True)
    out = json.loads(r.stdout.decode('utf-8', 'replace').strip().splitlines()[-1])
    out['reader'] = OCR_READER
    if out.get('ok') and len(out.get('text') or '') >= 30:
        os.makedirs(OCR_CACHE, exist_ok=True)
        json.dump(out, open(cache, 'w', encoding='utf-8'))
    return out


def doctor_ids():
    con = sqlite3.connect(bd.DB)
    ids = dict(con.execute('SELECT folder, id FROM doctors WHERE folder IS NOT NULL'))
    con.close()
    return ids


def already_split():
    """SHA-256 of sources split earlier (from the app's Split dialog or an earlier bulk run)."""
    shas = set()
    if os.path.exists(MANIFEST):
        for r in csv.DictReader(open(MANIFEST, encoding='utf-8-sig', newline='')):
            m = re.match(r'Split from (.+), page ', r.get('remark') or '')
            if m:
                f = os.path.join(FILES, *m.group(1).split('/'))
                if os.path.isfile(lp(f)):
                    shas.add(file_sha(f))
    return shas


def candidates(max_pages):
    split_srcs = already_split()
    seen = set()
    out = []
    for folder in sorted(os.listdir(FILES)):
        base = os.path.join(FILES, folder)
        if not os.path.isdir(base) or folder in bd.SKIP_DIRS:
            continue
        name = bd.split_folder(folder)[0]
        for dp, dn, fn in os.walk(lp(base)):
            for f in sorted(fn):
                if not f.lower().endswith('.pdf'):
                    continue
                full = os.path.join(dp, f)
                if full.startswith('\\\\?\\'):                       # the Windows reader wants a plain path
                    full = full[4:]
                sub = os.path.relpath(dp, lp(base))
                sub = '' if sub == '.' else sub
                if re.search(r' \(p[\d-]+\)\.pdf$', f, re.I):          # made by a split
                    continue
                t = bd.classify(f, sub, '', name.split()[-1] if name.split() else '')[0]
                if t not in BUNDLE_TYPES:
                    continue
                n = pdf_split.quick_page_count(full)
                if not n or n < 2:
                    continue
                sha = file_sha(full)
                if sha in split_srcs or (folder, sha) in seen:          # split before / same file twice in one folder
                    continue
                seen.add((folder, sha))
                rel = os.path.relpath(full, FILES).replace('\\', '/')
                out.append(dict(folder=folder, rel=rel, full=full, sha=sha, pages=n, type=t, capped=n > max_pages))
    return out


def plan_one(c):
    j = ocr(c['full'], c['sha'])
    if not j.get('ok'):
        return [], 'could not read: %s' % j.get('error')
    pages = (j.get('text') or '').split('\n----\n')
    rows, prev = [], []
    for i, pg in enumerate(pages, 1):
        t, why, conf = classify(pg)
        no, ws = cert_no(pg), words(pg)
        dup = next((p['n'] for p in prev if (no and no == p['no']) or (ws and p['ws'] and len(ws & p['ws']) / len(ws | p['ws']) >= 0.6)), None)
        prev.append(dict(n=i, no=no, ws=ws))
        rows.append(dict(n=i, type=t, why=why, conf=conf, dup=dup or '', line=' | '.join(good_lines(pg)[:3])[:160]))
    return rows, 'read %d of %d pages' % (len(pages), j.get('totalPages') or c['pages'])


def parts_of(rows):
    """Consecutive pages of one cut type = one document; copies and untyped pages are left out."""
    parts = []
    for r in rows:
        if r['dup'] or r['type'] not in CUT_TYPES or r['conf'] == 'low':
            continue
        last = parts[-1] if parts else None
        if last and last['type'] == r['type'] and last['pages'][-1] == r['n'] - 1:
            last['pages'].append(r['n'])
        else:
            parts.append(dict(type=r['type'], pages=[r['n']], why=r['why'], conf=r['conf']))
    return parts


PLAN_COLS = ['folder', 'source', 'sha256', 'pdf_pages', 'status', 'page', 'page_type', 'confidence', 'duplicate_of', 'reason', 'readable_text', 'cut_as', 'part_pages']


def cmd_plan(workers, max_pages):
    os.makedirs(os.path.dirname(PLAN), exist_ok=True)
    done = set()
    if os.path.exists(PLAN):
        done = {r['sha256'] + '|' + r['folder'] for r in csv.DictReader(open(PLAN, encoding='utf-8-sig', newline=''))}
    cs = [c for c in candidates(max_pages) if c['sha'] + '|' + c['folder'] not in done]
    cs.sort(key=lambda c: c['pages'])
    total_pages = sum(min(c['pages'], max_pages) for c in cs)
    print('%d bundle PDFs to read (%d pages), %d done earlier, %d workers' % (len(cs), total_pages, len(done), workers), flush=True)
    new = not os.path.exists(PLAN)
    fh = open(PLAN, 'a', newline='', encoding='utf-8-sig' if new else 'utf-8')
    w = csv.writer(fh)
    if new:
        w.writerow(PLAN_COLS)
    lock, t0, pages_done = threading.Lock(), time.time(), [0]

    def job(c):
        try:
            rows, note = plan_one(c)
        except Exception as e:   # noqa: BLE001
            rows, note = [], 'error: %s' % e
        parts = parts_of(rows)
        cut = {n: p for p in parts for n in p['pages']}
        with lock:
            if not rows:
                w.writerow([c['folder'], c['rel'], c['sha'], c['pages'], note] + [''] * 8)
            for r in rows:
                p = cut.get(r['n'])
                w.writerow([c['folder'], c['rel'], c['sha'], c['pages'], note + (' (only the first %d pages are read)' % max_pages if c['capped'] else ''),
                            r['n'], r['type'], r['conf'], r['dup'], r['why'], r['line'], p['type'] if p else '', ','.join(map(str, p['pages'])) if p else ''])
            fh.flush()
            pages_done[0] += min(c['pages'], max_pages)
            el = time.time() - t0
            print('[%s] %s - %d page(s), %d cut into %d doc(s) | %d/%d pages, about %d min left' % (
                time.strftime('%H:%M'), c['rel'][:90], len(rows), len(cut), len(parts), pages_done[0], total_pages,
                (total_pages - pages_done[0]) * el / max(pages_done[0], 1) / 60), flush=True)

    with cf.ThreadPoolExecutor(workers) as ex:
        list(ex.map(job, cs))
    fh.close()
    print('plan written:', PLAN)


def load_plan():
    by = {}
    for r in csv.DictReader(open(PLAN, encoding='utf-8-sig', newline='')):
        if not r['cut_as']:
            continue
        k = (r['folder'], r['source'], r['sha256'])
        parts = by.setdefault(k, {})
        parts.setdefault(r['part_pages'], r['cut_as'])
    return by


# ---------------------------------------------------------------- PAN check before filing
REVIEW = os.path.join(ROOT, 'reports', 'bulk_split_review.csv')
L2D = str.maketrans('OQDIL|SBZG', '0001115826')
D2L = str.maketrans('0158', 'OISB')


def pans_in(text):
    """PAN numbers on a page, with the usual OCR slips fixed (O/0, I/1, S/5, B/8 in the wrong place)."""
    out = set()
    flat = re.sub(r'[^A-Z0-9|]', '', (text or '').upper())
    for i in range(len(flat) - 9):
        tok = flat[i:i + 10]
        if sum(ch.isdigit() for ch in tok[5:9]) < 3 or tok[:5].count('0') + tok[:5].count('1') > 1:
            continue
        cand = tok[:5].translate(D2L) + tok[5:9].translate(L2D) + tok[9].translate(D2L)
        if re.fullmatch(r'[A-Z]{3}[PCHFATBLJG][A-Z]\d{4}[A-Z]', cand):
            out.add(cand)
    return out


def master_pans():
    """folder -> PAN as it stands now in the app (after approvals); the built database when the app has no data."""
    out = {}
    try:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import state_store
        rev, st = state_store.load_all()
        for r in st.get('doctors', []):
            d = r['v']
            if d.get('folder'):
                out[d['folder']] = str(d.get('pan') or '').strip().upper()
    except Exception as e:   # noqa: BLE001
        print('app data not read (%s) - using the built database' % e, flush=True)
    if not out:
        con = sqlite3.connect(bd.DB)
        out = {f: str(p or '').strip().upper() for f, p in con.execute('SELECT folder, pan FROM doctors WHERE folder IS NOT NULL')}
        con.close()
    return out


def pan_evidence(folders):
    """folder -> {PAN: where seen} from the doctor's PAN card files in the folder and PAN-card pages of the bundles."""
    ev = collections.defaultdict(dict)
    con = sqlite3.connect(bd.DB)
    rows = con.execute("SELECT d.folder, a.rel_path, a.sha256 FROM attachments a JOIN doctors d ON d.id = a.doctor_id "
                       "WHERE a.doc_type = 'PAN card' AND lower(a.ext) IN ('pdf', 'jpg', 'jpeg', 'png', 'jfif')").fetchall()
    con.close()
    def read(row):
        folder, rel, sha = row
        full = os.path.join(FILES, *rel.split('/'))
        try:
            return row, pans_in(ocr(full, sha or file_sha(full)).get('text'))
        except Exception:   # noqa: BLE001
            return row, set()
    with cf.ThreadPoolExecutor(4) as ex:
        for (folder, rel, sha), found in ex.map(read, [r for r in rows if r[0] in folders]):
            for pan in found:
                ev[folder].setdefault(pan, 'PAN card file ' + rel.split('/')[-1])
    for r in csv.DictReader(open(PLAN, encoding='utf-8-sig', newline='')):
        if r['page_type'] == 'PAN card' and r['folder'] in folders:
            c = os.path.join(OCR_CACHE, r['sha256'] + '.json')
            if os.path.exists(c):
                pages = (json.load(open(c, encoding='utf-8')).get('text') or '').split('\n----\n')
                n = int(r['page'] or 0)
                if 0 < n <= len(pages):
                    for pan in pans_in(pages[n - 1]):
                        ev[r['folder']].setdefault(pan, 'PAN card page %s of %s' % (n, r['source'].split('/')[-1]))
    return ev


def bundle_pans(sha, strict=False):
    """PANs in a bundle. strict: only clean, separately printed PANs of individuals (4th letter P) - used to spot
    another person's PAN without mistaking ordinary words and dates ('MARCH2021...') for one."""
    c = os.path.join(OCR_CACHE, sha + '.json')
    if not os.path.exists(c):
        return set()
    t = json.load(open(c, encoding='utf-8')).get('text') or ''
    if strict:
        return set(re.findall(r'(?<![A-Z0-9])[A-Z]{3}P[A-Z]\d{4}[A-Z](?![A-Z0-9])', t.upper()))
    return pans_in(t)


def pan_gate(plan):
    """Split only for doctors whose master PAN is on a PAN card document; every other bundle is listed for review."""
    master = master_pans()
    folders = {k[0] for k in plan}
    print('checking PAN cards of %d doctors...' % len(folders), flush=True)
    ev = pan_evidence(folders)
    ok, review = {}, []
    for k, parts in plan.items():
        folder, rel, sha = k
        pan = master.get(folder, '')
        seen = ev.get(folder, {})
        other = sorted(p for p in bundle_pans(sha, strict=True) if p != pan)
        if not pan:
            why = 'no PAN in the master'
        elif pan not in seen:
            why = ('PAN card shows %s, master has %s' % (', '.join(sorted(seen)), pan)) if seen else 'no readable PAN card for this doctor'
        elif other and pan not in bundle_pans(sha):
            why = 'this file shows another PAN (%s) - may belong to another doctor' % ', '.join(other)
        else:
            ok[k] = parts
            continue
        near = sorted(p for p in seen if pan and len(p) == len(pan) and sum(a != b for a, b in zip(p, pan)) == 1)
        hint = ('PAN card shows %s - one character from the master: OCR misread or a typo in the master; check the card' % near[0]) if near else \
               ('master PAN %s is not an individual\'s PAN (4th letter should be P)' % pan) if pan and len(pan) == 10 and pan[3] != 'P' else ''
        review.append([folder, rel, pan, '; '.join('%s (%s)' % (p, w) for p, w in seen.items() if re.fullmatch(r'[A-Z]{3}P[A-Z]\d{4}[A-Z]', p) or p == pan), why, hint,
                       '; '.join('p%s %s' % (pp, t) for pp, t in sorted(parts.items(), key=lambda x: int(x[0].split(',')[0])))])
    with open(REVIEW, 'w', newline='', encoding='utf-8-sig') as fh:
        w = csv.writer(fh)
        w.writerow(['folder', 'source', 'master_pan', 'pan_seen_on_pan_card', 'why_held', 'hint', 'proposed_documents'])
        w.writerows(sorted(review))
    print('PAN matched: %d files of %d doctors - held for review: %d files (%s)' % (
        len(ok), len({k[0] for k in ok}), len(review), REVIEW), flush=True)
    for why, n in collections.Counter(re.sub(r'\(.*|shows .*', '', r[4]).strip() for r in review).most_common():
        print('   held: %4d  %s' % (n, why), flush=True)
    return ok


def cmd_apply(check_pan=True, dry=False):
    ids = doctor_ids()
    done = set()
    if os.path.exists(DONE):
        done = {(r['source'], r['part_pages']) for r in csv.DictReader(open(DONE, encoding='utf-8-sig', newline=''))}
    plan = load_plan()
    if check_pan:
        plan = pan_gate(plan)
    if dry:
        return
    newd = not os.path.exists(DONE)
    dfh = open(DONE, 'a', newline='', encoding='utf-8-sig' if newd else 'utf-8')
    dw = csv.writer(dfh)
    if newd:
        dw.writerow(['folder', 'source', 'part_pages', 'doc_type', 'new_file', 'sha256', 'at'])
    made = 0
    for i, ((folder, rel, sha), parts) in enumerate(sorted(plan.items()), 1):
        todo = [(pp, t) for pp, t in parts.items() if (rel, pp) not in done]
        if not todo:
            continue
        full = os.path.join(FILES, *rel.split('/'))
        if not os.path.isfile(lp(full)) or file_sha(full) != sha:
            print('SKIP (file changed or missing):', rel, flush=True)
            continue
        want = sorted({int(n) for pp, _ in todo for n in pp.split(',')})
        tmp = tempfile.mkdtemp(prefix='bulksplit_')
        try:
            _, jpgs = pdf_split.render(full, tmp, pdf_split.FULL_WIDTH, want)
            base = re.sub(r'^\d{4}-\d{2}-\d{2} \d{6} [^-]+ - ', '', os.path.splitext(os.path.basename(rel))[0])
            safe_base = re.sub(r'\s+', ' ', BAD.sub('_', base)).strip()[:90]
            os.makedirs(lp(os.path.join(FILES, folder, 'Uploaded')), exist_ok=True)
            for pp, t in sorted(todo, key=lambda x: int(x[0].split(',')[0])):
                pg = [int(n) for n in pp.split(',')]
                label = 'p' + '-'.join(map(str, pg)) if len(pg) <= 3 else 'p%d-%d' % (pg[0], pg[-1])
                data = pdf_split.jpegs_to_pdf([open(jpgs[n], 'rb').read() for n in pg], '%s - %s (%s)' % (t, base, label))
                now = datetime.datetime.now()
                name = '%s (%s).pdf' % (safe_base, label)
                fname = '%s %s - %s' % (now.strftime('%Y-%m-%d %H%M%S'), BAD.sub(' ', t.replace('/', '-')).strip(), name)
                out = os.path.join(FILES, folder, 'Uploaded', fname)
                k = 2
                while os.path.exists(lp(out)):
                    out = os.path.join(FILES, folder, 'Uploaded', fname[:-4] + ' (%d).pdf' % k)
                    k += 1
                with open(lp(out), 'xb') as fh:
                    fh.write(data)
                nsha = hashlib.sha256(data).hexdigest()
                nrel = os.path.relpath(out, FILES).replace('\\', '/')
                newm = not os.path.exists(MANIFEST)
                with open(MANIFEST, 'a', newline='', encoding='utf-8-sig' if newm else 'utf-8') as mf:
                    mw = csv.writer(mf)
                    if newm:
                        mw.writerow(['rel_path', 'doctor_id', 'doc_type', 'original_name', 'uploaded_by', 'uploaded_at', 'sha256', 'size', 'valid_until', 'remark'])
                    mw.writerow([nrel, ids.get(folder, ''), t, name, 'bulk-split', now.isoformat(timespec='seconds'), nsha, len(data), '',
                                 'Split from %s, page %s' % (rel, ', '.join(map(str, pg)))])
                dw.writerow([folder, rel, pp, t, nrel, nsha, now.isoformat(timespec='seconds')])
                dfh.flush()
                made += 1
        except Exception as e:   # noqa: BLE001
            print('ERROR', rel, e, flush=True)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
        print('[%d/%d] %s -> %d document(s)' % (i, len(plan), rel[:100], len(todo)), flush=True)
    dfh.close()
    print('created %d documents; list: %s' % (made, DONE))


if __name__ == '__main__':
    a = sys.argv[1:]
    opt = lambda k, d: int(a[a.index(k) + 1]) if k in a else d
    if a[:1] == ['plan']:
        cmd_plan(opt('--workers', 4), opt('--max-pages', 60))
    elif a[:1] == ['apply']:
        cmd_apply(check_pan='--no-pan-check' not in a, dry='--dry-run' in a)
    else:
        print(__doc__)
