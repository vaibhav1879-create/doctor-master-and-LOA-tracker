r"""
Shared, server-side store for everything entered in the app (edits, approvals, users, uploads list, change log).

database\app_state.db (SQLite):
  items(coll, key, val, ord, rev, by, at)  one row per record - val is the record's JSON, ENCRYPTED at rest with Windows DPAPI
                                           (machine key: readable only on this server)
  patch_log(rev, at, user, ip, ops)        every save: who, when, which records - append-only, never edited
  auth_users / sessions                    sign-in (PBKDF2-SHA256 password hashes, lock-out after 5 wrong tries)

The browser sends only what changed (record by record, and field by field inside a record), so several users can work
at the same time. The server checks the rules that must not depend on the browser:
  - a Viewer (or disabled user) cannot change anything; only a user with "manage users" can change users;
  - a request is decided (Approved / Rejected) only by a user with "approve" who did not raise it, and only once;
  - bank, PAN, codes and LOA fields of an existing doctor change only in the same save as an approval being decided;
  - the change log is append-only, and its entries carry the signed-in user's name.
"""
import base64, ctypes, datetime, hashlib, hmac, json, os, re, secrets, sqlite3, threading
import privacy

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB = os.environ.get('DMS_STATE_DB') or os.path.join(ROOT, 'database', 'app_state.db')   # DMS_STATE_DB: a copy, for testing
LOCK = threading.RLock()

# kept the same as SENSITIVE in frontend/prototype/data.js
SENSITIVE = {'drCode', 'gl', 'pan', 'aadhaar', 'bank', 'bankName', 'branch', 'bankAddr', 'ifsc', 'acctName', 'loa', 'start', 'end', 'indemFrom', 'indemTo', 'indemSum', 'regCouncil'}
NEWEST_FIRST = {'audit', 'approvals', 'imports', 'merges', 'outbox'}
WRITE_PERMS = {'edit_master', 'upload_docs', 'monthly_status', 'resolve', 'approve', 'manage_users'}

SCHEMA = """
CREATE TABLE IF NOT EXISTS items(coll TEXT, key TEXT, val BLOB, ord INTEGER, rev INTEGER, by TEXT, at TEXT, PRIMARY KEY(coll, key));
CREATE INDEX IF NOT EXISTS items_rev ON items(rev);
CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS patch_log(rev INTEGER PRIMARY KEY, at TEXT, user TEXT, ip TEXT, ops TEXT);
CREATE TABLE IF NOT EXISTS deleted(coll TEXT, key TEXT, rev INTEGER, PRIMARY KEY(coll, key));
CREATE TABLE IF NOT EXISTS auth_users(username TEXT PRIMARY KEY, salt TEXT, hash TEXT, iters INTEGER, must_change INTEGER DEFAULT 1,
  updated_at TEXT, failed INTEGER DEFAULT 0, locked_until TEXT);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, username TEXT, created TEXT, expires TEXT, ip TEXT);
CREATE TABLE IF NOT EXISTS aadhaar_vault(ref TEXT PRIMARY KEY, fp TEXT UNIQUE, val BLOB, created TEXT, by TEXT);
CREATE TABLE IF NOT EXISTS access_log(id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, user TEXT, ip TEXT, what TEXT, reason TEXT, minutes INTEGER);
CREATE TABLE IF NOT EXISTS access_chain(id INTEGER PRIMARY KEY, hash TEXT);
CREATE TABLE IF NOT EXISTS audit_chain(seq INTEGER PRIMARY KEY AUTOINCREMENT, rev INTEGER, coll TEXT, key TEXT, digest TEXT, prev TEXT, hash TEXT);
"""


# ---------------------------------------------------------------- encryption at rest (Windows DPAPI, machine scope)
class _Blob(ctypes.Structure):
    _fields_ = [('cbData', ctypes.c_uint32), ('pbData', ctypes.POINTER(ctypes.c_char))]


def _dpapi(data, protect, entropy=b'Gleneagles Doctor Master'):
    crypt = ctypes.windll.crypt32
    src = _Blob(len(data), ctypes.cast(ctypes.create_string_buffer(data, len(data)), ctypes.POINTER(ctypes.c_char)))
    out = _Blob()
    ent = _Blob(len(entropy), ctypes.cast(ctypes.create_string_buffer(entropy, len(entropy)), ctypes.POINTER(ctypes.c_char)))
    fn = crypt.CryptProtectData if protect else crypt.CryptUnprotectData
    ok = fn(ctypes.byref(src), None, ctypes.byref(ent), None, None, 0x4 if protect else 0, ctypes.byref(out))   # 0x4 = LOCAL_MACHINE
    if not ok:
        raise OSError('DPAPI %s failed' % ('encrypt' if protect else 'decrypt'))
    try:
        return ctypes.string_at(out.pbData, out.cbData)
    finally:
        ctypes.windll.kernel32.LocalFree(out.pbData)


ENCRYPTED = os.name == 'nt'


def enc(obj):
    raw = json.dumps(obj, separators=(',', ':'), ensure_ascii=False).encode('utf-8')
    return b'D1' + _dpapi(raw, True) if ENCRYPTED else b'P1' + raw


def dec(blob):
    blob = bytes(blob)
    raw = _dpapi(blob[2:], False) if blob[:2] == b'D1' else blob[2:]
    return json.loads(raw.decode('utf-8'))


# ---------------------------------------------------------------- database
def con():
    os.makedirs(os.path.dirname(DB), exist_ok=True)
    c = sqlite3.connect(DB, timeout=30)
    c.executescript(SCHEMA)
    if not c.execute("SELECT 1 FROM meta WHERE k='mask_key'").fetchone():   # created once, before any save can be open
        k = base64.b64encode(secrets.token_bytes(32)).decode()
        c.execute("INSERT INTO meta VALUES('mask_key', ?)", (base64.b64encode(enc(k)).decode(),))
        c.commit()
    return c


def now():
    return datetime.datetime.now().isoformat(timespec='seconds')


def rev_of(c):
    r = c.execute("SELECT v FROM meta WHERE k='rev'").fetchone()
    return int(r[0]) if r else 0


def get(c, coll, key):
    r = c.execute('SELECT val FROM items WHERE coll=? AND key=?', (coll, key)).fetchone()
    return dec(r[0]) if r else None


def users(c):
    return {u.get('username'): u for u in (dec(r[0]) for r in c.execute("SELECT val FROM items WHERE coll='users'"))}


def load_all(masked=False):
    """masked=True: as a browser may see it (PAN / Aadhaar / bank masked)."""
    with LOCK:
        c = con()
        out = {}
        mk = mask_key(c) if masked else None
        for coll, key, val, ord_ in c.execute('SELECT coll, key, val, ord FROM items').fetchall():
            v = dec(val)
            if masked:
                v = privacy.mask_record(coll, v, mk, lambda r: vault_get(c, r))
            out.setdefault(coll, []).append((ord_, key, v))
        r = rev_of(c)
        c.close()
    return r, {coll: [{'k': k, 'v': v} for o, k, v in sorted(rows, key=lambda x: x[0], reverse=coll in NEWEST_FIRST)] for coll, rows in out.items()}


def changes_since(since, exclude_rev=None, masked=False):
    with LOCK:
        c = con()
        rows = c.execute('SELECT coll, key, val, ord, rev FROM items WHERE rev > ? ORDER BY rev, ord', (since,)).fetchall()
        dels = c.execute('SELECT coll, key, rev FROM deleted WHERE rev > ?', (since,)).fetchall()
        r = rev_of(c)
        mk = mask_key(c) if masked else None
        out = [{'c': co, 'k': k, 'v': privacy.mask_record(co, dec(v), mk, lambda x: vault_get(c, x)) if masked else dec(v), 'o': o}
               for co, k, v, o, rv in rows if rv != exclude_rev]
        c.close()
    out += [{'c': co, 'k': k, 'del': 1} for co, k, rv in dels if rv != exclude_rev]
    return r, out


class Refused(Exception):
    def __init__(self, msg, code=403, extra=None):
        super().__init__(msg)
        self.code, self.extra = code, extra or {}


def apply_patch(username, ops, base_rev, ip='', test_mode=False, system=False):
    """ops: [{c: coll, k: key, op: 'set'|'merge'|'del', v: value (set) / fields (merge), unset: [...], new: bool}]"""
    with LOCK:
        c = con()
        try:
            cur = rev_of(c)
            bootstrap = cur == 0 or system
            us = users(c)
            u = us.get(username)
            if not bootstrap:
                if not u or not u.get('active', True):
                    raise Refused('unknown or disabled user: %s' % username, 401)
                perms = set(u.get('perms') or [])
                if not perms & WRITE_PERMS:
                    raise Refused('%s (%s) can only view - nothing was saved' % (username, u.get('role')))
            else:
                perms = WRITE_PERMS
            decided = set()          # approvals this patch decides
            approve_changes = set()  # (doctor id, field) approved in this patch
            staged = []
            for o in ops:
                coll, key, kind = o['c'], str(o['k']), o.get('op', 'set')
                old = get(c, coll, key)
                if kind == 'merge':
                    base = old if isinstance(old, dict) else {}
                    new = {**base, **(o.get('v') or {})}
                    for f in o.get('unset') or []:
                        new.pop(f, None)
                elif kind == 'del':
                    new = None
                else:
                    new = o.get('v')
                if o.get('new') and old is not None and coll in ('approvals', 'imports', 'merges') and old != new:
                    raise Refused('%s %s was just created by someone else' % (coll, key), 409, {'coll': coll, 'key': key})
                staged.append((coll, key, kind, old, new))
                if bootstrap:
                    continue
                # ---- rules
                if coll == 'users' and old != new and 'manage_users' not in perms:
                    raise Refused('only an Admin can add or change users')
                if coll == 'audit':
                    if old is not None and kind == 'del':
                        raise Refused('the change log cannot be deleted')
                    if old is not None and old != new:
                        raise Refused('the change log cannot be edited')
                    if old is None and new and new.get('user') not in (username, 'system') and not test_mode:
                        raise Refused('a change-log entry must carry your own user name')
                # a decision: an existing request changing status, OR a new request that arrives already decided
                if coll == 'approvals' and isinstance(new, dict) and (
                        (isinstance(old, dict) and old.get('status') != new.get('status'))
                        or (old is None and new.get('status') not in (None, 'Pending'))):
                    if isinstance(old, dict) and old.get('status') != 'Pending':
                        raise Refused('%s was already %s' % (key, old.get('status')))
                    if 'approve' not in perms:
                        raise Refused('your role cannot approve')
                    if (old or new).get('by') == username:
                        raise Refused('you raised %s - another approver must decide it (maker-checker)' % key)
                    if new.get('decidedBy') != username:
                        raise Refused('%s must be decided in your own name' % key)
                    decided.add(key)
                    if new.get('status') == 'Approved':
                        for ch in new.get('changes') or []:
                            approve_changes.add((new.get('docId'), ch.get('key')))
                        if new.get('kind') in ('import', 'merge', 'new'):
                            approve_changes.add(('*', '*'))
            _privacy_pass(c, staged, username)
            if not bootstrap:
                for coll, key, kind, old, new in staged:
                    if coll != 'doctors' or not isinstance(old, dict) or not isinstance(new, dict):
                        continue
                    for f in SENSITIVE:
                        changed = str(old.get(f)) != str(new.get(f)) or (f == 'aadhaar' and old.get('aadhaarRef') != new.get('aadhaarRef'))
                        if changed and (key, f) not in approve_changes and ('*', '*') not in approve_changes:
                            raise Refused('%s of %s can only change through an approved request' % (f, key))
            # ---- write
            r = cur + 1
            at = now()
            for i, (coll, key, kind, old, new) in enumerate(staged):
                if new is None:
                    c.execute('DELETE FROM items WHERE coll=? AND key=?', (coll, key))
                    c.execute('INSERT OR REPLACE INTO deleted VALUES(?,?,?)', (coll, key, r))
                    continue
                row = c.execute('SELECT ord FROM items WHERE coll=? AND key=?', (coll, key)).fetchone()
                ordv = row[0] if row else r * 1000000 + i
                c.execute('INSERT OR REPLACE INTO items VALUES(?,?,?,?,?,?,?)', (coll, key, enc(new), ordv, r, username, at))
                c.execute('DELETE FROM deleted WHERE coll=? AND key=?', (coll, key))
            _chain(c, r, [(coll, key, new) for coll, key, kind, old, new in staged if coll in CHAINED and new is not None and new != old])
            c.execute("INSERT OR REPLACE INTO meta VALUES('rev', ?)", (str(r),))
            c.execute('INSERT INTO patch_log VALUES(?,?,?,?,?)', (r, at, username, ip, json.dumps([[s[0], s[1], s[2]] for s in staged])))
            c.commit()
            return r
        finally:
            c.close()


# ---------------------------------------------------------------- privacy: vault, masking key, write-guard
VAULT_ENTROPY = b'Gleneagles Aadhaar Data Vault'
KNOWN_FILES = [os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'frontend', 'prototype', n)
               for n in ('docfields_data.js', 'master_data.js')]


def mask_key(c):
    """Secret key for the keyed fingerprints (_mh); made by con(), stored encrypted."""
    r = c.execute("SELECT v FROM meta WHERE k='mask_key'").fetchone()
    return base64.b64decode(dec(base64.b64decode(r[0])))


def vault_put(c, number, by):
    """Store a full Aadhaar number in the vault; returns its reference key (same number -> same key)."""
    fp = privacy.fingerprint(mask_key(c), 'aadhaar', number)
    r = c.execute('SELECT ref FROM aadhaar_vault WHERE fp=?', (fp,)).fetchone()
    if r:
        return r[0]
    ref = 'ADV-' + secrets.token_hex(8).upper()
    raw = number.encode('utf-8')
    val = b'V1' + (_dpapi(raw, True, VAULT_ENTROPY) if ENCRYPTED else raw)
    c.execute('INSERT INTO aadhaar_vault VALUES(?,?,?,?,?)', (ref, fp, val, now(), by))
    return ref


def vault_get(c, ref):
    r = c.execute('SELECT val FROM aadhaar_vault WHERE ref=?', (ref,)).fetchone()
    if not r:
        return None
    b = bytes(r[0])[2:]
    return (_dpapi(b, False, VAULT_ENTROPY) if ENCRYPTED else b).decode('utf-8')


def _approved_value(c, staged, doc_id, field):
    """The real new value of an approved request for this doctor and field (this save first, then stored)."""
    cands = [n for co, k, kd, o, n in staged if co == 'approvals' and isinstance(n, dict)]
    for (val,) in c.execute("SELECT val FROM items WHERE coll='approvals'"):
        cands.append(dec(val))
    for a in cands:
        if a.get('docId') == doc_id and a.get('status') == 'Approved':
            for ch in a.get('changes') or []:
                if ch.get('key') == field and (ch.get('neuRef') or (ch.get('neu') and not privacy.is_masked(ch.get('neu')))):
                    return ch
    return None


def _from_duplicate(c, staged, key, f, nv, new, username):
    """Duplicate merge: the kept record takes a masked value from the duplicate that the same patch marks as merged."""
    hits = []
    for co, k, kd, o, n in staged:
        if co != 'doctors' or k == key or not isinstance(o, dict) or not isinstance(n, dict):
            continue
        if not (n.get('mergedInto') == key or n.get('merged') or n.get('dupOf') == key or n.get('status') == 'Merged'):
            continue
        real = vault_get(c, o['aadhaarRef']) if f == 'aadhaar' and o.get('aadhaarRef') else o.get(f)
        if real and not privacy.is_masked(real) and privacy.last4(real) == privacy.last4(nv):
            hits.append(real)
    if len(set(hits)) != 1:
        return False
    if f == 'aadhaar':
        new['aadhaarRef'], new['aadhaar'] = vault_put(c, re.sub(r'\s', '', hits[0]), username), privacy.mask('aadhaar', hits[0])
    else:
        new[f] = hits[0]
    return True


def _privacy_pass(c, staged, username):
    """Vault full Aadhaar numbers; never let a masked value overwrite a real one; drop browser-only fields."""
    for coll, key, kind, old, new in staged:
        if coll == 'approvals' and isinstance(new, dict) and isinstance(new.get('changes'), list):
            olds = {i: ch for i, ch in enumerate((old or {}).get('changes') or [])}
            doc = get(c, 'doctors', new.get('docId')) if new.get('docId') else None
            for i, ch in enumerate(new['changes']):
                f = ch.get('key')
                if f not in privacy.MASK_FIELDS:
                    continue
                prev = olds.get(i) if olds.get(i, {}).get('key') == f else None
                for x in ('old', 'neu'):
                    v = ch.get(x)
                    if v in (None, ''):
                        continue
                    if privacy.is_masked(v):
                        if prev and privacy.last4(prev.get(x)) == privacy.last4(v):      # unchanged, came back masked
                            for y in (x, x + 'Ref'):
                                if y in prev:
                                    ch[y] = prev[y]
                        elif x == 'old' and doc and privacy.last4(doc.get(f)) == privacy.last4(v):
                            ch['old'] = doc.get(f)
                            if f == 'aadhaar' and doc.get('aadhaarRef'):
                                ch['oldRef'] = doc['aadhaarRef']
                        elif x == 'neu' and not ch.get('neuRef') and new.get('docId') and privacy.known_value(KNOWN_FILES, new['docId'], f, privacy.last4(v)):
                            full = privacy.known_value(KNOWN_FILES, new['docId'], f, privacy.last4(v))
                            if f == 'aadhaar':
                                ch['neuRef'], ch['neu'] = vault_put(c, re.sub(r'\s', '', full), username), privacy.mask('aadhaar', full)
                            else:
                                ch['neu'] = full
                        elif x == 'neu' and not ch.get('neuRef'):
                            raise Refused('%s %s: type the full new %s - a masked value cannot be requested' % (coll, key, f), 400)
                    elif f == 'aadhaar' and privacy.AADHAAR_RE.match(re.sub(r'\s', '', str(v))):
                        ch[x + 'Ref'] = vault_put(c, re.sub(r'\s', '', str(v)), username)
                        ch[x] = privacy.mask('aadhaar', v)
        if coll != 'doctors' or not isinstance(new, dict):
            continue
        new.pop('_mh', None), new.pop('_pi', None)
        if isinstance(new.get('acDoc'), dict):                              # Aadhaar read from a document: keep only the masked form
            for r in new['acDoc'].values():
                if isinstance(r, dict) and isinstance(r.get('found'), dict) and r['found'].get('aadhaar'):
                    r['found']['aadhaar'] = privacy.mask('aadhaar', r['found']['aadhaar'])
        o = old if isinstance(old, dict) else {}
        if o.get('aadhaarRef') and 'aadhaarRef' not in new:
            new['aadhaarRef'] = o['aadhaarRef']
        av = re.sub(r'\s', '', str(new.get('aadhaar') or ''))
        if privacy.AADHAAR_RE.match(av):
            new['aadhaarRef'] = vault_put(c, av, username)
            new['aadhaar'] = privacy.mask('aadhaar', av)
        for f in privacy.MASK_FIELDS:
            nv, ov = new.get(f), o.get(f)
            if nv == ov or not privacy.is_masked(nv) or (f == 'aadhaar' and new.get('aadhaarRef') != o.get('aadhaarRef')):
                continue
            ch = _approved_value(c, staged, key, f)
            if ch and privacy.last4(ch.get('neu')) == privacy.last4(nv):
                if f == 'aadhaar':
                    new['aadhaar'], new['aadhaarRef'] = privacy.mask('aadhaar', ch.get('neu')), ch.get('neuRef') or vault_put(c, ch['neu'], username)
                else:
                    new[f] = ch['neu']
            elif ov and privacy.last4(ov) == privacy.last4(nv):
                new[f] = ov                                                     # unchanged, came back masked
            elif _from_duplicate(c, staged, key, f, nv, new, username):
                pass                                                            # merge: value taken from the duplicate saved in this patch
            else:
                raise Refused('%s of %s: a masked value cannot be saved - show full values first or raise a change request' % (f, key), 400)


def migrate_privacy():
    """One-off: move full Aadhaar numbers in doctor records and approval requests into the vault."""
    _, st = load_all()
    ops = []
    for row in st.get('doctors', []):
        d = row['v']
        if privacy.AADHAAR_RE.match(re.sub(r'\s', '', str(d.get('aadhaar') or ''))) or any(
                isinstance(r, dict) and privacy.AADHAAR_RE.match(re.sub(r'\s', '', str((r.get('found') or {}).get('aadhaar') or '')))
                for r in (d.get('acDoc') or {}).values()):
            ops.append({'c': 'doctors', 'k': row['k'], 'op': 'set', 'v': d})
    for row in st.get('approvals', []):
        a = row['v']
        if any(ch.get('key') == 'aadhaar' and any(privacy.AADHAAR_RE.match(re.sub(r'\s', '', str(ch.get(x) or ''))) for x in ('old', 'neu')) for ch in a.get('changes') or []):
            ops.append({'c': 'approvals', 'k': row['k'], 'op': 'set', 'v': a})
    if ops:
        apply_patch('system', ops, None, 'migration', system=True)
    return len(ops)


def grant_full_view(username, ip, reason):
    """Step 1 of a full view: role check and a reason. Starts a 10-minute window held by the SERVER; logged."""
    perms, u = user_perms(username)
    u = dict(u or {}, perms=list(perms))
    if not privacy.can_reveal(u):
        raise Refused('your role sees masked values only')
    reason = (reason or '').strip()
    if len(reason) < 8:
        raise Refused('give a reason of at least 8 characters', 400)
    tok, minutes = privacy.issue_token(username, privacy.REVEAL_MIN, reason)
    log_access(username, ip, 'GRANT full view', reason, minutes)
    return {'token': tok, 'minutes': minutes}


def full_view_doctor(username, ip, token, doctor_id):
    """Step 2: the full values of ONE doctor, only inside a live window that belongs to this user. Each view is logged."""
    if privacy.token_user(token) != username:
        raise Refused('the full-view window has ended - give a reason again', 403)
    with LOCK:
        c = con()
        try:
            v = get(c, 'doctors', str(doctor_id))
            if not isinstance(v, dict):
                raise Refused('doctor not found', 404)
            vals = privacy.full_values('doctors', v, lambda r: vault_get(c, r)) or {}
        finally:
            c.close()
    log_access(username, ip, 'VIEW doctor %s' % doctor_id, privacy.token_reason(token), 0)
    return {'doctor': str(doctor_id), 'values': vals}


def lookup_full_id(username, ip, value):
    """Search by a full PAN / bank account / Aadhaar: returns keyed fingerprints only (never the number). Logged."""
    _, u = user_perms(username)
    if not u or u.get('active', True) is False:
        raise Refused('unknown or disabled user', 401)
    v = str(value or '').strip()
    if not v or len(v) > 40:
        raise Refused('nothing to search for', 400)
    with LOCK:
        c = con()
        try:
            mk = mask_key(c)
        finally:
            c.close()
    out = {}
    for f in ('pan', 'bank', 'aadhaar'):
        fp = privacy.fingerprint(mk, f, v)
        if fp:
            out[f] = fp
    log_access(username, ip, 'SEARCH by full number', 'typed in search', 0)
    return out


def _access_hash(prev, row):
    return hashlib.sha256('|'.join([prev] + [str(x) for x in row]).encode('utf-8')).hexdigest()


def log_access(user, ip, what, reason, minutes):
    """Append one access-log row and its hash link (each link covers the one before it)."""
    with LOCK:
        c = con()
        try:
            cur = c.execute('INSERT INTO access_log(at, user, ip, what, reason, minutes) VALUES(?,?,?,?,?,?)', (now(), user, ip, what, reason, minutes))
            row = c.execute('SELECT at, user, ip, what, reason, minutes FROM access_log WHERE id=?', (cur.lastrowid,)).fetchone()
            prev = c.execute('SELECT hash FROM access_chain ORDER BY id DESC LIMIT 1').fetchone()
            c.execute('INSERT INTO access_chain(id, hash) VALUES(?,?)', (cur.lastrowid, _access_hash(prev[0] if prev else 'GENESIS', row)))
            c.commit()
        finally:
            c.close()


def verify_access_log():
    """Recompute the access-log chain: edited, deleted or unlinked rows are reported."""
    with LOCK:
        c = con()
        try:
            rows = c.execute('SELECT a.id, a.at, a.user, a.ip, a.what, a.reason, a.minutes, k.hash FROM access_log a '
                             'LEFT JOIN access_chain k ON k.id = a.id ORDER BY a.id').fetchall()
        finally:
            c.close()
    prev, problems = 'GENESIS', []
    for r in rows:
        if r[7] is None:
            problems.append({'id': r[0], 'problem': 'entry has no chain link'}); continue
        if _access_hash(prev, r[1:7]) != r[7]:
            problems.append({'id': r[0], 'problem': 'entry changed, or an entry before it was removed'})
        prev = r[7]
    return {'ok': not problems, 'entries': len(rows), 'problem_count': len(problems), 'problems': problems[:50]}


def access_log(limit=200):
    with LOCK:
        c = con()
        try:
            return [dict(zip(('at', 'user', 'ip', 'what', 'reason', 'minutes'), r)) for r in
                    c.execute('SELECT at, user, ip, what, reason, minutes FROM access_log ORDER BY id DESC LIMIT ?', (limit,))]
        finally:
            c.close()


# ---------------------------------------------------------------- tamper-evident audit trail
# Every change-log entry and every approval (as raised and as decided) is linked into a SHA-256 hash chain:
# hash = sha256(previous hash | rev | collection | key | sha256(record)). Editing or deleting a record or a link
# directly in the database breaks the chain, and verify_chain() reports where.
CHAINED = ('audit', 'approvals')


def _digest(v):
    return hashlib.sha256(json.dumps(v, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode('utf-8')).hexdigest()


def _chain(c, rev, rows):
    last = c.execute('SELECT hash FROM audit_chain ORDER BY seq DESC LIMIT 1').fetchone()
    prev = last[0] if last else 'GENESIS'
    for coll, key, val in rows:
        d = _digest(val)
        h = hashlib.sha256(('%s|%s|%s|%s|%s' % (prev, rev, coll, key, d)).encode('utf-8')).hexdigest()
        c.execute('INSERT INTO audit_chain(rev, coll, key, digest, prev, hash) VALUES(?,?,?,?,?,?)', (rev, coll, key, d, prev, h))
        prev = h


def ensure_chain():
    """First run: link the records that existed before the chain started (one 'baseline' block)."""
    with LOCK:
        c = con()
        try:
            if c.execute('SELECT 1 FROM audit_chain LIMIT 1').fetchone():
                return 0
            rows = [(coll, key, dec(val)) for coll, key, val in
                    c.execute('SELECT coll, key, val FROM items WHERE coll IN (?,?) ORDER BY ord', CHAINED)]
            _chain(c, rev_of(c), rows)
            c.commit()
            return len(rows)
        finally:
            c.close()


def verify_chain():
    """Recompute every link and compare each chained record with its latest link. Returns a summary dict."""
    with LOCK:
        c = con()
        try:
            links = c.execute('SELECT seq, rev, coll, key, digest, prev, hash FROM audit_chain ORDER BY seq').fetchall()
            items = {(coll, key): dec(val) for coll, key, val in
                     c.execute('SELECT coll, key, val FROM items WHERE coll IN (?,?)', CHAINED)}
        finally:
            c.close()
    problems, prev, latest = [], 'GENESIS', {}
    for seq, rev, coll, key, d, p, h in links:
        if p != prev:
            problems.append('link %d: previous-hash does not match (a link was removed or inserted)' % seq)
        if hashlib.sha256(('%s|%s|%s|%s|%s' % (p, rev, coll, key, d)).encode('utf-8')).hexdigest() != h:
            problems.append('link %d: hash does not match its content (link edited)' % seq)
        prev, latest[(coll, key)] = h, d
    for ck, v in items.items():
        if ck not in latest:
            problems.append('%s %s is not in the chain (added outside the app)' % ck)
        elif _digest(v) != latest[ck]:
            problems.append('%s %s was changed outside the app' % ck)
    for ck in latest:
        if ck not in items and ck[0] == 'audit':
            problems.append('%s %s was deleted' % ck)
    return {'ok': not problems, 'links': len(links), 'records': len(items), 'last_hash': prev, 'problems': problems[:50],
            'problem_count': len(problems), 'checked_at': now()}


# ---------------------------------------------------------------- sign-in
ITERS = 200000


def set_password(username, password, must_change=True):
    if len(password) < 10 or password.lower() == password or not any(ch.isdigit() for ch in password):
        raise Refused('password must be at least 10 characters with a capital letter and a digit', 400)
    salt = secrets.token_hex(16)
    h = hashlib.pbkdf2_hmac('sha256', password.encode(), bytes.fromhex(salt), ITERS).hex()
    with LOCK:
        c = con()
        c.execute('INSERT OR REPLACE INTO auth_users VALUES(?,?,?,?,?,?,0,NULL)', (username, salt, h, ITERS, 1 if must_change else 0, now()))
        c.execute('DELETE FROM sessions WHERE username=?', (username,))
        c.commit()
        c.close()


def login(username, password, ip, hours):
    with LOCK:
        c = con()
        try:
            r = c.execute('SELECT salt, hash, iters, must_change, failed, locked_until FROM auth_users WHERE username=?', (username,)).fetchone()
            u = users(c).get(username)
            if r and r[5] and r[5] > now():
                raise Refused('too many wrong passwords - try again after %s' % r[5][11:16], 429)
            ok = r is not None and u is not None and u.get('active', True) and \
                hmac.compare_digest(hashlib.pbkdf2_hmac('sha256', password.encode(), bytes.fromhex(r[0]), r[2]).hex(), r[1])
            if not ok:
                if r:
                    f = r[4] + 1
                    lock = (datetime.datetime.now() + datetime.timedelta(minutes=15)).isoformat(timespec='seconds') if f >= 5 else None
                    c.execute('UPDATE auth_users SET failed=?, locked_until=? WHERE username=?', (0 if lock else f, lock, username))
                    c.commit()
                raise Refused('wrong user name or password', 401)
            c.execute('UPDATE auth_users SET failed=0, locked_until=NULL WHERE username=?', (username,))
            tok = secrets.token_urlsafe(32)
            exp = (datetime.datetime.now() + datetime.timedelta(hours=hours)).isoformat(timespec='seconds')
            c.execute('INSERT INTO sessions VALUES(?,?,?,?,?)', (hashlib.sha256(tok.encode()).hexdigest(), username, now(), exp, ip))
            c.execute('DELETE FROM sessions WHERE expires < ?', (now(),))
            c.commit()
            return tok, bool(r[3])
        finally:
            c.close()


def session_user(tok):
    if not tok:
        return None
    with LOCK:
        c = con()
        r = c.execute('SELECT username, expires FROM sessions WHERE token=?', (hashlib.sha256(tok.encode()).hexdigest(),)).fetchone()
        mc = c.execute('SELECT must_change FROM auth_users WHERE username=?', (r[0],)).fetchone() if r else None
        c.close()
    if not r or r[1] < now():
        return None
    return {'username': r[0], 'mustChange': bool(mc and mc[0])}


def logout(tok):
    with LOCK:
        c = con()
        c.execute('DELETE FROM sessions WHERE token=?', (hashlib.sha256((tok or '').encode()).hexdigest(),))
        c.commit()
        c.close()


def check_password(username, password):
    with LOCK:
        c = con()
        r = c.execute('SELECT salt, hash, iters FROM auth_users WHERE username=?', (username,)).fetchone()
        c.close()
    return bool(r) and hmac.compare_digest(hashlib.pbkdf2_hmac('sha256', password.encode(), bytes.fromhex(r[0]), r[2]).hex(), r[1])


def user_perms(username):
    with LOCK:
        c = con()
        u = users(c).get(username)
        c.close()
    return set((u or {}).get('perms') or []), u


def has_password(username):
    with LOCK:
        c = con()
        r = c.execute('SELECT 1 FROM auth_users WHERE username=?', (username,)).fetchone()
        c.close()
    return bool(r)
