/* ---------- Shared data on the server (tools/serve.py + tools/state_store.py) ----------
   The app state S lives on the server; every save sends only what changed - record by record, and field by field inside
   a record - so several users can work at the same time. Changes by others are fetched every 15 seconds.
   If the server refuses a change (a rule such as maker-checker), the reason is shown and the server's copy is reloaded,
   so the screen never shows something that was not saved. The browser keeps nothing when the server is used
   (personal data stays encrypted on the server). Without the server (file:// or old start-up) the app falls back to
   this browser's storage as before. */
const SYNC = (() => {
  const S0 = { on: false, mode: 'local', user: null, mustChange: false, rev: 0, initial: null, error: null };
  if (!location.protocol.startsWith('http') || typeof REAL === 'undefined' || !REAL) return S0;
  const getJson = url => { const x = new XMLHttpRequest(); x.open('GET', url, false); x.send(); if (x.status === 401) { location.href = '/login.html'; throw new Error('sign in'); } if (x.status !== 200) throw new Error(url + ' ' + x.status); return JSON.parse(x.responseText); };
  let me = null;
  try {
    me = getJson('/api/me');
    // production: never run without the server's data - no "this browser only" fallback, no user switcher
    if (me.mode === 'production' && (!me.user || me.mustChange)) { location.replace('/login.html' + (me.user ? '#change' : '')); throw new Error('sign in'); }
    const st = getJson('/api/state');
    return { ...S0, on: true, mode: me.mode, user: me.user, mustChange: !!me.mustChange, rev: st.rev, initial: st.rev ? st.state : null, encrypted: st.encrypted };
  } catch (e) {
    if (me && me.mode === 'production') {
      document.documentElement.innerHTML = '<body style="font:15px system-ui;padding:40px;color:#334155"><h2>Doctor Master is not available</h2><p>The server data could not be loaded (' + String(e.message || e).replace(/[<>&]/g, '') + '). Nothing is shown or saved without it. Try again in a minute, or contact the Admin.</p><p><a href="/">Try again</a> · <a href="/login.html">Sign in</a></p></body>';
      throw e;   // stop the app scripts
    }
    console.warn('server state not available - using this browser only', e); return { ...S0, error: String(e) };
  }
})();

(() => {
  if (!SYNC.on) return;
  const NEWEST = new Set(['audit', 'approvals', 'imports', 'merges', 'outbox']);
  const LOCAL_ONLY = new Set(['session']);
  const hash = s => { let h1 = 0xdeadbeef, h2 = 0x41c6ce57; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); } h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909); h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909); return 'h' + (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36); };
  const byId = arr => arr.length && arr.every(x => x && typeof x === 'object' && 'id' in x);
  /* identical entries (same second, same text) are kept apart: key = content hash + occurrence, counted from the oldest */
  const hashKeys = (coll, arr) => { const seen = {}, out = [], list = NEWEST.has(coll) ? [...arr].reverse() : arr;
    list.forEach(x => { const j = JSON.stringify(x), h = hash(j), n = seen[h] = (seen[h] || 0) + 1; out.push([n > 1 ? h + '~' + n : h, j]); });
    return NEWEST.has(coll) ? out.reverse() : out; };
  const KIND = {};          // coll -> 'id' | 'hash' | 'obj' ; scalars live in coll '_'
  const kindOf = (k, v) => KIND[k] || (KIND[k] = Array.isArray(v) ? (k === 'audit' || k === 'notDup' || (v.length && !byId(v)) ? 'hash' : 'id') : v && typeof v === 'object' ? 'obj' : 'scalar');
  const fileVal = vs => { const o = Object.fromEntries(Object.entries(vs || {}).map(([t, l]) => [t, (l || []).filter(x => !x.folder)]).filter(([, l]) => l.length)); return Object.keys(o).length ? o : undefined; };

  /* S -> { coll: Map(key -> json string) } */
  function flatten(S) {
    const out = {};
    for (const [k, v] of Object.entries(S)) {
      if (LOCAL_ONLY.has(k) || v === undefined) continue;
      const kind = kindOf(k, v), m = new Map();
      if (kind === 'scalar') { (out._ || (out._ = new Map())).set(k, JSON.stringify(v)); continue; }
      if (kind === 'id') v.forEach(x => m.set(String(x.id), JSON.stringify(x)));
      else if (kind === 'hash') hashKeys(k, v).forEach(([key, j]) => m.set(key, j));
      else Object.entries(v).forEach(([kk, vv]) => { const val = k === 'files' ? fileVal(vv) : vv; if (val !== undefined) m.set(kk, JSON.stringify(val)); });
      out[k] = m;
    }
    return out;
  }
  /* server state { coll: [{k, v}] } -> S-shaped object */
  function assemble(st) {
    const j = {};
    for (const [coll, rows] of Object.entries(st)) {
      if (coll === '_') { rows.forEach(r => j[r.k] = r.v); continue; }
      const arr = rows.every(r => r.v && typeof r.v === 'object' && !Array.isArray(r.v) && 'id' in r.v && String(r.v.id) === r.k) || /^h/.test((rows[0] || {}).k || '') && (coll === 'audit' || coll === 'notDup');
      j[coll] = arr || ['doctors', 'approvals', 'imports', 'merges', 'outbox', 'users', 'audit', 'notDup'].includes(coll) ? rows.map(r => r.v) : Object.fromEntries(rows.map(r => [r.k, r.v]));
    }
    ['doctors', 'approvals', 'imports', 'merges', 'outbox', 'users', 'audit', 'notDup'].forEach(k => { if (!Array.isArray(j[k])) j[k] = Object.values(j[k] || {}); });
    ['files', 'monthly', 'reclass', 'track', 'sync'].forEach(k => { if (!j[k] || Array.isArray(j[k])) j[k] = {}; });
    if (!j.seq || Array.isArray(j.seq)) j.seq = { cr: 1, imp: 1, doc: 1 };
    if (!j.msg || Array.isArray(j.msg)) j.msg = { mode: 'demo', publicUrl: '' };
    if (!j.v) j.v = 2;
    return j;
  }
  SYNC.assemble = assemble;
  // baseline = what the server holds, taken BEFORE the app adjusts the loaded data (those adjustments must be saved too)
  let snap = SYNC.initial ? flatten(assemble(JSON.parse(JSON.stringify(SYNC.initial)))) : {}, timer = null, busy = false, again = false, poller = null;

  function diff() {
    const cur = flatten(S), ops = [];
    for (const [coll, m] of Object.entries(cur)) {
      const old = snap[coll] || new Map(), kind = coll === '_' ? 'scalar' : KIND[coll];
      let entries = [...m.entries()];
      if (NEWEST.has(coll)) entries = entries.reverse();        // oldest new item first -> keeps newest-first order on the server
      for (const [k, j] of entries) {
        const o = old.get(k);
        if (o === j) continue;
        if (o !== undefined && kind !== 'hash') {
          const a = JSON.parse(o), b = JSON.parse(j);
          if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
            const v = {}, unset = [];
            Object.keys(b).forEach(f => { if (JSON.stringify(a[f]) !== JSON.stringify(b[f])) v[f] = b[f]; });
            Object.keys(a).forEach(f => { if (!(f in b)) unset.push(f); });
            ops.push({ c: coll, k, op: 'merge', v, unset, j });
            continue;
          }
        }
        ops.push({ c: coll, k, op: 'set', v: JSON.parse(j), new: o === undefined ? 1 : 0, j });
      }
      if (kind !== 'hash' || coll !== 'audit') for (const k of old.keys()) if (!m.has(k)) ops.push({ c: coll, k, op: 'del' });
    }
    for (const coll of Object.keys(snap)) if (!cur[coll] && coll !== 'audit') for (const k of snap[coll].keys()) ops.push({ c: coll, k, op: 'del' });
    return ops;
  }
  function note(msg, bad) {
    if (bad) SYNC.failed = msg; else if (msg === 'Saved') SYNC.failed = null;
    let el = document.getElementById('syncnote');
    if (!el) { el = document.createElement('div'); el.id = 'syncnote'; el.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:99;padding:7px 12px;border-radius:8px;font-size:12.5px;box-shadow:0 2px 10px rgba(0,0,0,.15)'; document.body.appendChild(el); }
    el.style.background = bad ? '#fef2f2' : '#f0fdf4'; el.style.color = bad ? '#991b1b' : '#166534'; el.style.border = '1px solid ' + (bad ? '#fecaca' : '#bbf7d0');
    el.textContent = msg; el.style.display = msg ? 'block' : 'none';
  }
  function applyIncoming(changes) {
    if (!changes || !changes.length) return false;
    let files = false;
    changes.forEach(ch => {
      const { c: coll, k } = ch;
      if (coll === '_') { if (!LOCAL_ONLY.has(k)) S[k] = ch.v; }
      else {
        const kind = kindOf(coll, S[coll] ?? (ch.v && typeof ch.v === 'object' && 'id' in ch.v ? [] : {}));
        if (kind === 'id' || kind === 'hash') {
          const arr = S[coll] || (S[coll] = []), keys = kind === 'id' ? null : hashKeys(coll, arr).map(e => e[0]);
          const i = kind === 'id' ? arr.findIndex(x => String(x.id) === k) : keys.indexOf(k);
          if (ch.del) { if (i >= 0) arr.splice(i, 1); }
          else if (i >= 0) arr[i] = ch.v; else if (NEWEST.has(coll)) arr.unshift(ch.v); else arr.push(ch.v);
        } else {
          const obj = S[coll] || (S[coll] = {});
          if (coll === 'files') { files = true; if (ch.del) delete obj[k]; else obj[k] = ch.v; }
          else if (ch.del) delete obj[k]; else obj[k] = ch.v;
        }
      }
      const m = snap[coll] || (snap[coll] = new Map());
      if (ch.del) m.delete(k); else m.set(k, JSON.stringify(ch.v));
    });
    if (files && typeof attachFolderFiles === 'function') attachFolderFiles();
    return true;
  }
  function redraw() { try { if (typeof rerender === 'function' && document.getElementById('view') && document.getElementById('view').innerHTML) rerender(); } catch (e) { console.error(e); } }

  async function push() {
    if (busy) { again = true; return; }
    const ops = diff(); if (!ops.length) return;
    busy = true; note('Saving…'); let redrawNeeded = false;
    try {
      const body = JSON.stringify({ base: SYNC.rev, ops: ops.map(({ j, ...o }) => o) });
      const r = await fetch('/api/state/patch', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-User': encodeURIComponent((typeof me === 'function' && me().username) || '') }, body });
      const res = await r.json().catch(() => ({}));
      if (r.status === 401) { location.href = '/login.html'; return; }
      if (r.status === 409 && res.coll) { busy = false; return renumber(res.coll, res.key); }
      if (!r.ok) {
        note('Not saved: ' + (res.error || r.status), true); SYNC.failedOps = ops.length;
        modal('This change was not saved', `<div class="note warn">${esc(res.error || 'The server refused the change.')}</div><div class="hint mt">The screen will now reload the saved data from the server.</div>`, [{ t: 'Reload', pri: 1, fn: () => location.reload() }]);
        return;
      }
      ops.forEach(o => { const m = snap[o.c] || (snap[o.c] = new Map()); if (o.op === 'del') m.delete(o.k); else m.set(o.k, o.j); });
      SYNC.rev = res.rev;
      // a full PAN / Aadhaar / bank number typed on this screen is masked again once the server has it
      if (typeof maskRec === 'function') ops.forEach(o => {
        if (o.op === 'del' || !['doctors', 'approvals'].includes(o.c)) return;
        const rec = (S[o.c] || []).find(x => x.id === o.k); if (!rec || !maskRec(o.c, rec)) return;
        const a = JSON.parse(o.j); maskRec(o.c, a); if (JSON.stringify(a) === JSON.stringify(rec)) snap[o.c].set(o.k, JSON.stringify(rec));
        redrawNeeded = true;
      });
      if (applyIncoming(res.changes) || redrawNeeded) redraw();
      SYNC.lastSavedAt = new Date().toISOString(); SYNC.failedOps = 0;
      note('Saved'); setTimeout(() => note(''), 1500);
    } catch (e) {
      SYNC.failedOps = ops.length;
      note('Server not reachable — your change is kept on screen and will be saved when it is back', true);
      setTimeout(schedule, 10000);
    } finally { busy = false; if (again) { again = false; schedule(); } }
  }
  /* someone else created the same request number at the same time: take the next free number and save again */
  async function renumber(coll, key) {
    await poll(true);
    const arr = S[coll] || [], item = arr.find(x => String(x.id) === key && !(snap[coll] && snap[coll].get(key) === JSON.stringify(x)));
    const pre = key.replace(/\d+$/, ''), max = Math.max(0, ...arr.map(x => +(String(x.id).match(/(\d+)$/) || [0, 0])[1]));
    const seqKey = { 'CR-': 'cr', 'IMP-': 'imp' }[pre];
    if (item) { item.id = pre + String(max + 1).padStart(4, '0'); if (seqKey && S.seq) S.seq[seqKey] = max + 2; }
    toast(`${key} was taken by another user at the same moment — saved as ${item ? item.id : 'a new number'}`);
    schedule(); redraw();
  }
  async function poll(force) {
    if (!force && (busy || timer)) return;
    try {
      const r = await fetch('/api/state/changes?since=' + SYNC.rev); if (r.status === 401) { location.href = '/login.html'; return; }
      const res = await r.json(); if (!r.ok) return;
      SYNC.rev = res.rev;
      if (applyIncoming(res.changes)) { redraw(); note('Updated with changes by other users'); setTimeout(() => note(''), 2000); }
    } catch (e) { /* offline: try again next time */ }
  }
  function schedule() { clearTimeout(timer); timer = setTimeout(() => { timer = null; push(); }, 400); }
  SYNC.start = S => {
    schedule();          // first run: everything in this browser goes to the (empty) server; later: any adjustments made on loading
    poller = setInterval(() => poll(false), 15000);
    window.addEventListener('beforeunload', e => { if (timer || busy) { e.preventDefault(); e.returnValue = ''; } });
  };
  SYNC.save = schedule;
  SYNC.flush = push;
})();
