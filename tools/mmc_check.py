"""Check each doctor's MMC registration on the Maharashtra Medical Council's public Doctor Search.

What is sent: ONLY the MMC registration number (a public registry number), one request every few seconds,
to the official council site. No name, PAN, bank or other data leaves the hospital network.
(Approved by the Finance Controller on 20-Dec-2026 for all doctors that have an MMC number.)

What comes back is compared with the master. Nothing in the master is changed here: the script writes
  frontend/prototype/mmcweb_data.js   suggestions the app raises as approval requests (marked derived)
  reports/mmc_website_check.csv       one row per doctor, for review
  database/mmc_web_cache.json         registry answers already fetched (so a re-run does not ask again)

  python tools/mmc_check.py            check every doctor not yet in the cache
  python tools/mmc_check.py --refresh  ask the website again for everyone
"""
import csv, datetime, json, os, re, sys, time, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'tools'))
import state_store  # noqa: E402

API = 'https://api.maharashtramedicalcouncil.org.in/api/v1/doctor/search'
HEAD = {'User-Agent': 'Mozilla/5.0 (Gleneagles Parel doctor-master registry check)', 'Accept': 'application/json',
        'Origin': 'https://maharashtramedicalcouncil.org.in', 'Referer': 'https://maharashtramedicalcouncil.org.in/'}
PAUSE = 2.5                                  # seconds between requests: polite to the council's server
CACHE = os.path.join(ROOT, 'database', 'mmc_web_cache.json')
OUT_JS = os.path.join(ROOT, 'frontend', 'prototype', 'mmcweb_data.js')
OUT_CSV = os.path.join(ROOT, 'reports', 'mmc_website_check.csv')
SITE = 'maharashtramedicalcouncil.org.in'


def lookup(regno):
    """Registry rows for one registration number (only the fields we use; the photo link is dropped)."""
    q = urllib.parse.urlencode({'registrationNumber': regno, 'page': 1, 'size': 10})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(API + '?' + q, headers=HEAD), timeout=30) as r:
                data = json.load(r).get('data') or {}
            return [{'reg': x.get('mmcRegistrationNumber'), 'name': (x.get('personalDetails') or {}).get('fullName'),
                     'regDate': (x.get('registrationDate') or '')[:10], 'validTo': (x.get('registrationValidUpto') or '')[:10]}
                    for x in data.get('doctors') or []]
        except Exception as e:                # network hiccup: wait and try again
            err = str(e)
            time.sleep(10 * (attempt + 1))
    raise RuntimeError(err)


def variants(no):
    """The master holds numbers as typed: 2004/02/0522, 2004020522, 83122, A-17248 ... try the likely forms."""
    s = re.sub(r'\s', '', str(no)).upper().strip('.')
    out = [s]
    for v in (s.replace('/', ''), s.replace('-', ''), re.sub(r'[^0-9A-Z]', '', s), s.lstrip('0')):
        if v and v not in out:
            out.append(v)
    return out[:3]


def words(name):
    return {w for w in re.findall(r'[A-Z]{3,}', (name or '').upper()) if w not in ('DOCTOR', 'MRS', 'MISS')}


def main():
    refresh = '--refresh' in sys.argv
    cache = {} if refresh or not os.path.exists(CACHE) else json.load(open(CACHE, encoding='utf-8'))
    _, st = state_store.load_all()
    docs = [x['v'] for x in st['doctors'] if x['v'].get('mmcNo') and x['v'].get('rec') != 'Rejected']
    todo = [d for d in docs if str(d['mmcNo']) not in cache]
    print('%d doctors with an MMC number; %d to ask the website' % (len(docs), len(todo)), flush=True)
    t0 = time.time()
    for i, d in enumerate(todo, 1):
        no, rows, tried = str(d['mmcNo']), [], []
        for v in variants(no):
            tried.append(v)
            try:
                rows = lookup(v)
            except RuntimeError as e:
                rows = None
                print('  failed %s: %s' % (v, e), flush=True)
            time.sleep(PAUSE)
            if rows:
                break
        if rows is None:
            continue                          # left out of the cache: asked again on the next run
        cache[no] = {'tried': tried, 'rows': rows, 'at': datetime.datetime.now().isoformat(timespec='seconds')}
        if i % 10 == 0 or i == len(todo):
            json.dump(cache, open(CACHE, 'w', encoding='utf-8'), indent=0)
            left = (time.time() - t0) / i * (len(todo) - i) / 60
            print('[%s] %d/%d checked, about %d min left' % (datetime.datetime.now().strftime('%H:%M'), i, len(todo), left + .5), flush=True)
    json.dump(cache, open(CACHE, 'w', encoding='utf-8'), indent=0)

    today = datetime.date.today().isoformat()
    checked = datetime.date.today().strftime('%d-%b-%Y')
    items, report, tally = [], [], {}
    for d in docs:
        c = cache.get(str(d['mmcNo']))
        if not c:
            continue
        rows, mine = c['rows'], words(d.get('name'))
        hit = [r for r in rows if words(r['name']) & mine]
        if not rows:
            status = 'Not found on MMC website'
        elif not hit:
            status = 'Number belongs to another name on MMC website'
        elif len(hit) > 1:
            status = 'More than one MMC record - check'
        else:
            r = hit[0]
            status = ('Registered - valid to %s' % r['validTo']) if r['validTo'] >= today else ('Registration EXPIRED on %s' % r['validTo'])
        tally[status.split(' - ')[0].split(' on ')[0]] = tally.get(status.split(' - ')[0].split(' on ')[0], 0) + 1
        found = hit[0] if len(hit) == 1 else None
        ev = 'MMC website (%s), checked %s: reg. no %s%s' % (SITE, checked, found['reg'] if found else ', '.join(c['tried']),
                                                             (', name %s, registered %s, valid up to %s' % (found['name'], found['regDate'], found['validTo'])) if found else ' - ' + status.lower())
        base = {'id': d['id'], 'doc': 'MMC website', 'file': SITE, 'path': '', 'ev': ev, 'override': True}
        items.append(dict(base, key='mmcWebCheck', val='%s (checked %s)' % (status, checked)))
        if found:
            if found['validTo'] and str(d.get('mmcValid') or '') != found['validTo']:
                items.append(dict(base, key='mmcValid', val=found['validTo']))
            if found['regDate'] and str(d.get('regDate') or '') != found['regDate']:
                items.append(dict(base, key='regDate', val=found['regDate']))
            if not d.get('regCouncil'):
                items.append(dict(base, key='regCouncil', val='Maharashtra Medical Council', override=False))
        report.append([d['id'], d.get('name'), d['mmcNo'], status, found['name'] if found else '', found['regDate'] if found else '',
                       found['validTo'] if found else '', d.get('mmcValid') or '', '; '.join(r['name'] or '' for r in rows if r not in hit)])

    with open(OUT_JS, 'w', encoding='utf-8') as f:
        f.write('/* MMC website check - generated by tools/mmc_check.py; derived values, raised for approval in the app */\n')
        f.write('window.MMC_WEB = ' + json.dumps({'builtAt': datetime.datetime.now().isoformat(timespec='seconds'), 'items': items}, ensure_ascii=False) + ';\n')
    with open(OUT_CSV, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.writer(f)
        w.writerow(['doctor_id', 'name_in_master', 'mmc_no_in_master', 'website_status', 'name_on_website', 'registered_on',
                    'valid_up_to_website', 'valid_up_to_master', 'other_names_for_this_number'])
        w.writerows(report)
    print('checked %d doctors -> %s' % (len(report), OUT_CSV))
    for k, v in sorted(tally.items(), key=lambda x: -x[1]):
        print('   %-48s %d' % (k, v))
    print('suggestions:', len(items))


if __name__ == '__main__':
    main()
