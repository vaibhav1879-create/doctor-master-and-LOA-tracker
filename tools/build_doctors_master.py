"""
Build a "Doctors Master" folder: one folder per doctor, named "<Name> - <Speciality>".

  python tools\build_doctors_master.py plan     # dry run: writes the plan CSV, copies nothing
  python tools\build_doctors_master.py copy     # copies (never moves / deletes) + verifies by SHA-256
  python tools\build_doctors_master.py verify   # re-checks an existing copy against the sources

Rules
- Doctor folders = person-named folders found inside speciality folders (also inside group folders such as
  "Resigned Fulltimers"), "Dr ..." folders anywhere at the top, and person folders in "Ledger Creation".
- The same doctor found in several places is merged into ONE folder (match on first + last name).
- Files outside doctor folders are matched to a doctor by the first + last name in the file name.
  Exactly one match -> copied into that doctor's folder. Otherwise -> "_NOT MATCHED - REVIEW/<original path>".
- Identical files (same SHA-256) inside one doctor's folder are kept once. An unmatched file whose content
  already exists anywhere in Doctors Master is not copied again (it is recorded in the manifest).
- Sources are only read. Nothing is deleted by this script.
"""
import csv, hashlib, os, re, shutil, sys, time
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCES = ['FIXED COSULTANTS CONTRACT', 'VISITING CONSULTANTS', 'FIXED CONSULTANT']
DEST = os.path.join(ROOT, 'Doctors Master')
REVIEW = '_NOT MATCHED - REVIEW'
REPORTS = os.path.join(ROOT, 'reports')
SKIP_FILES = {'desktop.ini', 'thumbs.db', '.ds_store'}

# top-level folders that are NOT specialities (admin / audit / batches); person folders inside them still count
CONTAINERS = {
    'FIXED COSULTANTS CONTRACT': {'00 FIXED CONSULTANT-ACCOUNTS DATA'},
    'VISITING CONSULTANTS': {'00 consultant data', '01 Digital LOA for signature', '16 December 2022', '18April 2023',
        'ADIP Form Documents', 'cancelled cheque', 'Consultant Documents - MMC & Indemnity', 'Consultant Leaves',
        'Consultant Offer Letter Scan', 'CVs', 'Digital Contracts', 'Digital contracts-October', 'Doctor Promoter',
        'Extension letter of VC till 31st December 2026', 'g', 'GT External Audit July 22',
        'Internal Audit Doc July 2021 Loa', 'Ledger Creation', 'LOCUM KYC DOCUMENTS', 'New Contacts', 'PCPNDT LIST',
        'PP Internal Audit Data', 'Sarvaswa health', 'Stat Audit Compliance June 2022', 'Template', 'To be printed',
        'Variable pay LOA', 'Visiting LOA 30 August'},
    'FIXED CONSULTANT': None,  # None = every top folder is a container
}
# containers whose plain-name sub-folders are doctors (other containers: only "Dr ..." sub-folders)
PERSON_CONTAINERS = {'Ledger Creation', 'PCPNDT LIST', 'GT External Audit July 22', 'Doctor Promoter', 'Visiting LOA 30 August'}

NOT_PERSON = re.compile(r'\b(new|folder|team|data|letters?|offer|resigned|visiting|full|timers?|kyc|details|cheques?|'
                        r'ledger|creation|scan|files|copy|audit|remaining|documents?|declaration|supporting|llp|services|'
                        r'pan|bank|may|june|july|jan|cv|pdf|old|loa|contracts?|anaesthetist|radiology|neurointerventional|'
                        r'hepat|surgery|data|\d{4})\b', re.I)
SPEC_WORDS = {'cardiac', 'anaesthesia', 'anesthesia', 'cvts', 'general', 'surgery', 'lactation', 'consultant', 'surgeon',
              'gastroenterology', 'hepatology', 'cardiology', 'neurology', 'radiology'}
TITLE = re.compile(r'^\s*(dr|de|dr\s*\.|de\s*\.)\s*\.?\s*', re.I)
DR_START = re.compile(r'^\s*(dr|de)(\s|\.)', re.I)


def lp(p):  # long-path safe
    p = os.path.abspath(p)
    return p if p.startswith('\\\\?\\') or os.name != 'nt' else '\\\\?\\' + p


def clean_name(folder):
    s = re.sub(r'^\s*\d+\s*[.)-]?\s*', '', folder)   # "8. Dr X" -> "Dr X"
    while TITLE.match(s) and TITLE.sub('', s) != s:
        s = TITLE.sub('', s)                         # "Dr Dr X" -> "X"
    s = re.split(r"\s*-\s*|['’]s\b|\s+asst\b|\s+assistant\b", s, flags=re.I)[0]   # "X-General Surgery", "X's cheque", "X asst surgeon"
    s = re.sub(r'[^A-Za-z ]+', ' ', s)
    toks = [t for t in s.split() if t]
    while len(toks) > 2 and toks[-1].lower() in SPEC_WORDS:
        toks.pop()
    return ' '.join(t[:1].upper() + t[1:].lower() if t.isupper() or t.islower() else t for t in toks)


def key_of(name):
    toks = [t.lower() for t in name.split() if len(t) > 1]
    if not toks:
        return None
    return (toks[0], toks[-1]) if len(toks) > 1 else (toks[0],)


def looks_person(folder, under_dr_rule=False):
    folder = re.sub(r'^\s*\d+\s*[.)-]?\s*', '', folder)
    if DR_START.match(folder):
        return bool(clean_name(folder))
    if under_dr_rule:
        return False
    if NOT_PERSON.search(folder) or ',' in folder or '&' in folder:
        return False
    toks = re.sub(r'[^A-Za-z ]+', ' ', folder).split()
    return 2 <= len(toks) <= 4


def spec_title(s):
    return ' '.join(w if (w.isupper() and len(w) <= 5) or not w.islower() else w.capitalize() for w in s.split())


def safe(s):
    return re.sub(r'[<>:"/\\|?*]', '', s).strip(' .')


def sha(path):
    h = hashlib.sha256()
    with open(lp(path), 'rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''):
            h.update(b)
    return h.hexdigest()


def scan():
    doctors = {}          # key -> {'names': set, 'specs': list, 'folders': [abs]}
    owner = {}            # abs folder -> key
    for src in SOURCES:
        base = os.path.join(ROOT, src)
        if not os.path.isdir(base):
            continue
        cont = CONTAINERS[src]

        def add(folder_abs, folder_name, spec):
            name = clean_name(folder_name)
            k = key_of(name)
            if not k:
                return
            d = doctors.setdefault(k, {'names': [], 'specs': [], 'folders': []})
            d['names'].append(name)
            if spec and spec not in d['specs']:
                d['specs'].append(spec)
            d['folders'].append(folder_abs)
            owner[folder_abs] = k

        def walk_spec(path, spec, depth):
            for e in sorted(os.scandir(path), key=lambda e: e.name.lower()):
                if not e.is_dir():
                    continue
                if looks_person(e.name):
                    add(e.path, e.name, spec)
                elif depth < 2:     # group folder inside a speciality, e.g. "Resigned Fulltimers"
                    walk_spec(e.path, spec, depth + 1)

        for e in sorted(os.scandir(base), key=lambda e: e.name.lower()):
            if not e.is_dir():
                continue
            is_container = cont is None or e.name in cont
            if not is_container and looks_person(e.name, under_dr_rule=True):
                add(e.path, e.name, None)                    # "Dr Aditya Kunte" at top level
            elif not is_container:
                walk_spec(e.path, spec_title(e.name), 0)     # speciality folder
            else:
                person_rule = e.name in PERSON_CONTAINERS
                for c in os.scandir(e.path):
                    if c.is_dir() and looks_person(c.name, under_dr_rule=not person_rule):
                        add(c.path, c.name, None)
    # display names
    for k, d in doctors.items():
        best = max(d['names'], key=lambda n: (len(n.split()), len(n)))
        specs = [x for x in d['specs'] if not any(x != y and x.lower() in y.lower() for y in d['specs'])]
        d['display'] = safe(f"{best} - {'; '.join(specs) or 'Speciality not known'}")
    return doctors, owner


def name_hits(fname, doctors):
    s = ' ' + re.sub(r'[^a-z]+', ' ', os.path.splitext(fname)[0].lower()) + ' '
    s2 = s.replace(' ', '')
    hits = []
    for k in doctors:
        if len(k) < 2 or min(len(t) for t in k) < 3:
            continue
        a, b = k
        if (f' {a} ' in s and f' {b} ' in s) or (a + b) in s2:
            hits.append(k)
    return hits


def build_plan():
    doctors, owner = scan()
    plan = []   # dict(src, size, dest_rel, kind, note)
    used_names = {}
    for k, d in doctors.items():                     # make folder names unique
        n = d['display']
        if n in used_names:
            n = f"{n} ({len([x for x in used_names if x.startswith(d['display'])]) + 1})"
        used_names[n] = k
        d['display'] = n
    for src in SOURCES:
        base = os.path.join(ROOT, src)
        for dirpath, dirs, files in os.walk(base):
            for f in files:
                if f.lower() in SKIP_FILES or f.startswith('~$'):
                    continue
                full = os.path.join(dirpath, f)
                # inside a doctor folder?
                p, k = dirpath, None
                while len(p) >= len(base):
                    if p in owner:
                        k = owner[p]
                        break
                    p = os.path.dirname(p)
                if k:
                    rel_inside = os.path.relpath(full, p)
                    plan.append(dict(src=full, dest_rel=os.path.join(doctors[k]['display'], rel_inside), kind='doctor folder', note=''))
                    continue
                hits = name_hits(f, doctors)
                if len(hits) > 1:   # prefer the doctor whose FULL name is in the file name
                    low = ' ' + re.sub(r'[^a-z]+', ' ', f.lower()) + ' '
                    fullhits = [h for h in hits if all(f' {t.lower()} ' in low for t in max(doctors[h]['names'], key=len).split())]
                    fullhits.sort(key=lambda h: -len(max(doctors[h]['names'], key=len)))
                    if fullhits and (len(fullhits) == 1 or len(max(doctors[fullhits[0]]['names'], key=len)) > len(max(doctors[fullhits[1]]['names'], key=len))):
                        hits = [fullhits[0]]
                if len(hits) == 1:
                    plan.append(dict(src=full, dest_rel=os.path.join(doctors[hits[0]]['display'], f), kind='matched by file name', note=''))
                else:
                    plan.append(dict(src=full, dest_rel=os.path.join(REVIEW, os.path.relpath(full, ROOT)), kind='not matched',
                                     note=('several doctors: ' + '; '.join(doctors[h]['display'] for h in hits)) if hits else ''))
    for r in plan:
        r['size'] = os.path.getsize(lp(r['src']))
    return doctors, plan


def write_csv(path, rows, cols):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', newline='', encoding='utf-8-sig') as fh:
        w = csv.DictWriter(fh, fieldnames=cols, extrasaction='ignore')
        w.writeheader()
        w.writerows(rows)


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else 'plan'
    ts = time.strftime('%Y%m%d_%H%M%S')
    doctors, plan = build_plan()
    by_kind = defaultdict(lambda: [0, 0])
    for r in plan:
        by_kind[r['kind']][0] += 1
        by_kind[r['kind']][1] += r['size']
    write_csv(os.path.join(REPORTS, f'doctors_master_folders_{ts}.csv'),
              [dict(folder=d['display'], merged_from=' | '.join(os.path.relpath(f, ROOT) for f in d['folders'])) for d in sorted(doctors.values(), key=lambda d: d['display'].lower())],
              ['folder', 'merged_from'])
    print(f'Doctor folders: {len(doctors)}   (merged from {sum(len(d["folders"]) for d in doctors.values())} source folders)')
    for k, (n, s) in by_kind.items():
        print(f'  {k:22} {n:6} files  {s / 1e9:6.2f} GB')
    if mode == 'plan':
        write_csv(os.path.join(REPORTS, f'doctors_master_plan_{ts}.csv'), plan, ['kind', 'src', 'dest_rel', 'size', 'note'])
        print('Plan written to reports\\ — nothing copied.')
        return
    # ---- copy ----
    if os.path.exists(DEST) and mode == 'copy' and os.listdir(DEST):
        print('Doctors Master already exists and is not empty — stopping (run verify, or remove it first).')
        sys.exit(2)
    order = {'doctor folder': 0, 'matched by file name': 1, 'not matched': 2}
    plan.sort(key=lambda r: (order[r['kind']], r['src'].lower()))
    seen_in_folder = defaultdict(dict)   # top folder -> sha -> dest_rel
    seen_any = {}
    done = 0
    t0 = time.time()
    for r in plan:
        h = sha(r['src'])
        r['sha256'] = h
        top = r['dest_rel'].split(os.sep)[0]
        if h in seen_in_folder[top] or (r['kind'] == 'not matched' and h in seen_any):
            r['action'] = 'identical copy already there'
            r['dest_rel'] = seen_in_folder[top].get(h) or seen_any[h]
        else:
            dest = os.path.join(DEST, r['dest_rel'])
            if os.path.exists(lp(dest)):               # same name, different content
                stem, ext = os.path.splitext(dest)
                i = 2
                while os.path.exists(lp(f'{stem} ({i}){ext}')):
                    i += 1
                dest = f'{stem} ({i}){ext}'
                r['dest_rel'] = os.path.relpath(dest, DEST)
            os.makedirs(lp(os.path.dirname(dest)), exist_ok=True)
            shutil.copy2(lp(r['src']), lp(dest))
            r['action'] = 'copied'
            seen_in_folder[top][h] = r['dest_rel']
            seen_any.setdefault(h, r['dest_rel'])
        done += 1
        if done % 500 == 0:
            print(f'  {done}/{len(plan)} files  ({time.time() - t0:.0f}s)', flush=True)
    # ---- verify ----
    bad = 0
    for r in plan:
        dest = os.path.join(DEST, r['dest_rel'])
        ok = os.path.exists(lp(dest)) and sha(dest) == r['sha256']
        r['verified'] = 'OK' if ok else 'FAILED'
        bad += not ok
    out = os.path.join(REPORTS, f'doctors_master_manifest_{ts}.csv')
    write_csv(out, plan, ['kind', 'action', 'verified', 'src', 'dest_rel', 'size', 'sha256', 'note'])
    dest_files = sum(len(fs) for _, _, fs in os.walk(lp(DEST)))
    print(f'Copied {sum(r["action"] == "copied" for r in plan)} files, {sum(r["action"] != "copied" for r in plan)} identical copies kept once.')
    print(f'Files now in Doctors Master: {dest_files}')
    print(f'VERIFY: {len(plan) - bad} OK, {bad} FAILED')
    print('Manifest:', out)
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
