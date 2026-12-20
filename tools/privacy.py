"""Server-side protection of PAN, Aadhaar and bank account numbers (Phase 2 of docs/COMPLIANCE_REGISTER.md).

1. Masking: everything the server sends to a browser has these values masked (doctor fields, approval requests,
   auto-verify results). A browser sees full values only with a REVEAL TOKEN: issued to a permitted role, for at most
   10 minutes, with a reason that is written to the access log (DPDP s.8(5), SPDI Rules, UIDAI).
2. Write-guard: a masked value sent back by a browser never overwrites the real value (see state_store.apply_patch).
3. Aadhaar data vault (UIDAI circular, 2017): full Aadhaar numbers live only in table aadhaar_vault, encrypted with
   DPAPI plus a vault-specific entropy. Doctor records and approval requests keep a reference key and the last 4 digits.
4. Keyed fingerprints (_mh): HMAC of each value, so the duplicate finder can match equal numbers without seeing them.
"""
import hashlib, hmac, json, os, re, secrets, time

MASK_FIELDS = ('pan', 'payeePan', 'aadhaar', 'bank')
# roles that may ask to see full values (kept the same as 'view_sensitive' in frontend/prototype/data.js ROLES)
REVEAL_ROLES = {'Admin', 'Finance Controller', 'Preparer', 'HR Head'}
REVEAL_MAX_MIN = 10          # full-view window, minutes (the server caps it here)
REVEAL_MIN = REVEAL_MAX_MIN
AADHAAR_RE = re.compile(r'^[2-9]\d{11}$')
PAN_RE = re.compile(r'^[A-Z]{5}\d{4}[A-Z]$')


def is_masked(v):
    s = str(v or '')
    return 'XXXX' in s or '•' in s


def mask(key, v):
    """Same format as maskId() in frontend/prototype/data.js, so a masked value compares equal on both sides."""
    if v is None or v == '':
        return v
    s = str(v).strip()
    if is_masked(s):
        return s
    if key == 'aadhaar':
        return 'XXXX XXXX ' + s[-4:]
    if key in ('pan', 'payeePan'):
        return 'XXXXXX' + s[-4:]
    return 'XXXX' + s[-4:]


def last4(v):
    return re.sub(r'[^0-9A-Za-z]', '', str(v or ''))[-4:]


def can_reveal(user):
    return bool(user) and user.get('active', True) is not False and (
        'view_sensitive' in (user.get('perms') or []) or user.get('role') in REVEAL_ROLES)


_tokens = {}      # token -> (username, expiry time, reason): short full-view windows, kept in memory only


def issue_token(username, minutes, reason=''):
    minutes = max(1, min(REVEAL_MAX_MIN, int(minutes or REVEAL_MAX_MIN)))
    tok = secrets.token_urlsafe(24)
    _tokens[tok] = (username, time.time() + minutes * 60, reason)
    return tok, minutes


def token_user(tok):
    """The user a live full-view window belongs to, or None when it has ended."""
    t = _tokens.get(tok) if tok else None
    if not t:
        return None
    if t[1] < time.time():
        _tokens.pop(tok, None)
        return None
    return t[0]


def token_reason(tok):
    t = _tokens.get(tok)
    return t[2] if t else ''


def fingerprint(key_bytes, field, v):
    """Keyed hash: equal numbers give equal fingerprints (duplicate finder) without revealing them."""
    norm = re.sub(r'[^0-9A-Z]', '', str(v or '').upper())
    if not norm or is_masked(v):
        return None
    return hmac.new(key_bytes, (field.replace('payeePan', 'pan') + ':' + norm).encode(), hashlib.sha256).hexdigest()[:16]


def _aadhaar_ok(n):
    d = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],
         [5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]]
    p = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],
         [4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]]
    c = 0
    for i, ch in enumerate(reversed(n)):
        c = d[c][p[i % 8][int(ch)]]
    return c == 0


def facts(f, v):
    """Non-identifying facts the browser's checks need once the value is masked."""
    s = re.sub(r'\s', '', str(v or '')).upper()
    if f in ('pan', 'payeePan'):
        return {'ok': bool(PAN_RE.match(s)), 'type': s[3] if len(s) > 3 else None}
    if f == 'aadhaar':
        return {'ok': bool(AADHAAR_RE.match(s)) and _aadhaar_ok(s)}
    return {'ok': len(re.sub(r'\D', '', s)) >= 9, 'len': len(s)}


def _mask_nested(out):
    if isinstance(out.get('ac'), dict):
        out['ac'] = {k: ({**r, **{x: mask(k, r[x]) for x in ('val', 'seen') if r.get(x)}} if k in MASK_FIELDS and isinstance(r, dict) else r)
                     for k, r in out['ac'].items()}
    if isinstance(out.get('acDoc'), dict):
        nd = {}
        for t, r in out['acDoc'].items():
            if isinstance(r, dict) and isinstance(r.get('found'), dict) and any(k in MASK_FIELDS for k in r['found']):
                r = {**r, 'found': {k: (mask(k, x) if k in MASK_FIELDS else x) for k, x in r['found'].items()}}
            nd[t] = r
        out['acDoc'] = nd
    return out


def mask_record(coll, v, key_bytes, vault_get=None):
    """Copy of one stored record as a browser may see it: never a full PAN / Aadhaar / bank account."""
    if not isinstance(v, dict):
        return v
    if coll == 'doctors':
        out = dict(v)
        mh, pi = {}, {}
        for f in MASK_FIELDS:
            real = vault_get(out['aadhaarRef']) if f == 'aadhaar' and out.get('aadhaarRef') and vault_get else out.get(f)
            if real and not is_masked(real):
                mh[f], pi[f] = fingerprint(key_bytes, f, real), facts(f, real)
            if out.get(f):
                out[f] = mask(f, out[f])
        out.pop('aadhaarRef', None)
        if mh:
            out['_mh'] = mh
        if pi:
            out['_pi'] = pi
        return _mask_nested(out)
    if coll == 'approvals' and isinstance(v.get('changes'), list):
        out = dict(v)
        out['changes'] = [({**c, **{x: mask(c['key'], c[x]) for x in ('old', 'neu') if c.get(x)}} if c.get('key') in MASK_FIELDS else c)
                          for c in v['changes']]
        for c in out['changes']:
            c.pop('oldRef', None), c.pop('neuRef', None)
        return out
    return v


def full_values(coll, v, vault_get):
    """The full values of one record, for a permitted user who gave a reason (POST /api/sensitive/reveal)."""
    if coll == 'doctors':
        r = {f: v.get(f) for f in MASK_FIELDS if v.get(f)}
        if v.get('aadhaarRef'):
            r['aadhaar'] = vault_get(v['aadhaarRef']) or r.get('aadhaar')
        return {f: x for f, x in r.items() if x and not is_masked(x)} or None
    if coll == 'approvals':
        r = {}
        for i, c in enumerate(v.get('changes') or []):
            if c.get('key') in MASK_FIELDS:
                e = {x: (vault_get(c[x + 'Ref']) if c.get(x + 'Ref') else c.get(x)) for x in ('old', 'neu')}
                e = {x: y for x, y in e.items() if y and not is_masked(y)}
                if e:
                    r[str(i)] = e
        return r or None
    return None


# ---------------------------------------------------------------- generated browser files (master_data.js, docfields_data.js)
_static = {}
MD_KEYS = {'pan': 'pan', 'payee_pan': 'payeePan', 'bank_account': 'bank', 'aadhaar': 'aadhaar'}


def _load_js(path):
    raw = open(path, encoding='utf-8').read()
    i = raw.index('=', raw.index('window.'))
    return raw[:i + 1], json.loads(raw[i + 1:].strip().rstrip(';'))


def masked_static(path):
    """Bytes of a generated data file with PAN / Aadhaar / bank masked (cached until the file changes)."""
    st = os.stat(path)
    c = _static.get(path)
    if c and c[0] == st.st_mtime:
        return c[1]
    head, j = _load_js(path)
    for d in j.get('doctors') or []:
        for k, f in MD_KEYS.items():
            if d.get(k):
                d[k] = mask(f, d[k])
    for it in j.get('items') or []:
        if it.get('key') in MASK_FIELDS:
            for x in ('val', 'old'):
                if it.get(x):
                    it[x] = mask(it['key'], it[x])
    body = (head + ' ' + json.dumps(j, ensure_ascii=False, separators=(',', ':')) + ';\n').encode('utf-8')
    _static[path] = (st.st_mtime, body)
    return body


def known_value(paths, doc_id, field, tail):
    """Full value of a generated suggestion / master-sheet value for this doctor and field ending in `tail`,
    so a request raised from a masked suggestion can still be filed with the real number (server side only)."""
    for path in paths:
        if not os.path.isfile(path):
            continue
        try:
            _, j = _load_js(path)
        except (ValueError, OSError):
            continue
        for d in j.get('doctors') or []:
            if d.get('id') == doc_id:
                for k, f in MD_KEYS.items():
                    if f == field and d.get(k) and not is_masked(d[k]) and last4(d[k]) == tail:
                        return str(d[k]).strip()
        for it in j.get('items') or []:
            if it.get('id') == doc_id and it.get('key') == field and it.get('val') and not is_masked(it['val']) and last4(it['val']) == tail:
                return str(it['val']).strip()
    return None
