r"""
Bank name / branch / address for each IFSC code used in the doctor master.

  python tools\ifsc_lookup.py              # codes from database\doctor_master.db
  python tools\ifsc_lookup.py SBIN0004728  # extra codes

Looks each code up ONCE in Razorpay's public IFSC service (https://ifsc.razorpay.com/<IFSC>, based on the RBI list).
Only the 11-character bank branch code is sent - no doctor name, account number or anything else.
(Online look-up chosen by the Finance Controller on 19-Dec-2026; confirm it fits the hospital IT policy.)
Results: database\ifsc_cache.json (kept, never looked up twice) and frontend\prototype\ifsc_data.js (window.IFSC_DATA for the app).
"""
import datetime, json, os, re, sqlite3, sys, time, urllib.error, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB = os.path.join(ROOT, 'database', 'doctor_master.db')
CACHE = os.path.join(ROOT, 'database', 'ifsc_cache.json')
APPDATA = os.path.join(ROOT, 'frontend', 'prototype', 'ifsc_data.js')
RX = re.compile(r'^[A-Z]{4}0[A-Z0-9]{6}$')
KEEP = ['BANK', 'BRANCH', 'ADDRESS', 'CITY', 'DISTRICT', 'STATE', 'CENTRE', 'CONTACT', 'MICR', 'BANKCODE']


def codes():
    con = sqlite3.connect(DB)
    out = {str(r[0]).strip().upper() for r in con.execute("SELECT ifsc FROM doctors WHERE ifsc IS NOT NULL AND ifsc <> ''")}
    con.close()
    out |= {a.strip().upper() for a in sys.argv[1:]}
    return sorted(c for c in out if RX.match(c))


def lookup(code):
    req = urllib.request.Request('https://ifsc.razorpay.com/' + code, headers={'User-Agent': 'ifsc-lookup/1.0', 'Accept': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            j = json.loads(r.read().decode('utf-8'))
        rec = {k: j.get(k) for k in KEEP if j.get(k)}
        rec['found'] = True
    except urllib.error.HTTPError as e:
        if e.code != 404:
            raise
        rec = {'found': False}            # code not in the RBI list (closed / merged branch, or mistyped)
    rec['checked'] = datetime.date.today().isoformat()
    return rec


def main():
    cache = json.load(open(CACHE, encoding='utf-8')) if os.path.exists(CACHE) else {}
    todo = [c for c in codes() if c not in cache]
    print('%d codes, %d to look up' % (len(cache) + len(todo), len(todo)), flush=True)
    for i, c in enumerate(todo, 1):
        for attempt in range(3):
            try:
                cache[c] = lookup(c)
                break
            except Exception as e:   # noqa: BLE001
                if attempt == 2:
                    print('  failed', c, e, flush=True)
                time.sleep(2)
        if i % 25 == 0:
            json.dump(cache, open(CACHE, 'w', encoding='utf-8'), indent=1, sort_keys=True)
            print('  %d/%d' % (i, len(todo)), flush=True)
        time.sleep(0.25)
    json.dump(cache, open(CACHE, 'w', encoding='utf-8'), indent=1, sort_keys=True)
    with open(APPDATA, 'w', encoding='utf-8') as fh:
        fh.write('/* IFSC directory entries for the codes in the doctor master - built by tools/ifsc_lookup.py from ifsc.razorpay.com (RBI list) */\n')
        fh.write('window.IFSC_DATA = ' + json.dumps(cache, sort_keys=True) + ';\n')
    print('found %d, not in RBI list %d -> %s' % (sum(1 for v in cache.values() if v.get('found')), sum(1 for v in cache.values() if not v.get('found')), APPDATA))


if __name__ == '__main__':
    main()
