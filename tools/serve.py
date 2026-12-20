r"""
Local server for the Doctor Master app.

  python tools\\serve.py            # http://127.0.0.1:8765

- /              -> frontend/prototype (the app)
- /files/...     -> Doctors Master folder (attachments, read-only)
- POST /api/upload -> saves an uploaded document into the doctor's folder:
                      Doctors Master\\<Doctor folder>\\Uploaded\\<date time> <Document type> - <file name>
                      and records it in database\\uploads_manifest.csv (type, who, when, SHA-256) so the
                      database build keeps the document type chosen in the app.
- POST /api/extract -> text of a document (Windows built-in OCR via tools\doc_text.ps1, on this computer only);
                      X-Path = file in Doctors Master, or the file itself as the body. Cached in database\ocr_cache by SHA-256.
- POST /api/pagecount -> { pages } of a PDF in Doctors Master (X-Path) - quick, no rendering
- POST /api/pages     -> renders page thumbnails of a PDF (X-Path); GET /api/thumb/<sha>/<n> returns one
- POST /api/split     -> JSON { path, folder, doctorId, user, parts: [ { pages: [1, 2], type } ] }: writes one new PDF per
                      part into Doctors Master\<Doctor folder>\Uploaded (tools\pdf_split.py) and records each in the
                      uploads manifest. The original PDF is not changed.
- GET /api/state, GET /api/state/changes?since=N, POST /api/state/patch -> shared app data (tools\state_store.py)
- POST /api/login, /api/logout, /api/password, /api/admin/password; GET /api/me -> sign-in

Settings: config.json in the project folder (see docs\DEPLOYMENT.md):
  mode "test"        - no sign-in, the user switcher is shown (for role testing). Only allowed on 127.0.0.1.
  mode "production"  - sign-in required for everything except the sign-in page; user switcher hidden.
  host "127.0.0.1" = this PC only; "0.0.0.0" = the hospital network (production mode only). certfile/keyfile = HTTPS.
Uploads only ADD files - nothing in the folder is overwritten, moved or deleted.
"""
import csv, datetime, hashlib, http.server, json, os, posixpath, re, shutil, subprocess, sys, tempfile, threading, urllib.parse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pdf_split  # noqa: E402
import state_store  # noqa: E402
import privacy  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = os.path.join(ROOT, 'frontend', 'prototype')
FILES = os.path.join(ROOT, 'Doctors Master')
MANIFEST = os.path.join(ROOT, 'database', 'uploads_manifest.csv')
CONFIG_FILE = os.environ.get('DMS_CONFIG') or os.path.join(ROOT, 'config.json')   # DMS_CONFIG: another settings file (testing)
CFG = {'mode': 'test', 'host': '127.0.0.1', 'port': 8765, 'session_hours': 10, 'certfile': '', 'keyfile': ''}
if os.path.exists(CONFIG_FILE):
    CFG.update(json.load(open(CONFIG_FILE, encoding='utf-8')))
if len(sys.argv) > 1 and sys.argv[1].isdigit():
    CFG['port'] = int(sys.argv[1])
PORT = CFG['port']
PROD = CFG['mode'] == 'production'
if not PROD and CFG['host'] not in ('127.0.0.1', 'localhost'):
    sys.exit('config.json: test mode (no sign-in) is only allowed on 127.0.0.1 - set "mode": "production" to serve the network')
PUBLIC = {'/login.html', '/styles.css', '/api/login', '/api/me', '/favicon.ico'}
PUBLIC_PREFIX = ('/assets/', '/logo/')
COOKIE = 'dms_session'


def same_origin(self, origin):
    """Requests from a web page must come from this app itself (blocks other sites posting here)."""
    o = urllib.parse.urlsplit(origin)
    return o.netloc == (self.headers.get('Host') or '') or o.hostname in ('127.0.0.1', 'localhost') and not PROD
MAX_BYTES = 25 * 1024 * 1024
ALLOWED_EXT = {'pdf', 'jpg', 'jpeg', 'png', 'jfif', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'txt'}
BAD = re.compile(r'[\\/:*?"<>|\x00-\x1f]')
LOCK = threading.Lock()
OCR_LOCK = threading.Lock()                       # one OCR at a time - keeps the PC responsive
OCR_CACHE = os.path.join(ROOT, 'database', 'ocr_cache')
OCR_PS = os.path.join(ROOT, 'tools', 'doc_text.ps1')
OCR_READER = 2                                    # bump when doc_text.ps1 changes: older cached text is read again
PAGE_CACHE = os.path.join(ROOT, 'database', 'page_cache')
OCR_EXT = {'pdf', 'jpg', 'jpeg', 'png', 'jfif', 'bmp', 'tif', 'tiff', 'docx'}


def extract_text(full):
    data = open(lp(full), 'rb').read()
    sha = hashlib.sha256(data).hexdigest()
    cache = os.path.join(OCR_CACHE, sha + '.json')
    if os.path.exists(cache):
        old = json.load(open(cache, encoding='utf-8'))
        if old.get('reader', 1) >= OCR_READER:        # reader 1 read only the first 3 PDF pages
            return {**old, 'sha': sha, 'cached': True}
    with OCR_LOCK:
        try:
            r = subprocess.run(['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', OCR_PS, '-Path', full],
                               capture_output=True, timeout=900, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
            out = json.loads(r.stdout.decode('utf-8', 'replace').strip().splitlines()[-1])
        except Exception as e:   # noqa: BLE001
            out = {'ok': False, 'error': 'Could not read the document: %s' % e}
    out['reader'] = OCR_READER
    if out.get('ok') and len(out.get('text') or '') >= 30:   # do not keep unreadable results - the reader may improve
        os.makedirs(OCR_CACHE, exist_ok=True)
        json.dump(out, open(cache, 'w', encoding='utf-8'))
    return {**out, 'sha': sha, 'cached': False}


def lp(p):
    p = os.path.abspath(p)
    return p if p.startswith('\\\\?\\') or os.name != 'nt' else '\\\\?\\' + p


def in_files(rel):
    """Absolute path of a file inside Doctors Master, or None if it is outside / missing."""
    full = os.path.abspath(os.path.join(FILES, *[p for p in rel.replace('\\', '/').split('/') if p not in ('', '.', '..')]))
    return full if os.path.commonpath([full, FILES]) == FILES and os.path.isfile(lp(full)) else None


def file_sha(full):
    h = hashlib.sha256()
    with open(lp(full), 'rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''):
            h.update(b)
    return h.hexdigest()


def manifest_row(rel, doctor_id, doc_type, name, user, now, sha, size, remark):
    new = not os.path.exists(MANIFEST)
    os.makedirs(os.path.dirname(MANIFEST), exist_ok=True)
    with open(MANIFEST, 'a', newline='', encoding='utf-8-sig' if new else 'utf-8') as fh:
        w = csv.writer(fh)
        if new:
            w.writerow(['rel_path', 'doctor_id', 'doc_type', 'original_name', 'uploaded_by', 'uploaded_at', 'sha256', 'size', 'valid_until', 'remark'])
        w.writerow([rel, doctor_id, doc_type, name, user, now.isoformat(timespec='seconds'), sha, size, '', remark])


PENDING_DIR = 'Pending approval'   # phone photos wait here until a checker decides
REJECTED_DIR = 'Rejected'          # rejected phone photos are kept here, never deleted


def _unique_path(full):
    base, ext = os.path.splitext(full)
    out, n = full, 1
    while os.path.exists(lp(out)):
        out, n = f'{base} ({n}){ext}', n + 1
    return out


def _manifest_row_for(rel):
    """The last manifest row for a stored file, or None."""
    if not os.path.exists(MANIFEST):
        return None
    with open(MANIFEST, newline='', encoding='utf-8-sig') as fh:
        rows = list(csv.DictReader(fh))
    hit = [r for r in rows if r.get('rel_path') == rel]
    return hit[-1] if hit else None


def decide_pending(rel, verdict, decided_by):
    """Approve (move to Uploaded) or reject (move to Rejected) a phone photo held in 'Pending approval'.
    The manifest records the move BEFORE the file moves, so no file moves without a record."""
    if verdict not in ('Approved', 'Rejected'):
        raise ValueError('verdict must be Approved or Rejected')
    parts = [p for p in rel.replace('\\', '/').split('/') if p not in ('', '.', '..')]
    if PENDING_DIR not in parts or len(parts) < 3:
        raise ValueError('not a pending file')
    full = in_files(rel)
    old = _manifest_row_for(rel)
    if not full or not old:
        raise FileNotFoundError('pending file or its record not found')
    i = parts.index(PENDING_DIR)
    dest_dir = os.path.join(FILES, *parts[:i], 'Uploaded' if verdict == 'Approved' else REJECTED_DIR)
    now = datetime.datetime.now()
    dest = _unique_path(os.path.join(dest_dir, parts[-1]))
    new_rel = os.path.relpath(dest, FILES).replace(os.sep, '/')
    manifest_row(new_rel, old['doctor_id'], old['doc_type'], old['original_name'], decided_by, now,
                 old['sha256'], old['size'], f"{verdict} by {decided_by} · from {rel}")
    os.makedirs(lp(dest_dir), exist_ok=True)
    os.replace(lp(full), lp(dest))
    return new_rel


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.jfif': 'image/jpeg', '.js': 'text/javascript'}

    def translate_path(self, path):
        path = urllib.parse.unquote(urllib.parse.urlsplit(path).path)
        base = APP
        if path.startswith('/files/'):
            base, path = FILES, path[len('/files'):]
        parts = [p for p in posixpath.normpath(path).split('/') if p and p not in ('.', '..')]
        full = os.path.join(base, *parts)
        if os.path.commonpath([os.path.abspath(full), base]) != base:
            return os.path.join(APP, '__forbidden__')
        return full

    def list_directory(self, path):
        self.send_error(403, 'Folder listing is disabled')

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        super().end_headers()

    def reply(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    user = None

    def cookie(self):
        for part in (self.headers.get('Cookie') or '').split(';'):
            k, _, v = part.strip().partition('=')
            if k == COOKIE:
                return v
        return None

    def gate(self, path):
        """Production: everything except the sign-in page needs a valid session. Sets self.user."""
        if not PROD:
            self.user = urllib.parse.unquote(self.headers.get('X-User', '')) or None
            return True
        su = state_store.session_user(self.cookie())
        self.user = su['username'] if su else None
        if su or path in PUBLIC or path.startswith(PUBLIC_PREFIX):
            if su and su['mustChange'] and path.startswith('/api/') and path not in ('/api/me', '/api/password', '/api/logout'):
                self.reply(403, {'error': 'change your password first'})
                return False
            return True
        if path.startswith('/api/') or path.startswith('/files/') or path.endswith('.js'):
            self.reply(401, {'error': 'sign in first'})
        else:
            self.send_response(302)
            self.send_header('Location', '/login.html')
            self.end_headers()
        return False

    def body_json(self):
        size = int(self.headers.get('Content-Length') or 0)
        if size > 64 * 1024 * 1024:
            raise state_store.Refused('request too large', 413)
        return json.loads(self.rfile.read(size).decode('utf-8') or '{}') if size else {}

    def api_auth(self, route):
        origin = self.headers.get('Origin')
        if origin and not same_origin(self, origin):
            return self.reply(403, {'error': 'cross-origin request refused'})
        try:
            if route == '/api/me':
                if not PROD:
                    return self.reply(200, {'mode': 'test', 'user': None})
                su = state_store.session_user(self.cookie())
                return self.reply(200, {'mode': 'production', 'user': su and su['username'], 'mustChange': bool(su and su['mustChange'])})
            j = self.body_json()
            if route == '/api/login':
                tok, must = state_store.login(str(j.get('username', '')).strip(), str(j.get('password', '')), self.client_address[0], CFG['session_hours'])
                body = json.dumps({'ok': True, 'mustChange': must}).encode()
                self.send_response(200)
                self.send_header('Set-Cookie', '%s=%s; HttpOnly; SameSite=Strict; Path=/%s' % (COOKIE, tok, '; Secure' if CFG.get('certfile') else ''))
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            if route == '/api/logout':
                state_store.logout(self.cookie())
                self.send_response(200)
                self.send_header('Set-Cookie', '%s=; Max-Age=0; Path=/' % COOKIE)
                self.send_header('Content-Length', '0')
                self.end_headers()
                return
            if route == '/api/password':
                if not self.user or not state_store.check_password(self.user, str(j.get('old', ''))):
                    return self.reply(403, {'error': 'current password is wrong'})
                state_store.set_password(self.user, str(j.get('new', '')), must_change=False)
                return self.reply(200, {'ok': True, 'signIn': True})
            if route == '/api/admin/password':
                perms, _ = state_store.user_perms(self.user or '')
                if 'manage_users' not in perms:
                    return self.reply(403, {'error': 'only an Admin can set passwords'})
                state_store.set_password(str(j.get('username', '')), str(j.get('password', '')), must_change=True)
                return self.reply(200, {'ok': True})
        except state_store.Refused as e:
            return self.reply(e.code, {'error': str(e)})
        return self.reply(404, {'error': 'not found'})

    def api_state(self, route, query):
        origin = self.headers.get('Origin')
        if origin and not same_origin(self, origin):
            return self.reply(403, {'error': 'cross-origin request refused'})
        try:
            if route == '/api/state' and self.command == 'GET':
                rev, st = state_store.load_all(masked=True)           # PAN / Aadhaar / bank masked for every browser
                return self.reply(200, {'rev': rev, 'state': st, 'encrypted': state_store.ENCRYPTED})
            if route == '/api/state/changes':
                since = int((urllib.parse.parse_qs(query).get('since') or ['0'])[0])
                rev, ch = state_store.changes_since(since, masked=True)
                return self.reply(200, {'rev': rev, 'changes': ch})
            if route == '/api/state/patch' and self.command == 'POST':
                j = self.body_json()
                if not self.user:
                    return self.reply(401, {'error': 'no user'})
                base = int(j.get('base') or 0)
                rev = state_store.apply_patch(self.user, j.get('ops') or [], base, self.client_address[0], test_mode=not PROD)
                _, ch = state_store.changes_since(base, exclude_rev=rev, masked=True)
                return self.reply(200, {'rev': rev, 'changes': ch})
        except state_store.Refused as e:
            return self.reply(e.code, {'error': str(e), **e.extra})
        return self.reply(404, {'error': 'not found'})

    def do_GET(self):
        sp = urllib.parse.urlsplit(self.path)
        if not self.gate(sp.path):
            return
        if sp.path == '/api/me':
            return self.api_auth(sp.path)
        if sp.path.startswith('/api/state'):
            return self.api_state(sp.path, sp.query)
        if sp.path == '/api/access-log':            # who saw full PAN / Aadhaar / bank values, and why
            perms, u = state_store.user_perms(self.user)
            if not ({'manage_users', 'approve'} & perms or (u or {}).get('role') in ('Admin', 'Finance Controller')):
                return self.reply(403, {'error': 'your role cannot see the access log'})
            return self.reply(200, {'entries': state_store.access_log(), 'chain': state_store.verify_access_log()})
        if sp.path in ('/master_data.js', '/docfields_data.js'):   # generated data files: served masked
            data = privacy.masked_static(os.path.join(ROOT, 'frontend', 'prototype', sp.path[1:]))
            self.send_response(200)
            self.send_header('Content-Type', 'text/javascript; charset=utf-8')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        if sp.path == '/api/audit/verify':          # tamper-evident change log: recompute the hash chain
            return self.reply(200, state_store.verify_chain())
        if sp.path == '/' and PROD and not self.user:
            return self.gate('/index.html')
        m = re.fullmatch(r'/api/thumb/([0-9a-f]{64})/(\d{1,3})', urllib.parse.urlsplit(self.path).path)
        if m:
            f = os.path.join(PAGE_CACHE, m.group(1), 'p%d.jpg' % int(m.group(2)))
            if not os.path.isfile(f):
                return self.reply(404, {'error': 'thumbnail not found'})
            data = open(f, 'rb').read()
            self.send_response(200)
            self.send_header('Content-Type', 'image/jpeg')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        return super().do_GET()

    def do_POST(self):
        route = urllib.parse.urlsplit(self.path).path
        if not self.gate(route):
            return
        if route in ('/api/login', '/api/logout', '/api/password', '/api/admin/password'):
            return self.api_auth(route)
        if route.startswith('/api/state'):
            return self.api_state(route, urllib.parse.urlsplit(self.path).query)
        if route == '/api/lookup':                      # search by a full number: fingerprints back, number not logged
            origin = self.headers.get('Origin')
            if origin and not same_origin(self, origin):
                return self.reply(403, {'error': 'cross-origin request refused'})
            if not self.user:
                return self.reply(401, {'error': 'sign in first'})
            try:
                return self.reply(200, state_store.lookup_full_id(self.user, self.client_address[0], (self.body_json() or {}).get('v')))
            except state_store.Refused as e:
                return self.reply(e.code, {'error': str(e)})
        if route in ('/api/sensitive/grant', '/api/sensitive/doctor'):   # full PAN / Aadhaar / bank: a server-held window, one doctor at a time
            origin = self.headers.get('Origin')
            if origin and not same_origin(self, origin):
                return self.reply(403, {'error': 'cross-origin request refused'})
            if not self.user:
                return self.reply(401, {'error': 'sign in first'})
            try:
                j = self.body_json() or {}
                if route == '/api/sensitive/grant':
                    return self.reply(200, state_store.grant_full_view(self.user, self.client_address[0], j.get('reason')))
                return self.reply(200, state_store.full_view_doctor(self.user, self.client_address[0], j.get('token'), j.get('id')))
            except state_store.Refused as e:
                return self.reply(e.code, {'error': str(e)})
        if PROD and not self.user:
            return self.reply(401, {'error': 'sign in first'})
        if route in ('/api/pagecount', '/api/pages', '/api/split'):
            origin = self.headers.get('Origin')
            if origin and not same_origin(self, origin):
                return self.reply(403, {'error': 'cross-origin request refused'})
            size = int(self.headers.get('Content-Length') or 0)
            body = self.rfile.read(min(size, 1 << 20)) if size else b''
            try:
                return getattr(self, 'api_' + route.rsplit('/', 1)[1])(body)
            except Exception as e:   # noqa: BLE001
                return self.reply(500, {'error': str(e)})
        if route == '/api/extract':
            return self.extract()
        if route == '/api/pending/decide':
            return self.pending_decide()
        if urllib.parse.urlsplit(self.path).path != '/api/upload':
            return self.reply(404, {'error': 'not found'})
        # same-origin only (blocks other web pages from posting files here)
        origin = self.headers.get('Origin')
        if origin and not same_origin(self, origin):
            return self.reply(403, {'error': 'cross-origin upload refused'})
        h = lambda k: urllib.parse.unquote(self.headers.get(k, '')).strip()
        folder, new_folder, doc_type, name = h('X-Folder'), h('X-New-Folder'), h('X-Doc-Type'), os.path.basename(h('X-File-Name'))
        size = int(self.headers.get('Content-Length') or 0)
        ext = name.rsplit('.', 1)[-1].lower() if '.' in name else ''
        err = ('file too large' if size > MAX_BYTES else 'empty file' if size <= 0 else f'.{ext} files are not allowed' if ext not in ALLOWED_EXT
               else 'document type missing' if not doc_type or BAD.search(doc_type.replace('/', '')) else None)
        target = folder or new_folder
        if not err and (not target or BAD.search(target) or target.startswith(('_', '.')) or ' - ' not in target):
            err = 'bad doctor folder name'
        if not err and folder and not os.path.isdir(lp(os.path.join(FILES, folder))):
            err = 'doctor folder not found'
        if err:
            self.rfile.read(min(size, MAX_BYTES + 1)) if size > 0 else None
            return self.reply(400, {'error': err})
        data = self.rfile.read(size)
        sha = hashlib.sha256(data).hexdigest()
        now = datetime.datetime.now()
        safe_type = re.sub(r'\s+', ' ', BAD.sub(' ', doc_type.replace('/', '-'))).strip()
        safe_name = re.sub(r'\s+', ' ', BAD.sub('_', name)).strip() or 'document.' + ext
        phone = h('X-Source').lower() == 'phone'
        rel_dir = os.path.join(target, PENDING_DIR if phone else 'Uploaded')
        fname = f"{now:%Y-%m-%d %H%M%S} {safe_type} - {safe_name}"
        with LOCK:
            os.makedirs(lp(os.path.join(FILES, rel_dir)), exist_ok=True)
            full = os.path.join(FILES, rel_dir, fname)
            with open(lp(full), 'xb') as fh:          # 'x' = never overwrite an existing file
                fh.write(data)
            rel = (rel_dir + os.sep + fname).replace(os.sep, '/')
            new = not os.path.exists(MANIFEST)
            os.makedirs(os.path.dirname(MANIFEST), exist_ok=True)
            with open(MANIFEST, 'a', newline='', encoding='utf-8-sig' if new else 'utf-8') as fh:
                w = csv.writer(fh)
                if new:
                    w.writerow(['rel_path', 'doctor_id', 'doc_type', 'original_name', 'uploaded_by', 'uploaded_at', 'sha256', 'size', 'valid_until', 'remark'])
                remark = h('X-Remark')
                if phone:
                    remark = 'PENDING APPROVAL (phone photo)' + (' · ' + remark if remark else '')
                w.writerow([rel, h('X-Doctor-Id'), doc_type, name, self.user or h('X-User'), now.isoformat(timespec='seconds'), sha, size, h('X-Expiry'), remark])
        self.reply(200, {'path': rel, 'folder': target, 'sha': sha, 'size': size, 'at': now.strftime('%Y-%m-%d %H:%M'), 'pending': phone})


def _extract(self):
    origin = self.headers.get('Origin')
    if origin and not same_origin(self, origin):
        return self.reply(403, {'error': 'cross-origin request refused'})
    size = int(self.headers.get('Content-Length') or 0)
    rel = urllib.parse.unquote(self.headers.get('X-Path', '')).strip()
    if rel:
        if size:
            self.rfile.read(min(size, MAX_BYTES))
        full = os.path.abspath(os.path.join(FILES, *[p for p in rel.replace('\\', '/').split('/') if p not in ('', '.', '..')]))
        if os.path.commonpath([full, FILES]) != FILES or not os.path.isfile(lp(full)):
            return self.reply(404, {'error': 'file not found'})
        ext = full.rsplit('.', 1)[-1].lower()
        if ext not in OCR_EXT:
            return self.reply(200, {'ok': False, 'error': f'.{ext} files cannot be read automatically'})
        return self.reply(200, extract_text(full))
    # a file kept in the browser only: sent as the body, read from a temporary copy, then deleted
    name = os.path.basename(urllib.parse.unquote(self.headers.get('X-File-Name', 'document')))
    ext = name.rsplit('.', 1)[-1].lower() if '.' in name else ''
    if not size or size > MAX_BYTES or ext not in OCR_EXT:
        if size:
            self.rfile.read(min(size, MAX_BYTES + 1))
        return self.reply(400, {'error': 'send a pdf / image / docx up to 25 MB'})
    data = self.rfile.read(size)
    fd, tmp = tempfile.mkstemp(suffix='.' + ext)
    try:
        with os.fdopen(fd, 'wb') as fh:
            fh.write(data)
        return self.reply(200, extract_text(tmp))
    finally:
        try:
            os.remove(tmp)
        except OSError:
            pass


Handler.extract = _extract


def _pending_decide(self):
    origin = self.headers.get('Origin')
    if origin and not same_origin(self, origin):
        return self.reply(403, {'error': 'cross-origin request refused'})
    if not self.user:
        return self.reply(401, {'error': 'sign in first'})
    perms, _ = state_store.user_perms(self.user)
    if 'approve' not in perms:
        return self.reply(403, {'error': 'only a checker can approve or reject'})
    size = int(self.headers.get('Content-Length') or 0)
    try:
        j = json.loads(self.rfile.read(min(size, 1 << 16)) or b'{}')
    except ValueError:
        return self.reply(400, {'error': 'bad request'})
    try:
        new_rel = decide_pending(str(j.get('path', '')), str(j.get('verdict', '')), self.user)
    except (ValueError, FileNotFoundError) as e:
        return self.reply(400, {'error': str(e)})
    self.reply(200, {'path': new_rel})


Handler.pending_decide = _pending_decide


def _pdf_arg(self):
    rel = urllib.parse.unquote(self.headers.get('X-Path', '')).strip()
    full = in_files(rel) if rel else None
    if not full or not full.lower().endswith('.pdf'):
        self.reply(404, {'error': 'PDF not found in Doctors Master'})
        return None
    return full


def _api_pagecount(self, body):
    full = _pdf_arg(self)
    if full:
        self.reply(200, {'pages': pdf_split.quick_page_count(full)})


def _api_pages(self, body):
    full = _pdf_arg(self)
    if not full:
        return
    sha = file_sha(full)
    d = os.path.join(PAGE_CACHE, sha)
    meta = os.path.join(d, 'pages.json')
    if os.path.exists(meta):
        total = json.load(open(meta))['total']
    else:
        with OCR_LOCK:
            total, _ = pdf_split.render(full, d, pdf_split.THUMB_WIDTH)
        json.dump({'total': total}, open(meta, 'w'))
    self.reply(200, {'ok': True, 'sha': sha, 'total': total, 'thumbs': ['/api/thumb/%s/%d' % (sha, n) for n in range(1, total + 1)]})


def _api_split(self, body):
    req = json.loads(body.decode('utf-8'))
    full = in_files(req.get('path') or '')
    if not full or not full.lower().endswith('.pdf'):
        return self.reply(404, {'error': 'PDF not found in Doctors Master'})
    folder = (req.get('folder') or '').strip()
    if not folder or BAD.search(folder) or folder.startswith(('_', '.')) or not os.path.isdir(lp(os.path.join(FILES, folder))):
        return self.reply(400, {'error': 'doctor folder not found'})
    parts = req.get('parts') or []
    if not parts or len(parts) > 60:
        return self.reply(400, {'error': 'nothing to split'})
    for p in parts:
        t = str(p.get('type') or '')
        if not t or BAD.search(t.replace('/', '')) or not p.get('pages') or not all(isinstance(n, int) and n >= 1 for n in p['pages']):
            return self.reply(400, {'error': 'bad part: %r' % p})
    want = sorted({n for p in parts for n in p['pages']})
    tmp = tempfile.mkdtemp(prefix='split_')
    out = []
    try:
        with OCR_LOCK:
            total, jpgs = pdf_split.render(full, tmp, pdf_split.FULL_WIDTH, want)
        if any(n > total for n in want):
            return self.reply(400, {'error': 'the PDF has only %d pages' % total})
        base = os.path.splitext(os.path.basename(full))[0]
        base = re.sub(r'^\d{4}-\d{2}-\d{2} \d{6} [^-]+ - ', '', base)   # drop an earlier upload prefix
        now = datetime.datetime.now()
        rel_dir = os.path.join(folder, 'Uploaded')
        os.makedirs(lp(os.path.join(FILES, rel_dir)), exist_ok=True)
        src_rel = os.path.relpath(full, FILES).replace(os.sep, '/')
        for p in parts:
            pg = p['pages']
            label = 'p' + '-'.join(str(n) for n in pg) if len(pg) <= 3 else 'p%d-%d' % (pg[0], pg[-1])
            data = pdf_split.jpegs_to_pdf([open(jpgs[n], 'rb').read() for n in pg], '%s - %s (%s)' % (p['type'], base, label))
            safe_type = re.sub(r'\s+', ' ', BAD.sub(' ', p['type'].replace('/', '-'))).strip()
            name = '%s (%s).pdf' % (re.sub(r'\s+', ' ', BAD.sub('_', base)).strip(), label)
            fname = '%s %s - %s' % (now.strftime('%Y-%m-%d %H%M%S'), safe_type, name)
            with LOCK:
                full_out = os.path.join(FILES, rel_dir, fname)
                with open(lp(full_out), 'xb') as fh:       # never overwrite
                    fh.write(data)
                sha = hashlib.sha256(data).hexdigest()
                rel = (rel_dir + os.sep + fname).replace(os.sep, '/')
                manifest_row(rel, req.get('doctorId', ''), p['type'], name, self.user or req.get('user', ''), now, sha, len(data),
                             'Split from %s, page %s' % (src_rel, ', '.join(map(str, pg))))
            out.append({'type': p['type'], 'pages': pg, 'path': rel, 'name': name, 'sha': sha, 'size': len(data), 'at': now.strftime('%Y-%m-%d %H:%M')})
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    self.reply(200, {'ok': True, 'files': out})


Handler.api_pagecount = _api_pagecount
Handler.api_pages = _api_pages
Handler.api_split = _api_split

BACKUP_DIR = os.path.join(ROOT, 'database', 'backups')
BACKUP_KEEP = int(CFG.get('backup_keep_days', 30))


def backup_loop():
    """Daily copy of the shared app data (app_state.db, still encrypted) into database\\backups, keeping BACKUP_KEEP days."""
    import sqlite3, time
    while True:
        try:
            os.makedirs(BACKUP_DIR, exist_ok=True)
            dst = os.path.join(BACKUP_DIR, 'app_state_%s.db' % datetime.date.today().isoformat())
            if os.path.exists(state_store.DB) and not os.path.exists(dst):
                src = sqlite3.connect(state_store.DB)
                out = sqlite3.connect(dst)
                src.backup(out)
                out.close()
                src.close()
                print('backup written:', dst, flush=True)
            old = sorted(f for f in os.listdir(BACKUP_DIR) if f.startswith('app_state_') and f.endswith('.db'))
            # daily copies for BACKUP_KEEP days; the first copy of each month is kept for 8 years (records retention)
            month_first = {}
            for f in old:
                month_first.setdefault(f[10:17], f)
            keep_monthly = set(sorted(month_first.values())[-96:])
            for f in old[:-BACKUP_KEEP]:
                if f not in keep_monthly:
                    os.remove(os.path.join(BACKUP_DIR, f))
        except Exception as e:   # noqa: BLE001
            print('backup failed:', e, flush=True)
        time.sleep(3600)


def set_password_cli(username):
    import getpass
    pw = getpass.getpass('New password for %s: ' % username)
    if pw != getpass.getpass('Again: '):
        sys.exit('passwords differ')
    state_store.set_password(username, pw, must_change=False)
    print('password set for', username)


if __name__ == '__main__':
    if '--set-password' in sys.argv:
        set_password_cli(sys.argv[sys.argv.index('--set-password') + 1])
        sys.exit(0)
    print('aadhaar vault: %d records moved' % state_store.migrate_privacy(), flush=True)
    print('audit chain: %d existing records linked' % state_store.ensure_chain(), flush=True)
    srv = http.server.ThreadingHTTPServer((CFG['host'], PORT), Handler)
    threading.Thread(target=backup_loop, daemon=True).start()
    scheme = 'http'
    if CFG.get('certfile'):
        import ssl
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(CFG['certfile'], CFG.get('keyfile') or None)
        srv.socket = ctx.wrap_socket(srv.socket, server_side=True)
        scheme = 'https'
    print(f'Doctor Master app ({CFG["mode"]} mode): {scheme}://{"127.0.0.1" if CFG["host"] in ("127.0.0.1", "0.0.0.0") else CFG["host"]}:{PORT}/'
          + ('  - open to the hospital network' if CFG['host'] == '0.0.0.0' else '  - this PC only'))
    if not state_store.ENCRYPTED:
        print('WARNING: not on Windows - saved data is NOT encrypted at rest')
    if PROD and not any(state_store.has_password(u) for u in state_store.users(state_store.con())):
        print('No passwords set yet: run  python tools\\serve.py --set-password <admin user name>')
    srv.serve_forever()
