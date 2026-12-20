r"""
Export the doctor master, as it stands in the app (database\app_state.db), to one Excel workbook for validation.

  python tools\export_master.py            -> reports\Doctor_Master_VALIDATION_<date time>.xlsx
  python tools\export_master.py --master-only -> reports\Doctor_Master_DATA_<date time>.xlsx (master sheet only)

Sheets: About · Master (MASTER-sheet headers, one row per doctor) · Value sources · Documents · Approvals · Data checks.
The workbook contains PAN and bank details in full: keep it inside the hospital network and delete it after validation.
Read-only: nothing in the app or the folder is changed. Standard library only.
"""
import collections, csv, datetime, json, os, re, sys, zipfile
from xml.sax.saxutils import escape

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import state_store  # noqa: E402

ROOT = state_store.ROOT
DATA_JS = os.path.join(ROOT, 'frontend', 'prototype', 'data.js')
IFSC_CACHE = os.path.join(ROOT, 'database', 'ifsc_cache.json')


def columns():
    s = open(DATA_JS, encoding='utf-8').read()
    a = s.index('const COLS = [')
    b = s.index('].map(([key, src, label, grp, type])', a)
    return re.findall(r"\[\s*'([^']+)',\s*'([^']*)',\s*'([^']*)',\s*'([^']*)',\s*'([^']*)'\s*\]", s[a:b])


def sensitive():
    s = open(DATA_JS, encoding='utf-8').read()
    return re.findall(r"'([^']+)'", re.search(r'const SENSITIVE = \[([^\]]*)\]', s).group(1))


# ---------------------------------------------------------------- minimal .xlsx writer
def col_name(i):
    n = ''
    i += 1
    while i:
        i, r = divmod(i - 1, 26)
        n = chr(65 + r) + n
    return n


CLEAN = re.compile('[\x00-\x08\x0b\x0c\x0e-\x1f]')


def cell(ref, v, style=0):
    st = ' s="%d"' % style if style else ''
    if v is None or v == '':
        return '<c r="%s"%s/>' % (ref, st)
    if isinstance(v, bool):
        v = 'Yes' if v else 'No'
    if isinstance(v, (int, float)) and not isinstance(v, bool) and abs(v) < 1e15:
        return '<c r="%s"%s><v>%s</v></c>' % (ref, st, v)
    t = CLEAN.sub('', str(v))[:32000]
    return '<c r="%s"%s t="inlineStr"><is><t xml:space="preserve">%s</t></is></c>' % (ref, st, escape(t))


def sheet_xml(rows, widths=None, header=True):
    out = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">']
    if header and rows:
        out.append('<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>')
    if widths:
        out.append('<cols>' + ''.join('<col min="%d" max="%d" width="%s" customWidth="1"/>' % (i + 1, i + 1, w) for i, w in enumerate(widths)) + '</cols>')
    out.append('<sheetData>')
    for r, row in enumerate(rows, 1):
        style = 1 if header and r == 1 else 2
        out.append('<row r="%d">%s</row>' % (r, ''.join(cell('%s%d' % (col_name(c), r), v, style) for c, v in enumerate(row))))
    out.append('</sheetData>')
    if header and rows and len(rows) > 1:
        out.append('<autoFilter ref="A1:%s%d"/>' % (col_name(len(rows[0]) - 1), len(rows)))
    out.append('</worksheet>')
    return ''.join(out)


def write_xlsx(path, sheets):
    """sheets: [(name, rows, widths, header)]"""
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                   '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
                   '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
                   '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
                   + ''.join('<Override PartName="/xl/worksheets/sheet%d.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' % (i + 1) for i in range(len(sheets)))
                   + '</Types>')
        z.writestr('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                   '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>')
        z.writestr('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'
                   + ''.join('<sheet name="%s" sheetId="%d" r:id="rId%d"/>' % (escape(n[:31]), i + 1, i + 1) for i, (n, *_r) in enumerate(sheets))
                   + '</sheets>' + '</workbook>')
        z.writestr('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                   + ''.join('<Relationship Id="rId%d" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet%d.xml"/>' % (i + 1, i + 1) for i in range(len(sheets)))
                   + '<Relationship Id="rId%d" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' % (len(sheets) + 1))
        z.writestr('xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                   '<fonts count="2"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>'
                   '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0E7490"/></patternFill></fill></fills>'
                   '<borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs>'
                   '<cellXfs count="3"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"><alignment wrapText="1" vertical="center"/></xf><xf><alignment vertical="top"/></xf></cellXfs></styleSheet>')
        for i, (n, rows, widths, header) in enumerate(sheets):
            z.writestr('xl/worksheets/sheet%d.xml' % (i + 1), sheet_xml(rows, widths, header))


# ---------------------------------------------------------------- data
def val(d, key):
    if key.startswith('doc:'):
        return 'Yes' if (d.get('docs') or {}).get(key[4:]) else 'No'
    v = d.get(key)
    if isinstance(v, (list, dict)):
        return json.dumps(v, ensure_ascii=False)
    return v


PAN_RX = re.compile(r'^[A-Z]{5}\d{4}[A-Z]$')
IFSC_RX = re.compile(r'^[A-Z]{4}0[A-Z0-9]{6}$')


def checks(docs, ifsc):
    out = []
    add = lambda d, sev, field, issue, value='': out.append([sev, d['id'], d.get('drCode') or '', d.get('name'), field, issue, value])
    by = collections.defaultdict(list)
    for d in docs:
        for k in ('pan', 'drCode', 'gl', 'bank'):
            v = str(d.get(k) or '').strip().upper()
            if v and '•' not in v and v not in ('NA', 'N/A', '-'):
                by[(k, v)].append(d)
    names = {'pan': 'PAN', 'drCode': 'Dr Code', 'gl': 'Sun Code', 'bank': 'bank account'}
    for (k, v), ds in by.items():
        if len(ds) > 1:
            teams = {str(x.get('payeeId') or x['id']) for x in ds}
            ids = {x['id'] for x in ds}
            same_team = k in ('gl', 'bank') and len(teams) == 1 and teams <= ids
            for d in ds:
                others = ', '.join(x['name'] for x in ds if x is not d)[:200]
                if same_team:
                    add(d, 'Low', names[k], 'shared within the team paid through %s (team payment) - confirm' % next(x['name'] for x in ds if x['id'] in teams), v)
                else:
                    add(d, 'High', names[k], 'same %s as %s - same person twice, or a wrong value' % (names[k], others), v)
    today = datetime.date.today().isoformat()
    for d in docs:
        if d.get('rec') == 'Rejected':
            continue
        pan = str(d.get('pan') or '').strip().upper()
        if not pan:
            add(d, 'Medium', 'PAN', 'PAN missing')
        elif not PAN_RX.match(pan):
            add(d, 'High', 'PAN', 'PAN not in the format ABCDE1234F', pan)
        ifs = str(d.get('ifsc') or '').strip().upper()
        if ifs:
            if not IFSC_RX.match(ifs):
                add(d, 'High', 'IFSC', 'IFSC not in the format ABCD0123456', ifs)
            elif ifs in ifsc and not ifsc[ifs].get('found'):
                add(d, 'High', 'IFSC', 'IFSC not in the RBI list (old code of a merged bank or mistyped) - get the new code from a cancelled cheque', ifs)
        if (d.get('bank') or ifs) and not (d.get('docs') or {}).get('Cancel cheque'):
            add(d, 'Medium', 'Bank', 'bank details recorded but no cancelled cheque on file')
        if d.get('bank') and not ifs:
            add(d, 'Medium', 'IFSC', 'account number recorded without IFSC')
        gl = str(d.get('gl') or '').strip()
        if gl and not re.fullmatch(r'\d{11}', gl):
            add(d, 'Medium', 'Sun Code', 'Sun Code should be 11 digits', gl)
        end = str(d.get('end') or '')
        if end and end < today:
            add(d, 'Medium', 'LOA End', 'LOA ended %s' % end, end)
        if d.get('start') and d.get('end') and str(d['start']) > str(d['end']):
            add(d, 'High', 'LOA', 'LOA start is after LOA end', '%s > %s' % (d['start'], d['end']))
        mv = str(d.get('mmcValid') or '')
        if mv and mv < today:
            add(d, 'Medium', 'MMC valid till', 'MMC registration expired %s' % mv, mv)
        if d.get('start') and d.get('end') and str(d['end']) < str(d['start']):
            add(d, 'High', 'LOA dates', 'LOA end date %s is before the start date %s - check the LOA' % (d['end'], d['start']), d.get('end'))
        mw_ = str(d.get('mmcWebCheck') or '')
        if 'another name' in mw_:
            add(d, 'High', 'MMC Registration Number', 'MMC website shows this number under a different doctor - wrong number in the master (rows may be shifted)', d.get('mmcNo'))
        elif 'Not found' in mw_ or 'More than one' in mw_:
            add(d, 'Medium', 'MMC Registration Number', mw_.split(' (')[0] + ' - check the number (may be another state council)', d.get('mmcNo'))
        it = str(d.get('indemTo') or '')
        if it and it < today:
            add(d, 'Medium', 'Indemnity valid to', 'latest indemnity policy on file expired %s - get the current policy' % it, it)
        mob = re.sub(r'\D', '', str(d.get('mobile') or ''))
        if d.get('mobile') and not (len(mob) == 10 or (len(mob) == 12 and mob.startswith('91'))):
            add(d, 'Low', 'Mobile', 'mobile number is not 10 digits', d.get('mobile'))
        em = str(d.get('email') or '')
        if em and not re.fullmatch(r'[^@\s]+@[^@\s]+\.[A-Za-z]{2,}', em.strip()):
            add(d, 'Low', 'Email', 'email address looks wrong', em)
        for k, r in (d.get('dv') or {}).items():
            if r.get('st') == 'mismatch' and str(r.get('val')) == str(d.get(k)):
                add(d, 'High', k, 'differs from the document (%s) - %s' % (r.get('doc'), r.get('note') or ''), d.get(k))
        for k, r in (d.get('ac') or {}).items():
            if r.get('st') == 'mismatch' and str(r.get('val')) == str(d.get(k)):
                add(d, 'Medium', k, 'auto-check: %s shows %s' % (r.get('doc'), r.get('seen')), d.get(k))
        for t, a in (d.get('acDoc') or {}).items():
            if a.get('nameOnDoc') is False and (a.get('chars') or 0) >= 30:
                add(d, 'Medium', t, "doctor's name not found on the document - wrong doctor's file?", a.get('file'))
    sev = {'High': 0, 'Medium': 1, 'Low': 2}
    out.sort(key=lambda r: (sev[r[0]], r[3] or '', r[4]))
    return out


def main():
    rev, st = state_store.load_all()
    if not rev:
        sys.exit('The app has no saved data yet (database\\app_state.db is empty) - open the app once first.')
    docs = [r['v'] for r in st.get('doctors', [])]
    users = {r['v'].get('username'): r['v'].get('name') for r in st.get('users', [])}
    audit = [r['v'] for r in st.get('audit', [])]
    approvals = [r['v'] for r in st.get('approvals', [])]
    files = {r['k']: r['v'] for r in st.get('files', [])}
    ifsc = json.load(open(IFSC_CACHE, encoding='utf-8')) if os.path.exists(IFSC_CACHE) else {}
    cols = columns()
    sens = set(sensitive())
    label = {k: lab for k, _h, lab, _g, _t in cols}
    docs.sort(key=lambda d: (d.get('name') or '').lower())
    live = [d for d in docs if d.get('rec') != 'Rejected']

    # Master
    hdr = ['Doctor ID', 'Record status', 'Doctors Master folder'] + [h or lab for k, h, lab, g, t in cols]
    master = [hdr] + [[d['id'], d.get('rec') or 'Active', d.get('folder') or ''] + [val(d, k) for k, h, lab, g, t in cols] for d in docs]
    mw = [11, 10, 34] + [12 if t in ('mono', 'gl', 'yn', 'date') else 28 if t in ('name', 'text') else 16 for k, h, lab, g, t in cols]

    # Value sources
    edited = collections.defaultdict(list)
    for a in audit:
        if a.get('act') in ('UPDATE', 'APPROVED') and a.get('field'):
            edited[(a.get('doc'), a.get('field'))].append(a)
    vs = [['Doctor ID', 'Doctor', 'Field', 'Controlled (approval needed)', 'Value', 'Where the value came from', 'Last changed in the app', 'Verified against document', 'Auto-check']]
    for d in docs:
        for k, h, lab, g, t in cols:
            if k.startswith('doc:'):
                continue
            v = d.get(k)
            if v in (None, '') or isinstance(v, (list, dict)):
                continue
            ed = edited.get((d.get('drCode') or d['id'], lab)) or edited.get((d['id'], lab)) or []
            src = (d.get('src') or {}).get(k) or ('entered in the app' if ed else 'Doctors Master folder / MASTER sheet')
            last = ed[0] if ed else None
            dv = (d.get('dv') or {}).get(k)
            ac = (d.get('ac') or {}).get(k)
            vs.append([d['id'], d.get('name'), lab, 'Yes' if k in sens else '', v, src,
                       '%s by %s · %s' % (last.get('at'), last.get('user'), (last.get('reason') or '')[:120]) if last else '',
                       ('%s by %s %s (%s)' % ('matches' if dv.get('st') == 'match' else 'DIFFERS', dv.get('by'), dv.get('at'), dv.get('doc'))) if dv and str(dv.get('val')) == str(v) else '',
                       ('%s on %s' % ({'match': 'found', 'mismatch': 'DIFFERS', 'notfound': 'not found'}.get(ac.get('st'), ac.get('st')), ac.get('doc'))) if ac and str(ac.get('val')) == str(v) else ''])

    # Documents: folder files from the rebuilt database + files kept by the app
    md = {}
    mjs = os.path.join(ROOT, 'frontend', 'prototype', 'master_data.js')
    if os.path.exists(mjs):
        s = open(mjs, encoding='utf-8').read()
        md = {x['id']: x for x in json.loads(s[s.index('{'):s.rindex('}') + 1]).get('doctors', [])}
    dd = [['Doctor ID', 'Doctor', 'Document type', 'File', 'Path in Doctors Master', 'How it was filed', 'Split from']]
    for d in docs:
        rows = []
        for f in (md.get(d['id'], {}).get('files') or []):
            t, name, rel = f[0], f[1], f[2]
            rule = f[7] if len(f) > 7 else ''
            rows.append([d['id'], d.get('name'), t, name, rel, rule, ''])
        for t, vers in (files.get(d['id']) or {}).items():
            for v in vers:
                if not v.get('deleted') and not any(r[4] == v.get('path') for r in rows):
                    rows.append([d['id'], d.get('name'), t, v.get('name'), v.get('path') or '(kept in a browser only)', 'uploaded in the app by %s %s' % (v.get('by'), v.get('at')), v.get('remark') or ''])
        dd += sorted(rows, key=lambda r: (r[2], r[3] or ''))
    # mark split documents from the uploads manifest
    man = os.path.join(ROOT, 'database', 'uploads_manifest.csv')
    if os.path.exists(man):
        import csv
        sp = {r['rel_path']: r['remark'] for r in csv.DictReader(open(man, encoding='utf-8-sig', newline='')) if (r.get('remark') or '').startswith('Split from')}
        for r in dd[1:]:
            if r[4] in sp:
                r[6] = sp[r[4]]

    # Approvals
    ap = [['Ref', 'Status', 'Request', 'Doctor ID', 'Doctor', 'Changes (old → new)', 'Raised by', 'Raised at', 'Reason', 'Decided by', 'Decided at', 'Comment']]
    name_of = {d['id']: d.get('name') for d in docs}
    for a in approvals:
        mk = lambda k, v: ('XXXX XXXX ' + str(v)[-4:]) if k == 'aadhaar' and v not in (None, '') else v
        ch = '; '.join('%s: %s → %s' % (label.get(c.get('key'), c.get('key')), mk(c.get('key'), c.get('old')) if c.get('old') not in (None, '') else '—', mk(c.get('key'), c.get('neu'))) for c in a.get('changes') or [])
        ap.append([a.get('id'), a.get('status'), a.get('title'), a.get('docId') or '', name_of.get(a.get('docId'), ''), ch[:2000], a.get('by'), a.get('at'), (a.get('reason') or '')[:500],
                   a.get('decidedBy') or '', a.get('decidedAt') or '', a.get('comment') or ''])

    chk = [['Severity', 'Doctor ID', 'Dr Code', 'Doctor', 'Field', 'What to check', 'Value']] + checks(live, ifsc)

    now = datetime.datetime.now()
    cnt = collections.Counter(r[0] for r in chk[1:])
    about = [['Doctor Master — export for validation'], [''],
             ['Exported', now.strftime('%d-%b-%Y %H:%M')], ['Source', 'database\\app_state.db (shared app data), revision %d' % rev],
             ['Doctors', '%d (%d active records)' % (len(docs), len(live))], ['Columns', '%d MASTER-sheet columns, same headers as the hospital workbook' % len(cols)],
             ['Documents listed', len(dd) - 1], ['Requests (approvals)', '%d (%d pending)' % (len(approvals), sum(1 for a in approvals if a.get('status') == 'Pending'))],
             ['Data checks', '%d High · %d Medium · %d Low' % (cnt['High'], cnt['Medium'], cnt['Low'])], [''],
             ['Sheets', ''], ['Master', 'one row per doctor; "Yes / No" columns = document on file'],
             ['Value sources', 'every filled value: where it came from, last change in the app, verification against the document'],
             ['Documents', 'every file per doctor and type, including documents cut out of combined PDFs ("Split from")'],
             ['Approvals', 'every maker-checker request and its outcome'],
             ['Data checks', 'rule-based points to check (format, duplicates, expiry, missing cheque, document mismatches)'], [''],
             ['CONFIDENTIAL', 'Contains PAN and bank details in full. Keep inside the hospital network; delete after validation.'],
             ['How to send corrections', 'Correct values in the app (bank / PAN / codes / LOA go through approval), or note them in this file and return it to the Finance Controller.']]

    os.makedirs(os.path.join(ROOT, 'reports'), exist_ok=True)
    if '--master-only' in sys.argv:          # plain master data: one sheet, MASTER-sheet headers
        path = os.path.join(ROOT, 'reports', 'Doctor_Master_DATA_%s.xlsx' % now.strftime('%Y-%m-%d_%H%M'))
        write_xlsx(path, [('Master', master, mw, True)])
        print('written:', path)
        print('doctors %d · columns %d' % (len(master) - 1, len(hdr)))
        return
    path = os.path.join(ROOT, 'reports', 'Doctor_Master_VALIDATION_%s.xlsx' % now.strftime('%Y-%m-%d_%H%M'))
    # ---- work list for the data owners: one line per open check, most urgent first; PAN / bank / Aadhaar masked
    wq_path = os.path.join(ROOT, 'reports', 'Master_WorkQueue_%s.csv' % now.strftime('%Y-%m-%d_%H%M'))
    def owner(field):
        f = field.lower()
        if re.search(r'pan|ifsc|bank|account|loa|payee|sun|gl', f): return 'Finance Controller'
        if re.search(r'mmc|indemn|qual|regist|degree|spec', f): return 'Medical Admin'
        return 'HR'
    def shown(field, value):
        if re.search(r'pan|bank|aadhaar|account', field, re.I) and value:
            return 'XXXX' + re.sub(r'[^0-9A-Za-z]', '', str(value))[-4:]
        return value
    rank = {'High': 0, 'Medium': 1, 'Low': 2}
    rows = sorted(chk[1:], key=lambda r: (rank.get(r[0], 3), r[4]))
    with open(wq_path, 'w', newline='', encoding='utf-8-sig') as fh:
        w = csv.writer(fh)
        w.writerow(['Priority', 'Owner', 'Doctor ID', 'Dr Code', 'Doctor', 'Field', 'What to check', 'Value (masked)', 'Status', 'Done by', 'Date done', 'Note'])
        for r in rows:
            w.writerow([r[0], owner(r[4]), r[1], r[2], r[3], r[4], r[5], shown(r[4], r[6]), 'Open', '', '', ''])
    ready = len({r[1] for r in chk[1:] if r[0] == 'High'})
    print('work queue:', wq_path, '· %d open rows' % len(rows))
    print('doctors with a High issue: %d of %d' % (ready, len(docs)))
    write_xlsx(path, [('About', about, [26, 110], False), ('Master', master, mw, True), ('Value sources', vs, [11, 26, 28, 12, 34, 34, 46, 40, 26], True),
                      ('Documents', dd, [11, 26, 28, 44, 70, 40, 60], True), ('Approvals', ap, [9, 10, 34, 11, 24, 80, 18, 16, 60, 16, 16, 50], True),
                      ('Data checks', chk, [9, 11, 10, 26, 18, 80, 30], True)])
    print('written:', path)
    print('doctors %d · values %d · documents %d · requests %d · checks %s' % (len(docs), len(vs) - 1, len(dd) - 1, len(approvals), dict(cnt)))


if __name__ == '__main__':
    main()
