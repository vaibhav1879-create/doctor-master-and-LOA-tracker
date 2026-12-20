'use strict';
/* =====================================================================
   app.js — Doctor Master & LOA Tracker, UI prototype v0.2
   State is kept in this browser (localStorage + IndexedDB for files).
   ===================================================================== */
const KEY = REAL ? 'gh-dms-real-v1' : 'cdkd-dms-v2';
let S = loadState();
attachFolderFiles();
if (SYNC.on) { S.session = localStorage.getItem('dms-session') || S.session; SYNC.start(S); }
let PERIOD = CUR_YM;
let cur = 'home';

function loadState() {
  try {
    if (SYNC.initial) try { localStorage.removeItem(KEY); } catch (e) { /* nothing kept in this browser */ }   // server mode: no copy of the data on this PC
    const j = SYNC.initial ? SYNC.assemble(SYNC.initial) : JSON.parse(localStorage.getItem(KEY));   // shared data on the server, else this browser
    if (j && j.v === 2) { // migrate older saved data
      j.outbox = j.outbox || []; j.msg = j.msg || { mode: 'demo', publicUrl: '' };
      j.doctors.forEach(d => { if (!('whatsapp' in d)) d.whatsapp = null; d.verify = d.verify || {}; });
      j.reclass = j.reclass || {}; j.merges = j.merges || []; j.notDup = j.notDup || [];
      j.doctors.forEach(d => { if (!('title' in d) || /^\s*(dr\.?|prof\.?|doctor)\s/i.test(d.name || '')) Object.assign(d, splitTitle(d.name, d.title)); });   // "Dr." moved to the Title column
      if (REAL && j.real !== MD.builtAt) {   // database rebuilt: add new doctors, refresh folder-derived fields that nobody edited
        const have = new Set(j.doctors.map(d => d.id));
        MD.doctors.forEach(m => {
          const fresh = doctorFromMaster(m), d = j.doctors.find(x => x.id === m.id);
          if (!d) { j.doctors.push(fresh); return; }
          ['folder', 'specAll', 'qualSource', 'loaHint', 'loaHintFile', 'dup', 'masterName', 'matchNote', 'noFolder', 'groupCode', 'loaNote', 'payoutStatus', 'mmcCouncil'].forEach(k => d[k] = fresh[k]);
          d.src = d.src || {};
          // imported values fill only fields nobody has entered or edited in the app
          const edited = new Set(j.audit.filter(a => a.doc === d.drCode || a.doc === d.id).map(a => a.field));
          // controlled fields (bank, PAN, codes, LOA) never change on a rebuild: a different value becomes an approval request
          const req = [], put = (k, v) => { if (SENSITIVE.includes(k) && !sameMasked(d[k], v)) { req.push({ key: k, old: d[k] ?? null, neu: v ?? null }); return false; } d[k] = v; return true; };
          [...new Set(['qual', 'ugDegree', 'pgDegree', 'superSpec', 'fellowships', 'cvInstitutions', 'resumeDate', ...Object.values(IMPORT_MAP), 'indemnity'])].forEach(k => {
            if (edited.has((COL[k] || {}).label)) return;   // a user entered / corrected it in the app: keep theirs
            if (d.src[k] && !(d.dv && d.dv[k] && d.dv[k].st === 'match')) { if (put(k, fresh[k] ?? null)) { if (fresh.src[k]) d.src[k] = fresh.src[k]; else delete d.src[k]; } return; }   // came from the import: take the rebuilt value
            if ((d[k] == null || d[k] === '' || (k === 'loa' && !d.end)) && fresh[k] != null && fresh[k] !== '') { if (put(k, fresh[k]) && fresh.src[k]) d.src[k] = fresh.src[k]; }
          });
          if (String(d.bank || '').includes('•') && fresh.bank && String(fresh.bank).slice(-4) === String(d.bank).slice(-4) && put('bank', fresh.bank)) d.src.bank = fresh.src.bank;   // full account number now kept in the master
          const busy = new Set(j.approvals.filter(a => a.status === 'Pending' && a.docId === d.id).flatMap(a => (a.changes || []).map(c => c.key)));
          const ask = req.filter(c => !busy.has(c.key));
          if (ask.length) {
            const id = 'CR-' + String(j.seq.cr++).padStart(4, '0');
            j.approvals.unshift({ id, kind: 'edit', title: 'Controlled values from the rebuilt MASTER sheet', docId: d.id, by: 'MASTER sheet import', at: stamp(), reason: 'Database rebuilt ' + MD.builtAt.replace('T', ' ') + ': the MASTER sheet / folder now shows these values. Check against the documents before approving.', status: 'Pending', changes: ask });
            j.audit.unshift({ at: stamp(), user: 'system', role: 'System', act: 'REQUEST', doc: d.drCode || d.id, field: ask.map(c => (COL[c.key] || {}).label || c.key).join(', '), o: '', n: id + ' sent for approval', reason: 'From the rebuilt MASTER sheet' });
          }
          (fresh.remarks || '').split(' · ').forEach(part => { if (part && !(d.remarks || '').includes(part)) d.remarks = [d.remarks, part].filter(Boolean).join(' · '); });
          ['payeeId', 'teamSize'].forEach(k => d[k] = fresh[k]);
        });
        j.monthly = holdMonthly(j.monthly);
        // records that the rebuilt database no longer has (e.g. a MASTER-only row that got a new ID) and nobody has worked on
        const live = new Set(MD.doctors.map(m => m.id));
        j.doctors = j.doctors.filter(d => live.has(d.id) || !d.noFolder || j.audit.some(a => a.doc && a.doc === d.id && a.user !== 'system') || Object.keys((j.files || {})[d.id] || {}).length);
        j.audit.unshift({ at: stamp(), user: 'system', role: 'System', act: 'IMPORT', doc: '', field: 'Doctors Master folder', o: j.real || '', n: MD.doctors.length + ' doctors', reason: 'Database rebuilt ' + MD.builtAt.replace('T', ' ') + ' — ' + (MD.doctors.length - have.size) + ' new' });
        j.real = MD.builtAt;
      }
      return j;
    }
  } catch (e) { /* fall through */ }
  return REAL ? realState() : seedState();
}
/* files found in the Doctors Master folder are re-read from master_data.js on every load; only uploads are saved */
function attachFolderFiles() {
  if (!REAL) return;
  const ff = folderFiles(S.reclass);
  // folder files of a merged duplicate belong to the retained doctor
  (S.merges || []).filter(m => !m.undone).forEach(m => { const src = ff[m.dup] || {}, dst = ff[m.keep] = ff[m.keep] || {}; Object.entries(src).forEach(([t, vs]) => dst[t] = [...(dst[t] || []), ...vs.map(v => ({ ...v, remark: 'from duplicate ' + (m.dupCode || m.dup) }))]); delete ff[m.dup]; });
  S.doctors.forEach(d => {
    const own = S.files[d.id] || {}, m = {};
    const inDb = new Set(Object.values(ff[d.id] || {}).flat().map(v => v.path));
    Object.entries(own).forEach(([t, vs]) => { const up = vs.filter(v => !v.folder && !(v.path && inDb.has(v.path))); if (up.length) m[t] = up; });
    Object.entries(ff[d.id] || {}).forEach(([t, vs]) => { m[t] = [...vs, ...(m[t] || [])]; m[t].forEach((v, i) => v.v = i + 1); });
    S.files[d.id] = m;
    DOC_TYPES.forEach(t => d.docs[t] = (m[t] || []).some(v => !v.deleted));
  });
}
function save() {
  if (SYNC.on) return SYNC.save();   // the server keeps the data (sync.js)
  try {
    const json = JSON.stringify(S, (k, v) => k === 'files' && v && v === S.files
      ? Object.fromEntries(Object.entries(v).map(([id, m]) => [id, Object.fromEntries(Object.entries(m).map(([t, vs]) => [t, vs.filter(x => !x.folder)]).filter(([, vs]) => vs.length))]))
      : v);
    localStorage.setItem(KEY, json);
  } catch (e) { toast('Could not save in this browser: ' + e.message); }
}

const $ = s => document.querySelector(s);
const me = () => SYNC.mode === 'production'
  ? (S.users.find(u => u.username === SYNC.user && u.active) || { id: '-', name: SYNC.user || 'Unknown', username: SYNC.user, role: 'Viewer', perms: ['view'], scope: 'all', queue: 'none', docScope: [], active: true })
  : S.users.find(u => u.id === S.session) || S.users[0];
const can = p => me().active && me().perms.includes(p);
const docById = id => S.doctors.find(d => d.id === id);
const L = () => S.doctors.filter(d => d.rec !== 'Rejected' && d.rec !== 'Merged');
const nextCr = () => 'CR-' + String(S.seq.cr++).padStart(4, '0');
const nextImp = () => 'IMP-' + String(S.seq.imp++).padStart(4, '0');

/* ---------- IndexedDB store for uploaded files ---------- */
const idb = (() => {
  let p;
  const open = () => p || (p = new Promise((res, rej) => { const r = indexedDB.open('cdkd-dms-files', 1); r.onupgradeneeded = () => r.result.createObjectStore('files'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
  const run = async (mode, fn) => { const db = await open(); return new Promise((res, rej) => { const t = db.transaction('files', mode); const rq = fn(t.objectStore('files')); t.oncomplete = () => res(rq && rq.result); t.onerror = () => rej(t.error); }); };
  return { put: (k, v) => run('readwrite', s => s.put(v, k)), get: k => run('readonly', s => s.get(k)), clear: () => run('readwrite', s => s.clear()) };
})();
async function sha256(file) {
  if (!(window.crypto && crypto.subtle)) return 'unavailable';
  const h = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Text(s) {
  if (window.crypto && crypto.subtle) { const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join(''); }
  let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return 'x' + h;
}
const randToken = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
const randOtp = () => String(100000 + crypto.getRandomValues(new Uint32Array(1))[0] % 900000);

/* ---------- Excel .xlsx — minimal reader / writer, no external library ---------- */
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function zipStore(files) {
  const enc = new TextEncoder(), parts = [], central = []; let off = 0;
  files.forEach(f => {
    const name = enc.encode(f.name), data = enc.encode(f.data), crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(12, 0x21, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true);
    parts.push(new Uint8Array(lh.buffer), name, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(14, 0x21, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true); ch.setUint32(42, off, true);
    central.push(new Uint8Array(ch.buffer), name);
    off += 30 + name.length + data.length;
  });
  const cd = central.reduce((s, p) => s + p.length, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cd, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
function unzip(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(buf), dec = new TextDecoder(), out = {}; let e = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('this is not a valid .xlsx file');
  let p = dv.getUint32(e + 16, true);
  for (let k = 0, n = dv.getUint16(e + 10, true); k < n; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('the .xlsx file is damaged');
    const method = dv.getUint16(p + 10, true), size = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nl)), ds = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true);
    out[name] = { method, data: u8.subarray(ds, ds + size) };
    p += 46 + nl + xl + cl;
  }
  return out;
}
async function zipText(entry) {
  if (!entry) return null;
  if (entry.method === 0) return new TextDecoder().decode(entry.data);
  if (entry.method !== 8) throw new Error('unsupported compression inside the .xlsx');
  if (typeof DecompressionStream === 'undefined') throw new Error('this browser cannot open .xlsx — use current Edge or Chrome, or upload CSV');
  return new Response(new Blob([entry.data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
}
/* Returns [{line, cells}] for the sheet called MASTER (or the first sheet). line = Excel row number. */
async function readXlsx(file) {
  const z = unzip(await file.arrayBuffer());
  const P = s => new DOMParser().parseFromString(s, 'application/xml');
  const all = (doc, tag) => [...doc.getElementsByTagNameNS('*', tag)];
  const wbx = await zipText(z['xl/workbook.xml']); if (!wbx) throw new Error('workbook part missing — is this an Excel file?');
  const wb = P(wbx), rels = P(await zipText(z['xl/_rels/workbook.xml.rels']));
  const sheets = all(wb, 'sheet').map(s => ({ name: s.getAttribute('name'), rid: s.getAttribute('r:id') || s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') }));
  if (!sheets.length) throw new Error('no worksheets found');
  const sh0 = sheets.find(s => /^\s*master\s*$/i.test(s.name)) || sheets[0];
  const rel = all(rels, 'Relationship').find(r => r.getAttribute('Id') === sh0.rid);
  let target = rel.getAttribute('Target').replace(/^\//, ''); if (!target.startsWith('xl/')) target = 'xl/' + target;
  const ssx = await zipText(z['xl/sharedStrings.xml']);
  const ss = ssx ? all(P(ssx), 'si').map(si => all(si, 't').map(t => t.textContent).join('')) : [];
  const sh = P(await zipText(z[target]));
  const colIdx = ref => { let n = 0; for (const ch of ref.match(/^[A-Z]+/)[0]) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
  const out = [];
  all(sh, 'row').forEach((r, ri) => {
    const cells = [];
    all(r, 'c').forEach((c, ci) => {
      const ref = c.getAttribute('r'), i = ref ? colIdx(ref) : ci, t = c.getAttribute('t'), v = all(c, 'v')[0];
      let val = t === 's' ? (ss[+(v && v.textContent)] ?? '') : t === 'inlineStr' ? all(c, 't').map(x => x.textContent).join('') : t === 'b' ? (v && v.textContent === '1' ? 'Yes' : 'No') : (v ? v.textContent : '');
      if (!['s', 'inlineStr', 'str'].includes(t) && /^-?\d+(\.\d+)?(E[+-]?\d+)?$/i.test(val)) val = String(Number(val));
      cells[i] = val;
    });
    out.push({ line: +r.getAttribute('r') || ri + 1, cells: Array.from(cells, x => x ?? '') });
  });
  return { sheet: sh0.name, rows: out.filter(r => r.cells.some(x => String(x).trim() !== '')) };
}
function colLetter(i) { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
function sheetXml(rows, o = {}) {
  const x = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
  const n = Math.max(1, ...rows.map(r => r.length));
  const cols = `<cols>${Array.from({ length: n }, (_, i) => `<col min="${i + 1}" max="${i + 1}" width="${(o.widths && o.widths[i]) || 20}" style="2" customWidth="1"/>`).join('')}</cols>`;
  const data = rows.map((r, ri) => `<row r="${ri + 1}"${ri === 0 && o.header ? ' ht="32" customHeight="1"' : ''}>${r.map((v, ci) => v === '' || v == null ? '' : `<c r="${colLetter(ci)}${ri + 1}" t="inlineStr" s="${ri === 0 && o.header ? 1 : 2}"><is><t xml:space="preserve">${x(v)}</t></is></c>`).join('')}</row>`).join('');
  const pane = o.header ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' : '';
  const dv = o.lists && o.lists.length ? `<dataValidations count="${o.lists.length}">${o.lists.map(l => `<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorTitle="Not in the list" error="Pick a value from the drop-down list" sqref="${colLetter(l.col)}2:${colLetter(l.col)}2000"><formula1>"${x(l.values.join(','))}"</formula1></dataValidation>`).join('')}</dataValidations>` : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${pane}${cols}<sheetData>${data}</sheetData>${dv}</worksheet>`;
}
function writeXlsx(sheets) {
  const NS = 'http://schemas.openxmlformats.org';
  const xe = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return zipStore([
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>` },
    { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${NS}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${NS}/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xe(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${NS}/package/2006/relationships">${sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="${NS}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${NS}/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="${NS}/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0E7C86"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="1" fillId="2" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>` },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s.rows, s.opts || {}) }))
  ]);
}
function downloadBlob(name, blob) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }
function masterLists() {
  const L2 = { yn: ['Yes', 'No'], loa: LOA_LIST, pay: MONTHLY_ST, emp: EMP_TYPES, indem: INDEM };
  const K2 = { spec: SPEC, tl: TL, group: GROUPS, affil: AFFIL };
  return COLS.map((c, i) => ({ col: i, values: L2[c.type] || K2[c.key] })).filter(l => l.values);
}

/* ---------- audit log ---------- */
function log(act, doc, field, o, n, reason) {
  S.audit.unshift({ at: stamp(), user: me().username, role: me().role, act, doc: doc || '', field: field || '', o: o == null ? '' : String(o), n: n == null ? '' : String(n), reason: reason || '' });
}
/* showVal = value as written into the change log (a report → PAN / Aadhaar / account masked). full = true for on-screen master views */
function showVal(key, v, full) {
  if (v == null || v === '') return '(blank)';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (!full && MASK_IN_REPORTS.includes(key)) return maskId(key, v);
  if (COL[key] && COL[key].type === 'date') return fmt(v);
  return String(v);
}

/* ---------- small UI helpers ---------- */
function toast(t) { const el = $('#toast'); el.textContent = t; el.style.display = 'block'; clearTimeout(el._t); el._t = setTimeout(() => el.style.display = 'none', 3200); }
function modal(title, body, actions, opts = {}) {
  const box = $('#mbox'); box.className = 'box' + (opts.wide ? ' wide' : '');
  box.innerHTML = `<div class="hd">${title}</div><div class="bd">${body}</div><div class="ft">${actions.map((a, i) => `<button class="btn ${a.pri ? 'pri' : ''} ${a.dan ? 'dan' : ''}" data-i="${i}">${a.t}</button>`).join('')}</div>`;
  $('#modal').classList.add('open');
  box.querySelectorAll('.ft button').forEach(b => b.onclick = async () => {
    const a = actions[b.dataset.i]; if (!a.fn) return closeModal();
    b.disabled = true; let r;
    try { r = await a.fn(box); } catch (e) { console.error(e); toast('Something went wrong: ' + e.message); r = false; }
    b.disabled = false; if (r !== false) closeModal();
  });
  setTimeout(() => { const f = box.querySelector('.bd input:not([disabled]):not([type=checkbox]),.bd select:not([disabled]),.bd textarea'); f && f.focus(); }, 30);
}
function closeModal() { $('#modal').classList.remove('open'); }
function fieldErr(root, name, msg) {
  const el = root.querySelector(`[name="${name}"]`); if (!el) return;
  const f = el.closest('.field'); f.classList.toggle('err', !!msg);
  let em = f.querySelector('.em'); if (!em) { em = document.createElement('div'); em.className = 'em'; f.appendChild(em); }
  em.textContent = msg || '';
}
function downloadCsv(name, rows) {
  const q = s => '"' + String(s ?? '').replace(/"/g, '""') + '"';
  const blob = new Blob(['﻿' + rows.map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const csvDate = s => s ? `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)}` : '';
const DER = '<span class="derived" title="Worked out by the system from dates — not the source document\'s own status">DERIVED</span>';
const kpi = (l, v, d, cls, on, tip) => `<div class="card kpi ${cls || ''}" ${on ? `onclick="${on}"` : ''} title="${esc(tip || '')}"><div class="l">${l}</div><div class="v">${v}</div><div class="d">${d || '&nbsp;'}</div></div>`;
const emptyState = (t, s) => `<div class="empty"><b>${t}</b>${s || ''}</div>`;

/* ---------- status helpers ---------- */
const loaBadge = s => `<span class="badge ${s === 'Valid' ? 'b-ok' : s === 'CEO Off. Mail confirmation' ? 'b-info' : 'b-bad'}" title="LOA status as recorded in the master">${esc(s || '—')}</span>`;
const stBadge = (s, derived) => { const m = ST_META[s || '']; return `<span class="badge ${m.c}" title="${m.tip}">${esc(s || 'Not recorded')}</span>${derived ? DER : ''}`; };
const loaOnFile = d => hasFile(d, 'LOA / Agreement');
function loaFlag(d) {
  if (!d.end && !d.loa && loaOnFile(d)) return { k: 'nodates', t: 'LOA on file · dates not entered', c: 'b-warn' };
  if (d.loa === 'Agreement Not Available' || !d.end) return { k: 'missing', t: 'No agreement', c: 'b-bad' };
  if (d.loa !== 'Valid' && d.loa !== 'CEO Off. Mail confirmation') return { k: 'invalid', t: 'Invalid', c: 'b-bad' };
  const n = daysTo(d.end);
  if (n < 0) return { k: 'expired', t: 'Expired', c: 'b-bad' };
  if (n <= 30) return { k: 'd30', t: '≤ 30 days', c: 'b-bad' };
  if (n <= 60) return { k: 'd60', t: '31–60 days', c: 'b-warn' };
  if (n <= 90) return { k: 'd90', t: '61–90 days', c: 'b-warn' };
  return { k: 'ok', t: 'Active', c: 'b-ok' };
}
const rec = (d, ym) => (S.monthly[d.id] || {})[ym];
function loaAsOf(d, ym) {
  if (!d.end && !d.loa && loaOnFile(d)) return { t: 'Dates not entered', c: 'b-warn', ok: false };
  if (d.loa === 'Agreement Not Available' || !d.end) return { t: 'No agreement', c: 'b-bad', ok: false };
  if (d.loa !== 'Valid' && d.loa !== 'CEO Off. Mail confirmation') return { t: d.loa, c: 'b-bad', ok: false };
  const ms = ym + '-01', me_ = monthEnd(ym);
  if (d.start && d.start > me_) return { t: 'Not started', c: 'b-grey', ok: false };
  if (d.end < ms) return { t: 'Expired ' + fmt(d.end), c: 'b-bad', ok: false };
  if (d.end <= me_) return { t: 'Ends ' + fmt(d.end), c: 'b-warn', ok: true };
  return { t: 'Valid', c: 'b-ok', ok: true };
}
function checkMonth(d, ym, s) {
  const la = loaAsOf(d, ym);
  if (s === 'LIVE' && !la.ok) return { t: 'LIVE without valid LOA', c: 'b-bad' };
  if (s === 'LIVE' && paidDirect(d) && !d.pan) return { t: 'LIVE but no PAN — PAN is mandatory for payment', c: 'b-bad' };
  if (s === 'LIVE' && !paidDirect(d) && !(d.payeePan || (d.payeeId && (docById(d.payeeId) || {}).pan))) return { t: 'LIVE but payee (team leader) PAN missing', c: 'b-bad' };
  if ((s === 'EXPIRED' || s === 'Invalid Contract') && la.ok && la.t === 'Valid') return { t: 'LOA valid — check status', c: 'b-warn' };
  return null;
}
function suggest(d, ym) {
  const la = loaAsOf(d, ym), prev = rec(d, shiftYm(ym, -1));
  if (la.t === 'Not started') return 'Inactive';
  if (la.t === 'No agreement') return 'LOA PENDING';
  if (!la.ok && la.t.startsWith('Expired')) return prev && prev.s === 'LOA PENDING' ? 'LOA PENDING' : 'EXPIRED';
  if (!la.ok) return 'Invalid Contract';
  if (prev && ['HOLD', 'Inactive'].includes(prev.s)) return prev.s;
  return 'LIVE';
}

/* ---------- master column values ---------- */
const colVal = (d, c) => c.key.startsWith('doc:') ? !!d.docs[c.key.slice(4)] : d[c.key];
const vers = (d, t) => ((S.files[d.id] || {})[t] || []).filter(v => !v.deleted);
const hasFile = (d, t) => vers(d, t).length > 0;
const completeness = d => { const r = reqDocs(d); return r.length ? Math.round(r.filter(t => d.docs[t]).length / r.length * 100) : 100; };
function fieldScopeOk(key) { const sc = me().scope; return sc === 'all' || FIELD_OWNER[key] === sc; }
function canEditField(key) {
  if (!can('edit_master') || key === 'pay' || key.startsWith('doc:')) return false;
  if (SENSITIVE.includes(key) && me().scope !== 'all') return false;
  return fieldScopeOk(key);
}
function canUploadType(t) {
  if (!can('upload_docs')) return false;
  const u = me(); if (u.docScope && u.docScope.length) return u.docScope.includes(t);
  return u.scope === 'all' || DOC_OWNER[t] === u.scope;
}
function fmtVal(d, c, fix) {
  const v = colVal(d, c);
  const miss = tip => fix && canEditField(c.key)
    ? `<span class="badge b-bad click" title="${tip} — click to fill in" onclick="event.stopPropagation();fixField('${d.id}','${c.key}')">missing ✎</span>`
    : `<span class="badge b-bad" title="${tip}">missing</span>`;
  const dash = '<span class="mute">—</span>';
  if (c.key in VCH) return v ? `${esc(v)} ${vBadge(d, c.key)}` : (c.key === 'whatsapp' ? dash : miss('Not recorded'));
  switch (c.type) {
    case 'yn': { const t = c.key.slice(4); return v ? (hasFile(d, t) ? '<span class="badge b-ok" title="Attached — file stored">Yes</span>' : '<span class="badge b-warn" title="Marked Yes in master but no file stored in the system">Yes · no file</span>') : '<span class="badge b-bad" title="Not attached">No</span>'; }
    case 'date': return v ? fmt(v) : (['start', 'end', 'mmcValid', 'dob'].includes(c.key) ? miss('Date not recorded') : dash);
    case 'pan': return v ? `<span class="mono">${esc(v)}</span>${RE.pan.test(v) ? '' : ' <span class="badge b-bad" title="PAN must be 5 letters, 4 digits, 1 letter">!</span>'}${dvBadge(d, 'pan')}` : miss('PAN not on record — TDS at higher rate risk');
    case 'aadhaar': return v ? `<span class="mono">${esc(String(v).replace(/(\d{4})(?=\d)/g, '$1 '))}</span>${dvBadge(d, 'aadhaar')}` : (fix && canEditField(c.key) ? miss('Aadhaar number not recorded') : '<span class="mute">—</span>');
    case 'masked': return v ? `<span class="mono">${esc(v)}</span>${String(v).includes('•') ? ' <span class="badge b-warn" title="Only the last 4 digits are known — enter the full number from the cancelled cheque">partial</span>' : ''}${dvBadge(d, 'bank')}` : miss('Bank account not on record');
    case 'gl': return v ? `<span class="mono">${esc(v)}</span>${RE.gl.test(v) ? '' : ' <span class="badge b-bad" title="Sun Code must be exactly 11 digits">!</span>'}` : miss('No Sun Code mapped');
    case 'loa': return loaBadge(v);
    case 'pay': return stBadge(v);
    case 'indem': return `<span class="badge ${{ Valid: 'b-ok', Expired: 'b-bad' }[v] || 'b-grey'}">${esc(v || '—')}</span>`;
    case 'emp': return v ? `<span class="badge b-grey">${esc(v)}</span>` : miss('Employment type not set');
    case 'name': return `<b>${esc(v)}</b>${d.rec === 'Pending approval' ? ' <span class="badge b-warn">pending approval</span>' : ''}`;
    case 'mono': return v ? `<span class="mono">${esc(v)}</span>` : (c.key === 'mmcNo' ? miss('MMC registration number missing') : dash);
    case 'num': return v == null || v === '' ? dash : esc(v);
    default: return v == null || v === '' ? (['mobile', 'email', 'qual', 'address'].includes(c.key) ? miss('Not recorded') : dash) : esc(v);
  }
}
function rawVal(d, c, blankSensitive) {
  const v = colVal(d, c);
  if (blankSensitive && MASK_IN_REPORTS.includes(c.key)) return '';
  if (c.type === 'yn') return v ? 'Yes' : 'No';
  if (c.type === 'date') return csvDate(v);
  if (MASK_IN_REPORTS.includes(c.key) && v) return maskId(c.key, v);   // reports / exports: masked
  return v ?? '';
}

/* ---------- validation ---------- */
function validate(k, v, d, ctx, isNew) {
  if (v == null || v === '') return (REQUIRED_NEW.includes(k) && (isNew || (d && d[k]))) ? 'Required — cannot be left blank' : '';
  switch (k) {
    case 'payeeType': if (!PAYEE_TYPES.includes(v)) return 'Use one of: ' + PAYEE_TYPES.join(' / '); break;
    case 'title': if (!TITLES_ALLOWED.includes(v)) return 'Use one of: ' + TITLES_ALLOWED.join(' / ') + ' (or leave blank for a hospital / company)'; break;
    case 'drCode': { if (!/^[A-Za-z0-9-]{3,15}$/.test(v)) return 'Use 3–15 letters or digits, e.g. DR4100'; const o = S.doctors.find(x => x.drCode === v && x !== d); if (o) return 'Already used by ' + o.name; break; }
    case 'gl': { if (!RE.gl.test(v)) return `Sun Code must be exactly 11 digits — this has ${String(v).replace(/\D/g, '').length}`; const o = S.doctors.find(x => x.gl === v && x !== d); if (o) return 'Same Sun Code is already mapped to ' + o.name; break; }
    case 'aadhaar': if (!RE.aadhaar.test(v) || !aadhaarOk(v)) return 'Aadhaar must be 12 digits and pass the check digit — re-check against the card'; break;
    case 'pan': if (!RE.pan.test(v)) return 'PAN must be 10 characters: 5 letters, 4 digits, 1 letter (e.g. ABCDE1234F)'; break;
    case 'ifsc': if (!RE.ifsc.test(v)) return 'IFSC must be 11 characters: 4 letters, then 0, then 6 letters/digits'; break;
    case 'bank': if (!RE.bank.test(v)) return 'Account number must be 9–18 digits'; break;
    case 'email': { const r = emailCheck(v); if (r.err) return r.err; break; }
    case 'mobile': if (!RE.mobile.test(v)) return 'Mobile must be 10 digits starting with 6, 7, 8 or 9'; break;
    case 'whatsapp': if (!RE.whatsapp.test(v)) return 'WhatsApp number must be a 10-digit Indian mobile, or +country code and number'; break;
    case 'exp': if (isNaN(v) || v < 0 || v > 70) return 'Enter years between 0 and 70'; break;
    case 'end': if (ctx && ctx.start && v < ctx.start) return 'LOA End is before LOA Start'; break;
    case 'start': if (ctx && ctx.end && ctx.end < v) return 'LOA Start is after LOA End'; break;
    case 'dob': if (v > addDays(TODAY, -365 * 22)) return 'Date of birth looks too recent'; break;
    case 'name': if (/^\s*(dr|prof|doctor)\b\.?\s/i.test(v)) return 'Do not type "Dr." here — put it in the Title column'; if (String(v).length < 4) return 'Enter the full name'; break;
  }
  return '';
}

/* ---------- non-compliances ---------- */
function issuesOf(d) {
  const out = [];
  const add = (code, owner, sev, kind, text, target) => out.push({ code, owner, sev, kind, text, target, d });
  if (paidDirect(d)) { if (!d.pan) add('F-PAN', 'fin', 'high', 'field', 'PAN missing — mandatory: payments are made to this doctor', 'pan');
    else if (panFacts(d).ok && panFacts(d).type && panFacts(d).type !== 'P' && !/institute|centre|center|llp|clinic|hospital|services/i.test(d.name)) add('F-PANTYPE', 'fin', 'med', 'field', `PAN is a ${PAN_HOLDER[panFacts(d).type] || 'non-personal'} PAN, not the doctor's own — confirm who is paid (set "Payment made to")`, 'payeeType'); }
  else {
    const payee = d.payeeId && docById(d.payeeId), ppan = d.payeePan || (payee && payee.pan);
    if (!ppan) add('F-PPAN', 'fin', 'high', 'field', `Paid through ${d.payeeName || 'team leader'} — payee PAN missing`, 'payeePan');
    if (!d.pan) add('F-PANM', 'hr', 'low', 'field', `Own PAN not updated (final payment to ${d.payeeName || 'team leader'})`, 'pan');
  }
  if (!d.bank) add('F-BANK', 'fin', 'high', 'field', 'Bank account missing', 'bank');
  else if (!d.ifsc) add('F-IFSC', 'fin', 'high', 'field', 'IFSC code missing', 'ifsc');
  if (!d.gl) add('F-GL', 'fin', 'high', 'field', 'Sun Code missing', 'gl');
  else if (!RE.gl.test(d.gl)) add('F-GLFMT', 'fin', 'high', 'field', 'Sun Code is not 11 digits', 'gl');
  const f = loaFlag(d);
  if (f.k === 'nodates') add('F-LOADT', 'fin', 'med', 'loa', 'LOA found in folder' + (d.loaHint ? ' (' + d.loaHint + ')' : '') + ' — enter LOA status, start and end dates', 'end');
  else if (f.k === 'missing') add('F-LOA', 'fin', 'high', 'loa', 'No LOA / agreement on file', 'loa');
  else if (f.k === 'invalid') add('F-LOA', 'fin', 'high', 'loa', 'LOA status is ' + d.loa, 'loa');
  else if (f.k === 'expired') add('F-LOA', 'fin', 'high', 'loa', 'LOA expired on ' + fmt(d.end), 'end');
  else if (f.k === 'd30') add('F-LOA30', 'fin', 'med', 'loa', 'LOA expires in ' + daysTo(d.end) + ' days', 'end');
  reqDocs(d).forEach(t => {
    if (!d.docs[t]) add('D-' + t, DOC_OWNER[t], (t === 'Professional indemnity' || t.startsWith('MMC') || t === 'PAN card') ? 'high' : 'med', 'doc', t + ' not available', t);
    else if (!hasFile(d, t)) add('X-' + t, DOC_OWNER[t], 'low', 'doc', t + ' marked attached but no file stored', t);
  });
  if (!d.mmcNo) add('M-MMCNO', 'med', 'high', 'field', 'MMC registration number missing', 'mmcNo');
  if (!d.mmcValid) add('M-MMCDT', 'med', 'high', 'field', 'MMC registration validity missing', 'mmcValid');
  else { const n = daysTo(d.mmcValid); if (n < 0) add('M-MMCEXP', 'med', 'high', 'field', 'MMC registration expired on ' + fmt(d.mmcValid), 'mmcValid'); else if (n <= 60) add('M-MMC60', 'med', 'med', 'field', 'MMC registration expires in ' + n + ' days', 'mmcValid'); }
  if (d.docs['Professional indemnity'] && d.indemDate && d.indemDate < TODAY) add('M-INDEXP', 'med', 'high', 'field', 'Professional indemnity expired on ' + fmt(d.indemDate), 'indemDate');
  if (!d.qual) add('M-QUAL', 'med', 'med', 'field', 'Qualification missing', 'qual');
  if (!d.dob) add('H-DOB', 'hr', 'low', 'field', 'Date of birth missing', 'dob');
  if (!d.mobile) add('H-MOB', 'hr', 'med', 'field', 'Contact number missing', 'mobile');
  if (!d.email) add('H-EMAIL', 'hr', 'med', 'field', 'Email ID missing', 'email');
  else if (!RE.email.test(d.email)) add('H-EMAILX', 'hr', 'med', 'field', 'Email ID looks wrong', 'email');
  if (!d.address) add('H-ADDR', 'hr', 'low', 'field', 'Residence address missing', 'address');
  if (!d.empType) add('H-EMP', 'hr', 'low', 'field', 'Employment type missing', 'empType');
  if (d.docs['Empanelment / Offer letter'] && !d.empDate) add('H-EMPDT', 'hr', 'low', 'field', 'Empanelment / offer letter date missing', 'empDate');
  if (d.mobile && !d.whatsapp) add('H-WA', 'hr', 'low', 'field', 'WhatsApp number missing', 'whatsapp');
  Object.entries(d.acDoc || {}).forEach(([t, x]) => { if (x.nameOnDoc === false && x.chars >= 30) add('AV-NAME-' + t, DOC_OWNER[t] || 'fin', 'high', 'docv', `Doctor's name not found on the ${t} (${x.file}) — wrong document or filed under the wrong doctor?`, (DOC_FIELDS[t] || [])[0]); });
  KEY_VERIFY.forEach(k => {
    const st = dvState(d, k), lbl = (COL[k] || {}).label, owner = FIELD_OWNER[k] || 'fin', ac = (d.ac || {})[k];
    if (ac && st !== 'Verified' && st !== 'Mismatch' && String(ac.val) === String(d[k])) {
      if (ac.st === 'mismatch') { add('VF-' + k, owner, 'high', 'docv', `${lbl} differs from the ${ac.doc} — document shows ${MASK_IN_REPORTS.includes(k) ? maskId(k, ac.seen) : ac.seen} (auto-check)`, k); return; }
      if (ac.st === 'notfound') { add('VF-' + k, owner, 'med', 'docv', `${lbl} not found on the ${ac.doc} (auto-check) — check by eye`, k); return; }
    }
    if (st === 'Mismatch') add('VF-' + k, owner, 'high', 'docv', `${lbl} differs from the ${d.dv[k].doc} — correct it`, k);
    else if (st === 'Changed since verified') add('VF-' + k, owner, 'med', 'docv', `${lbl} was changed after it was verified — re-verify against the document`, k);
    else if (st === 'Not verified') add('VF-' + k, owner, 'low', 'docv', `${lbl} not yet verified against the ${(FIELD_DOCS[k] || []).filter(t => hasFile(d, t))[0]}`, k);
  });
  Object.keys(VCH).forEach(k => {
    const v = vstate(d, k);
    if (['No value', 'Verified', 'Pending'].includes(v.status)) return;
    if (v.status === 'Rejected') add('V-' + k, 'hr', 'high', 'verify', `Doctor says this ${VCH[k].label.toLowerCase()} is not theirs`, k);
    else add('V-' + k, 'hr', v.status === 'Failed' ? 'med' : 'low', 'verify', `${VCH[k].label} not confirmed by doctor${v.status !== 'Not verified' ? ' (' + v.status.toLowerCase() + ')' : ''}`, k);
  });
  return out.map(i => ({ ...i, key: d.id + '|' + i.code, tr: S.track[d.id + '|' + i.code] || { status: 'Open' } }));
}
const allIssues = () => L().flatMap(issuesOf);
const openIssues = () => allIssues().filter(i => i.tr.status !== 'Not applicable');
function myIssues() {
  const u = me(); if (u.queue === 'none' || !u.active) return [];
  let l = openIssues(); if (u.queue !== 'all') l = l.filter(i => i.owner === u.queue);
  if (u.role === 'Data Entry Operator') l = l.filter(i => i.kind !== 'loa');
  return l;
}
const pendingApprovals = () => S.approvals.filter(a => a.status === 'Pending');
const myApprovals = () => can('approve') ? pendingApprovals().filter(a => a.by !== me().username) : [];
const SEV = { high: ['High', 'b-bad'], med: ['Medium', 'b-warn'], low: ['Low', 'b-grey'] };

const ISS = {};
const ISS_SHOW = {};   // rows shown per list; long queues (17,000+ items) are shown in pages so the screen stays fast
function issueTable(list, ns, noDoctor) {
  ISS[ns] = list;
  if (!list.length) return emptyState('Nothing open here 🎉', 'All items in this list are complete.');
  const show = ISS_SHOW[ns] || 300, more = list.length - show;
  return `<table><thead><tr>${noDoctor ? '' : '<th>Doctor</th>'}<th>Issue</th><th>Owner</th><th>Severity</th><th>Status</th><th>Action</th></tr></thead><tbody>
  ${list.slice(0, show).map((i, k) => `<tr>${noDoctor ? '' : `<td><a href="#" onclick="openDoc('${i.d.id}');return false"><b>${esc(i.d.name)}</b></a><div class="mono mute">${esc(i.d.drCode)}</div></td>`}
    <td class="wrap">${esc(i.text)}${i.kind === 'loa' || i.code.startsWith('M-MMC') || i.code === 'M-INDEXP' ? DER : ''}</td>
    <td><span class="badge ${OWNER_BADGE[i.owner]}">${OWNERS[i.owner]}</span></td>
    <td><span class="badge ${SEV[i.sev][1]}">${SEV[i.sev][0]}</span></td>
    <td><span class="badge ${i.tr.status === 'In progress' ? 'b-info' : i.tr.status === 'Not applicable' ? 'b-grey' : 'b-warn'}">${i.tr.status}</span>${i.tr.note ? `<div class="hint" title="${esc(i.tr.note)}">${esc(i.tr.note.slice(0, 40))}${i.tr.note.length > 40 ? '…' : ''}</div>` : ''}</td>
    <td>${issueActions(i, ns, k)}</td></tr>`).join('')}</tbody></table>${more > 0 ? `<div class="row mt" style="justify-content:center;gap:8px"><span class="mute">Showing ${show.toLocaleString('en-IN')} of ${list.length.toLocaleString('en-IN')} (highest severity first)</span><button class="btn sm" onclick="ISS_SHOW['${ns}']=${show}+500;rerender()">Show 500 more</button><button class="btn sm" onclick="ISS_SHOW['${ns}']=${list.length};rerender()">Show all</button></div>` : ''}`;
}
function issueActions(i, ns, k) {
  const b = [];
  if (i.kind === 'doc') {
    if (canUploadType(i.target)) b.push(`<button class="btn sm pri" onclick="issAct('${ns}',${k},'upload')">⇪ Upload</button>`);
    if (hasFile(i.d, i.target)) b.push(`<button class="btn sm" onclick="issAct('${ns}',${k},'view')">View</button>`);
  }
  if (i.kind === 'field' && canEditField(i.target)) b.push(`<button class="btn sm pri" onclick="issAct('${ns}',${k},'fix')">✎ Fix</button>`);
  if (i.kind === 'loa') b.push(`<button class="btn sm" onclick="issAct('${ns}',${k},'loa')">Open</button>`);
  if (i.kind === 'docv' && canDv(i.target)) b.push(`<button class="btn sm pri" onclick="issAct('${ns}',${k},'docv')">🗎 Verify</button>`);
  if (i.kind === 'verify' && canVerify(i.target)) b.push(`<button class="btn sm pri" onclick="issAct('${ns}',${k},'verify')">✆ Verify</button>`);
  if (can('resolve') && (me().queue === 'all' || me().queue === i.owner)) b.push(`<button class="btn sm ghost" onclick="issAct('${ns}',${k},'status')">Status / note</button>`);
  return b.join(' ') || '<span class="hint">view only</span>';
}
function issAct(ns, k, a) {
  const i = ISS[ns][k];
  if (a === 'upload') uploadDialog(i.d.id, i.target);
  if (a === 'view') openViewer(i.d.id, i.target);
  if (a === 'fix') fixField(i.d.id, i.target);
  if (a === 'loa') openDoc(i.d.id, 'Fields');
  if (a === 'status') issueStatus(i);
  if (a === 'verify') openDoc(i.d.id, 'Contacts');
  if (a === 'docv') { const t = (FIELD_DOCS[i.target] || []).find(t => hasFile(i.d, t)) || (i.d.dv && i.d.dv[i.target] && i.d.dv[i.target].doc); if (t) openViewer(i.d.id, t); else openDoc(i.d.id, 'Verify'); }
}
function issueStatus(i) {
  modal('Update non-compliance — ' + esc(i.d.name), `<div class="note mb">${esc(i.text)} · owner <b>${OWNERS[i.owner]}</b></div>
    <div class="field"><label>Status</label><select name="st">${['Open', 'In progress', 'Not applicable'].map(s => `<option ${s === i.tr.status ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
    <div class="field"><label>Note (required for "Not applicable")</label><textarea name="note" rows="3" placeholder="e.g. Doctor confirmed — will submit by 20th">${esc(i.tr.note || '')}</textarea></div>
    <div class="hint">The issue closes on its own once the document is uploaded or the field is corrected. "Not applicable" hides it and is kept in the change log.</div>`,
    [{ t: 'Cancel' }, { t: 'Save', pri: 1, fn: box => {
      const st = box.querySelector('[name=st]').value, note = box.querySelector('[name=note]').value.trim();
      if (st === 'Not applicable' && !note) { fieldErr(box, 'note', 'Please give the reason it does not apply'); return false; }
      S.track[i.key] = { status: st, note, by: me().username, at: stamp() };
      log('ISSUE-STATUS', i.d.drCode, i.text, i.tr.status, st, note); save(); rerender(); toast('Saved — logged in change log');
    } }]);
}

/* ---------- monthly status ---------- */
/* PAN is mandatory before a doctor can be paid: own PAN when paid directly, the team leader's / company's PAN when paid through them */
const panBlock = d => paidDirect(d) ? !d.pan : !(d.payeePan || (d.payeeId && (docById(d.payeeId) || {}).pan));
function setMonthly(ids, ym, s, reason) {
  let applied = 0; const queued = [], noPan = [];
  ids.forEach(id => {
    const d = docById(id); const r0 = rec(d, ym); const old = r0 ? r0.s : '';
    if (old === s && r0 && !r0.derived) return;
    if (s === 'LIVE' && panBlock(d)) { noPan.push(d); return; }   // no payment without PAN
    if (s === 'LIVE' && !loaAsOf(d, ym).ok) { queued.push({ id, old }); return; }
    (S.monthly[id] || (S.monthly[id] = {}))[ym] = { s, r: reason, by: me().username, at: stamp() };
    if (ym === CUR_YM) d.pay = s;
    log('MONTHLY-STATUS', d.drCode, 'Status ' + ymLabel(ym), old || 'not recorded', s, reason); applied++;
  });
  if (queued.length) {
    const a = { id: nextCr(), kind: 'monthly', title: `Set LIVE for ${ymLabel(ym)} without a valid LOA`, ym, s, items: queued, docId: queued.length === 1 ? queued[0].id : null, by: me().username, at: stamp(), reason, status: 'Pending' };
    S.approvals.unshift(a);
    log('REQUEST', queued.length === 1 ? docById(queued[0].id).drCode : queued.length + ' doctors', 'Status ' + ymLabel(ym), '', 'LIVE', a.id + ' — LOA not valid for the month');
  }
  save(); rerender();
  toast(`${applied} status${applied === 1 ? '' : 'es'} updated for ${ymLabel(ym)}${queued.length ? ` · ${queued.length} sent for approval (LOA not valid)` : ''}${noPan.length ? ` · ${noPan.length} NOT set to LIVE — PAN missing (${noPan.slice(0, 3).map(d => d.name).join(', ')}${noPan.length > 3 ? '…' : ''})` : ''}`);
}
function statusDialog(id, ym, selEl) {
  if (!can('monthly_status')) return toast('Your role cannot change month-wise status');
  const d = docById(id), r0 = rec(d, ym), la = loaAsOf(d, ym);
  const pre = selEl ? selEl.value : (r0 ? r0.s : suggest(d, ym));
  modal(`Status for ${ymLong(ym)} — ${esc(d.name)}`, `
    <dl class="kv mb"><dt>Current</dt><dd>${stBadge(r0 && r0.s, r0 && r0.derived)}${r0 && r0.r ? ' <span class="hint">' + esc(r0.r) + '</span>' : ''}</dd>
    <dt>LOA at month end</dt><dd><span class="badge ${la.c}">${esc(la.t)}</span>${DER}</dd>
    <dt>Suggested</dt><dd>${stBadge(suggest(d, ym))} <span class="hint">from previous month + LOA dates</span></dd></dl>
    <div class="field"><label>New status</label><select name="s">${MONTHLY_ST.map(s => `<option ${s === pre ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
    <div class="field"><label>Reason / remark *</label><textarea name="r" rows="2" placeholder="e.g. Bank details under verification"></textarea></div>
    ${la.ok ? '' : '<div class="note warn">LOA is not valid for this month. Setting <b>LIVE</b> will go to the Finance Controller for approval.</div>'}`,
    [{ t: 'Cancel', fn: () => { if (selEl) selEl.value = r0 ? r0.s : ''; } },
     { t: 'Save status', pri: 1, fn: box => {
       const s = box.querySelector('[name=s]').value, r = box.querySelector('[name=r]').value.trim();
       if (!r) { fieldErr(box, 'r', 'Please give a reason — it goes to the change log'); return false; }
       setMonthly([id], ym, s, r);
     } }]);
}

/* ---------- applying edits ---------- */
function setVal(d, k, v) {
  if (k.startsWith('doc:')) d.docs[k.slice(4)] = !!v;
  else if (k === 'pay') { d.pay = v; (S.monthly[d.id] || (S.monthly[d.id] = {}))[CUR_YM] = { s: v, r: 'Set from master', by: me().username, at: stamp() }; }
  else {
    const dv = (d.dv || {})[k]; if (dv && dv.st === 'match' && String(dv.val) !== String(v)) log('DOC-VERIFY-RESET', d.drCode || d.id, (COL[k] || {}).label || k, 'Verified', 'Not verified', 'Value changed — verify again against the document');
    if (k in VCH) { const vv = (d.verify || {})[k]; if (vv && vv.value !== v && vv.status === 'Verified') log('VERIFY-RESET', d.drCode, VCH[k].label, 'Verified', 'Not verified', 'Value changed — needs fresh confirmation'); }
    d[k] = v;
  }
}
function applyChanges(d, changes, reason, via) {
  const direct = changes.filter(c => !SENSITIVE.includes(c.key)), sens = changes.filter(c => SENSITIVE.includes(c.key));
  direct.forEach(c => { setVal(d, c.key, c.neu); log('UPDATE', d.drCode, COL[c.key].label, showVal(c.key, c.old), showVal(c.key, c.neu), reason || via || ''); });
  if (sens.length) {
    const a = { id: nextCr(), kind: 'edit', title: sens.length === 1 ? COL[sens[0].key].label + ' change' : `Change to ${sens.length} controlled fields`, docId: d.id, by: me().username, at: stamp(), reason: reason || '', status: 'Pending', changes: sens };
    S.approvals.unshift(a);
    log('REQUEST', d.drCode, sens.map(c => COL[c.key].label).join(', '), '', a.id + ' sent for approval', reason);
  }
  save(); rerender();
  toast(`${direct.length} field${direct.length === 1 ? '' : 's'} updated${sens.length ? ` · ${sens.length} sent to Finance Controller for approval` : ''} — logged`);
}
function inputFor(c, v, dis, name) {
  const n = ` name="${name || c.key}"${dis ? ' disabled' : ''}`;
  const o = (arr, curV) => '<option value=""></option>' + arr.map(x => `<option${x === curV ? ' selected' : ''}>${esc(x)}</option>`).join('');
  switch (c.type) {
    case 'date': return `<input type="date"${n} value="${v || ''}">`;
    case 'num': return /Year$/.test(c.key) ? `<input type="number" min="1950" max="2100" placeholder="e.g. 2008"${n} value="${v ?? ''}">` : `<input type="number" min="0" max="70"${n} value="${v ?? ''}">`;
    case 'loa': return `<select${n}>${o(LOA_LIST, v)}</select>`;
    case 'emp': return `<select${n}>${o(EMP_TYPES, v)}</select>`;
    case 'indem': return `<select${n}>${o(INDEM, v)}</select>`;
    case 'pay': return `<select${n}>${o(MONTHLY_ST, v)}</select>`;
    case 'pan': return `<input${n} maxlength="10" autocomplete="off" style="text-transform:uppercase" value="${esc(v)}" placeholder="ABCDE1234F">`;
    case 'aadhaar': return `<input${n} maxlength="14" inputmode="numeric" autocomplete="off" value="${esc(v)}" placeholder="12 digits">`;
    case 'masked': return `<input${n} inputmode="numeric" autocomplete="off" value="${esc(String(v || '').includes('•') ? '' : v)}" placeholder="${v ? 'Now ' + esc(v) + ' — type the full number' : 'Full account number'}">`;
  }
  const lists = { spec: SPEC, tl: TL, group: GROUPS, affil: AFFIL };
  if (lists[c.key]) return `<select${n}>${o(lists[c.key], v)}</select>`;
  if (['address', 'remarks', 'resumeSummary', 'cvInstitutions', 'fellowships', 'memberships'].includes(c.key)) return `<textarea rows="2"${n}>${esc(v)}</textarea>`;
  const ph = { gl: '11 digits', ifsc: 'HDFC0001234', mobile: '10-digit mobile', whatsapp: '10-digit or +country code', email: 'name@example.com', drCode: 'e.g. DR4500', mmcNo: 'e.g. MMC-2015/12345' }[c.key] || '';
  const inp = `<input${n} value="${esc(v)}" placeholder="${ph}"${c.key === 'gl' ? ' maxlength="11" inputmode="numeric"' : ''}${c.key === 'ifsc' ? ' maxlength="11" style="text-transform:uppercase"' : ''}${c.key === 'email' ? ' type="email" oninput="emailHint(this)"' : ''}${c.key === 'mobile' || c.key === 'whatsapp' ? ' inputmode="tel"' : ''}>`;
  if (c.key === 'whatsapp' && !dis) return `<div class="row" style="flex-wrap:nowrap">${inp}<button type="button" class="btn sm" title="Copy the mobile number" onclick="const r=this.closest('#dbody,.box');const m=r&&r.querySelector('[name=mobile]');const w=this.previousElementSibling;if(m&&m.value){w.value=m.value;w.dispatchEvent(new Event('input'))}else toast('Enter the mobile number first')">= Mobile</button></div>`;
  return inp;
}
function normPhone(raw) {
  let s = String(raw || '').replace(/[\s\-().]/g, '');
  if (/^\+91\d{10}$/.test(s)) s = s.slice(3); else if (/^91\d{10}$/.test(s)) s = s.slice(2); else if (/^0\d{10}$/.test(s)) s = s.slice(1);
  return s;
}
function emailCheck(v) {
  v = String(v || '').trim().toLowerCase(); if (!v) return {};
  if (!RE.email.test(v)) return { err: 'This is not a valid email address (example: name@hospital.com)' };
  const [user, dom] = v.split('@');
  if (DISPOSABLE.includes(dom)) return { err: 'Temporary / disposable email addresses are not accepted' };
  if (EMAIL_TYPO[dom]) return { warn: `Did you mean ${user}@${EMAIL_TYPO[dom]}?`, fix: user + '@' + EMAIL_TYPO[dom] };
  return { ok: true };
}
function emailHint(el) {
  const f = el.closest('.field'); let h = f.querySelector('.ehint');
  if (!h) { h = document.createElement('div'); h.className = 'hint ehint'; f.appendChild(h); }
  const r = emailCheck(el.value);
  h.innerHTML = r.err ? `<span style="color:var(--bad)">✗ ${esc(r.err)}</span>`
    : r.warn ? `<span style="color:var(--warn)">⚠ ${esc(r.warn)}</span> <a href="#" onclick="const i=this.closest('.field').querySelector('input');i.value='${esc(r.fix)}';emailHint(i);i.dispatchEvent(new Event('input'));return false">Use this</a>`
    : r.ok ? '<span style="color:var(--ok)">✓ Looks right — after saving, send the confirmation email from “Contact verification”</span>' : '';
}
function fieldHtml(c, v, isNew) {
  const editable = isNew ? (can('edit_master')) : canEditField(c.key);
  const why = !can('edit_master') ? 'Read-only role' : SENSITIVE.includes(c.key) && me().scope !== 'all' ? 'Controlled field — Finance team only' : !fieldScopeOk(c.key) ? `Maintained by ${OWNERS[FIELD_OWNER[c.key] || 'fin']}` : '';
  return `<div class="field"><label title="Excel column: ${esc(c.src.trim())}">${c.label}${(isNew && REQUIRED_NEW.includes(c.key)) ? ' *' : ''}${!isNew && SENSITIVE.includes(c.key) ? ' <span class="tag sens" title="Applied only after Finance Controller approval">needs approval</span>' : ''}</label>${inputFor(c, v, !editable)}${!editable && why ? `<div class="hint">${why}</div>` : ''}</div>`;
}
function readForm(root, cols, d) {
  const vals = {}, raws = {}, errors = {}, changes = [];
  cols.forEach(c => {
    const el = root.querySelector(`[name="${c.key}"]`); if (!el || el.disabled) return;
    let raw = el.value.trim(), v;
    if (c.type === 'pan') { v = raw.toUpperCase() || null; raw = v; }
    else if (c.type === 'aadhaar') { raw = raw.replace(/[\s-]/g, ''); v = raw || null; raw = v; }
    else if (c.type === 'masked') { if (!raw && d && String(d.bank || '').includes('•')) return; raw = raw.replace(/[\s-]/g, ''); v = raw || null; raw = v; }
    else if (c.type === 'num') { v = raw === '' ? null : Number(raw); raw = v; }
    else if (c.key === 'ifsc') { v = raw.toUpperCase() || null; raw = v; }
    else if (c.key === 'email') { v = raw.toLowerCase() || null; raw = v; }
    else if (c.key === 'mobile' || c.key === 'whatsapp') { v = normPhone(raw) || null; raw = v; }
    else { v = raw === '' ? null : raw; raw = v; }
    vals[c.key] = v; raws[c.key] = raw;
  });
  const ctx = { ...(d || {}), ...vals };
  Object.keys(vals).forEach(k => {
    const old = d ? (d[k] ?? null) : null, v = vals[k], changed = String(old ?? '') !== String(v ?? '');
    if (!d || changed) { const m = validate(k, raws[k], d, ctx, !d); if (m) errors[k] = m; }
    if (changed) changes.push({ key: k, old, neu: v });
  });
  return { vals, changes, errors };
}
function fixField(id, key) {
  const d = docById(id), c = COL[key];
  if (!canEditField(key)) return toast('You cannot change ' + c.label + ' — ' + (SENSITIVE.includes(key) ? 'Finance team only' : 'maintained by ' + OWNERS[FIELD_OWNER[key] || 'fin']));
  const has = d[key] != null && d[key] !== '';
  modal(`${has ? 'Correct' : 'Fill in'} ${c.label} — ${esc(d.name)}`, `
    <dl class="kv mb"><dt>Doctor</dt><dd>${esc(d.name)} <span class="mono mute">${esc(d.drCode)}</span></dd><dt>Current value</dt><dd>${fmtVal(d, c)}</dd></dl>
    ${fieldHtml(c, c.type === 'pan' || c.type === 'masked' ? d[key] : d[key])}
    <div class="field"><label>Reason${has ? ' *' : ' (optional)'}</label><textarea name="__reason" rows="2" placeholder="${has ? 'Why is the current value wrong?' : 'e.g. As per offer letter'}"></textarea></div>
    ${SENSITIVE.includes(key) ? '<div class="note warn">This is a controlled field. The change will be applied after Finance Controller approval.</div>' : ''}`,
    [{ t: 'Cancel' }, { t: SENSITIVE.includes(key) ? 'Send for approval' : 'Save', pri: 1, fn: box => {
      const { changes, errors } = readForm(box, [c], d);
      const reason = box.querySelector('[name=__reason]').value.trim();
      if (errors[key]) { fieldErr(box, key, errors[key]); return false; }
      if (!changes.length) { toast('No change made'); return; }
      if (has && !reason) { fieldErr(box, '__reason', 'A reason is needed when changing an existing value'); return false; }
      applyChanges(d, changes, reason, 'Quick fix');
    } }]);
}

/* =====================================================================
   CONTACT VERIFICATION — email reply, SMS auto-confirm link, WhatsApp OTP
   In this prototype messages are NOT sent: they go to an on-screen Outbox (demo mode).
   ===================================================================== */
function vstate(d, k) {
  if (!d[k]) return { status: 'No value' };
  const v = (d.verify || {})[k];
  if (!v || v.value !== d[k]) return { status: 'Not verified' };
  if (v.status === 'Pending' && v.expires && Date.now() > v.expires) return { ...v, status: 'Expired' };
  return v;
}
function vBadge(d, k) {
  const v = vstate(d, k); if (v.status === 'No value') return '';
  const tip = `${VCH[k].label}: ${v.status}${v.status === 'Verified' ? ` · ${v.method} · ${v.verifiedAt}` : v.status === 'Pending' ? ` · sent ${v.sentAt}` : ''}`;
  return `<span class="badge ${VST[v.status]}" title="${esc(tip)}">${VIC[v.status]} ${v.status === 'Not verified' ? 'unconfirmed' : v.status.toLowerCase()}</span>`;
}
const canVerify = k => can('edit_master') && fieldScopeOk(k);
const maskContact = (k, v) => k === 'email' ? v.replace(/^(.)(.*)(.@.*)$/, (m, a, b, c) => a + '•'.repeat(Math.min(6, b.length)) + c) : '••••••' + String(v).slice(-4);
const fmtMs = ms => { const d = new Date(ms); return fmt(isoLocal(d)) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); };

async function sendVerify(id, k, silent) {
  const d = docById(id), val = d[k], say = m => { if (!silent) toast(m); return false; };
  if (!canVerify(k)) return say('Your role cannot send ' + VCH[k].label + ' verification');
  if (!val) return say('No ' + VCH[k].label + ' recorded — add it first');
  const err = validate(k, val, d); if (err) return say(VCH[k].label + ': ' + err + ' — correct it first');
  d.verify = d.verify || {};
  const old = d.verify[k];
  if (old && old.value === val && old.status === 'Pending' && Date.now() - old.sentMs < 60000) return say('Sent less than a minute ago — please wait before resending');
  const token = randToken(), ref = token.slice(0, 6).toUpperCase(), otp = randOtp(), ttl = VCH[k].ttlH * 3600e3;
  d.verify[k] = { status: 'Pending', value: val, sentAt: stamp(), sentMs: Date.now(), sentBy: me().username, expires: Date.now() + ttl, token, ref, otpHash: await sha256Text(otp + token), attempts: 0 };
  const link = `${S.msg.publicUrl || 'https://verify.hospital.example'}/v/${token}`;
  const first = fullName(d).replace('Dr. ', 'Dr ');
  const body = k === 'email'
    ? `Subject: Please confirm your email address — CDKD consultant records (Ref ${ref})\n\nDear ${first},\n\nWe have recorded this email address against your consultant record (Dr Code ${d.drCode}) at the Centre for Digestive and Kidney Diseases.\n\nPlease REPLY to this email with:\n   YES ${ref}   if this is your email address\n   NO ${ref}    if it is not\n\nor confirm with one click: ${link}\n\nThis request is valid until ${fmtMs(Date.now() + ttl)}.\n\nFinance — CDKD`
    : k === 'mobile'
      ? `CDKD: ${first}, please tap to confirm this is your mobile number for hospital records: ${link} . If asked, OTP is ${otp}. Valid 30 min.`
      : `*CDKD consultant records*\nYour verification code is *${otp}*. Valid for 10 minutes. Share it only with the CDKD finance / HR team.`;
  S.outbox.unshift({ id: 'M' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), at: stamp(), ch: k, to: val, docId: d.id, body, ref, token, otpDemo: k === 'email' ? null : otp, by: me().username });
  if (S.outbox.length > 300) S.outbox.length = 300;
  log('VERIFY-SEND', d.drCode, VCH[k].label + ' verification', old && old.status === 'Verified' ? 'Verified' : '', `${VCH[k].ch} sent to ${maskContact(k, val)} (demo)`, 'Ref ' + ref);
  return true;
}
function markVerified(d, k, method, note) {
  const v = d.verify[k] || (d.verify[k] = {});
  Object.assign(v, { status: 'Verified', value: d[k], verifiedAt: stamp(), verifiedBy: me().username, method, note: note || '' });
  delete v.otpHash;
  log('VERIFIED', d.drCode, VCH[k].label, 'Not verified', 'Verified · ' + method, note || (v.ref ? 'Ref ' + v.ref : ''));
}
async function checkOtp(d, k, code) {
  const st = vstate(d, k), v = d.verify[k];
  if (st.status === 'Expired') return { err: 'This code has expired — send a new one' };
  if (st.status !== 'Pending' || !v.otpHash) return { err: 'No code is waiting — send one first' };
  if (!/^\d{6}$/.test(code)) return { err: 'Enter the 6-digit code' };
  if ((await sha256Text(code + v.token)) !== v.otpHash) {
    v.attempts = (v.attempts || 0) + 1;
    if (v.attempts >= 5) { v.status = 'Failed'; delete v.otpHash; log('VERIFY-FAIL', d.drCode, VCH[k].label, 'Pending', 'Failed', '5 wrong codes — locked'); save(); return { err: '5 wrong codes — verification locked. Send a new code.' }; }
    log('VERIFY-WRONG-CODE', d.drCode, VCH[k].label, '', 'attempt ' + v.attempts + ' of 5', ''); save();
    return { err: `That code is not right — ${5 - v.attempts} attempt${5 - v.attempts === 1 ? '' : 's'} left` };
  }
  markVerified(d, k, k === 'whatsapp' ? 'WhatsApp OTP' : 'SMS OTP'); save(); return { ok: true };
}
function readReply(d, text) {
  const v = d.verify.email, t = ' ' + text.toLowerCase().replace(/[^a-z0-9 ]/g, ' ') + ' ';
  if (vstate(d, 'email').status !== 'Pending') return { err: 'No confirmation email is waiting for a reply — send one first' };
  if (!t.includes(v.ref.toLowerCase())) return { err: `The reference ${v.ref} is not in this reply. Check it is the doctor's reply to our email.` };
  const yes = /\b(yes|confirm|confirmed|correct|ok|okay|right)\b/.test(t), no = /\b(no|not mine|wrong|incorrect|not my)\b/.test(t);
  if (no && !yes) return { reject: true };
  if (yes && !no) return { ok: true };
  return { err: 'The reply is not clear — it should say YES or NO with the reference. Ask the doctor to reply again.' };
}
function verifyByToken(token, how) {
  for (const d of S.doctors) for (const k of Object.keys(VCH)) { const v = (d.verify || {})[k]; if (v && v.token === token) {
    const st = vstate(d, k).status; if (st !== 'Pending') return toast('This link is no longer valid (' + st.toLowerCase() + ')');
    markVerified(d, k, how); save(); rerender(); return toast(`${d.name}: ${VCH[k].label} confirmed (${how})`);
  } }
  toast('Link not recognised');
}
/* ---- dialogs ---- */
async function vSend(id, k) { if (await sendVerify(id, k)) { save(); rerender(); toast(`${VCH[k].ch} sent (demo) — see Contact Verification → Outbox`); } }
function vOtp(id, k) {
  const d = docById(id);
  modal(`Enter ${VCH[k].ch} code — ${esc(d.name)}`, `<div class="note mb">Ask ${esc(d.name)} for the 6-digit code received on ${VCH[k].label} ${esc(maskContact(k, d[k]))}. Never ask for it by email.</div>
    <div class="field"><label>6-digit code</label><input name="otp" inputmode="numeric" maxlength="6" autocomplete="one-time-code" style="font-size:22px;letter-spacing:8px;width:190px;text-align:center"></div>`,
    [{ t: 'Cancel' }, { t: 'Verify', pri: 1, fn: async box => { const r = await checkOtp(d, k, box.querySelector('[name=otp]').value.trim()); if (r.err) { fieldErr(box, 'otp', r.err); rerender(); return false; } rerender(); toast(`${VCH[k].label} verified for ${d.name}`); } }]);
}
function vReply(id) {
  const d = docById(id), v = d.verify.email;
  modal(`Record doctor's email reply — ${esc(d.name)}`, `<div class="note mb">Paste the doctor's reply (reference <b class="mono">${esc(v.ref)}</b>). In the full application replies to the hospital mailbox are read automatically.</div>
    <div class="field"><label>Reply text</label><textarea name="rp" rows="6" placeholder="e.g. YES ${esc(v.ref)} — this is my email"></textarea></div>`,
    [{ t: 'Cancel' }, { t: 'Check reply', pri: 1, fn: box => applyReply(d, box.querySelector('[name=rp]').value, 'Email reply', box) }]);
}
function applyReply(d, text, how, box) {
  const r = readReply(d, text);
  if (r.err) { if (box) fieldErr(box, 'rp', r.err); else toast(r.err); return false; }
  if (r.reject) { const v = d.verify.email; v.status = 'Rejected'; v.rejectedAt = stamp(); log('VERIFY-REJECTED', d.drCode, 'Email', 'Pending', 'Doctor says not theirs', 'Ref ' + v.ref); save(); rerender(); toast(`${d.name} says the email is not theirs — flagged for HR`); return; }
  markVerified(d, 'email', how); save(); rerender(); toast(`Email verified for ${d.name}`);
}
function vManual(id, k) {
  const d = docById(id);
  modal(`Confirm ${VCH[k].label} manually — ${esc(d.name)}`, `<div class="note warn mb">Use only when the doctor confirmed in person or on a call you made to a number already on record. Your name and reason are logged.</div>
    <div class="field"><label>How was it confirmed? *</label><select name="how"><option>Confirmed in person</option><option>Call-back to number on record</option><option>Signed declaration on file</option></select></div>
    <div class="field"><label>Note *</label><textarea name="nt" rows="2"></textarea></div>`,
    [{ t: 'Cancel' }, { t: 'Mark verified', pri: 1, fn: box => { const nt = box.querySelector('[name=nt]').value.trim(); if (!nt) { fieldErr(box, 'nt', 'Add a short note'); return false; }
      markVerified(d, k, 'Manual — ' + box.querySelector('[name=how]').value, nt); save(); rerender(); toast(VCH[k].label + ' marked verified — logged'); } }]);
}
function contactCard(d, k) {
  const v = vstate(d, k), ok = canVerify(k), st = v.status;
  const acts = [];
  if (st === 'No value') { if (canEditField(k)) acts.push(`<button class="btn sm pri" onclick="fixField('${d.id}','${k}')">＋ Add ${VCH[k].label}</button>`); }
  else if (ok) {
    if (st === 'Pending') {
      if (k === 'email') acts.push(`<button class="btn sm pri" onclick="vReply('${d.id}')">Record reply</button>`);
      else acts.push(`<button class="btn sm pri" onclick="vOtp('${d.id}','${k}')">Enter code</button>`);
      acts.push(`<button class="btn sm" onclick="vSend('${d.id}','${k}')">Resend</button>`);
    } else acts.push(`<button class="btn sm ${st === 'Verified' ? '' : 'pri'}" onclick="vSend('${d.id}','${k}')">${st === 'Verified' ? 'Re-verify' : k === 'email' ? '✉ Send confirmation email' : k === 'mobile' ? '📱 Send SMS link' : '🟢 Send WhatsApp code'}</button>`);
    if (st !== 'Verified') acts.push(`<button class="btn sm ghost" onclick="vManual('${d.id}','${k}')">Confirm manually</button>`);
    if (canEditField(k)) acts.push(`<button class="btn sm ghost" onclick="fixField('${d.id}','${k}')">✎ Correct</button>`);
  }
  return `<div class="card bd"><div class="row"><b>${VCH[k].label}</b><span class="sp"></span>${st === 'No value' ? '<span class="badge b-grey">not recorded</span>' : vBadge(d, k)}</div>
    <div style="font-size:15px;margin:6px 0" class="${k === 'email' ? '' : 'mono'}">${esc(d[k] || '—')}</div>
    <div class="hint" style="min-height:34px">${st === 'Verified' ? `Confirmed ${esc(v.verifiedAt)} · ${esc(v.method)} · by ${esc(v.verifiedBy)}` : st === 'Pending' ? `Sent ${esc(v.sentAt)} by ${esc(v.sentBy)} · ref <span class="mono">${esc(v.ref)}</span> · valid until ${fmtMs(v.expires)}` : st === 'Expired' ? 'The request expired without a confirmation — resend.' : st === 'Failed' ? 'Too many wrong codes — send a new one.' : st === 'Rejected' ? '<span style="color:var(--bad)">Doctor replied that this is NOT theirs — correct the value.</span>' : VCH[k].how}</div>
    <div class="row mt">${acts.join('') || '<span class="hint">View only</span>'}</div></div>`;
}

/* ---------- Contact Verification page ---------- */
let vf = { q: '', ch: '', st: '', tab: 'doctors', sel: [] };
function viewVerify() {
  const docs = L().filter(d => d.rec !== 'Rejected');
  const stat = k => { const c = {}; docs.forEach(d => { const s = vstate(d, k).status; c[s] = (c[s] || 0) + 1; }); return c; };
  const q = vf.q.toLowerCase();
  const rows = docs.filter(d => (!q || (d.name + ' ' + d.drCode + ' ' + (d.email || '') + ' ' + (d.mobile || '') + ' ' + (d.whatsapp || '')).toLowerCase().includes(q))
    && (!vf.st || (vf.ch ? vstate(d, vf.ch).status === vf.st : Object.keys(VCH).some(k => vstate(d, k).status === vf.st))));
  vf.sel = vf.sel.filter(id => rows.some(d => d.id === id));
  const canAny = Object.keys(VCH).some(canVerify);
  $('#view').innerHTML = `<div class="note warn mb"><b>Demo mode:</b> nothing is actually sent. Messages appear in the <a href="#" onclick="vf.tab='outbox';VIEWS.verify();return false">Outbox</a>, where you can act out the doctor's reply. Live sending needs the hospital's email, SMS (DLT) and WhatsApp Business accounts — see Settings.</div>
  <div class="grid g3 mb">${Object.keys(VCH).map(k => { const c = stat(k), withV = docs.length - (c['No value'] || 0), ver = c.Verified || 0;
    return `<div class="card bd"><div class="row"><b>${VCH[k].label}</b><span class="sp"></span><span class="hint">${VCH[k].ch}</span></div>
      <div class="row" style="align-items:baseline;gap:6px;margin:4px 0"><span style="font-size:24px;font-weight:650;color:var(--ok)">${withV ? Math.round(ver / withV * 100) : 0}%</span><span class="hint">verified · ${ver} of ${withV} recorded</span></div>
      <div class="bar"><i style="width:${withV ? ver / withV * 100 : 0}%;background:#16a34a"></i></div>
      <div class="chips mt">${['Pending', 'Not verified', 'Expired', 'Failed', 'Rejected', 'No value'].filter(s => c[s]).map(s => `<span class="chip ${vf.ch === k && vf.st === s ? 'on' : ''}" onclick="vf.ch='${k}';vf.st='${s}';vf.tab='doctors';VIEWS.verify()"><span class="dot" style="background:${{ Pending: '#3b82f6', 'Not verified': '#94a3b8', Expired: '#d97706', Failed: '#dc2626', Rejected: '#dc2626', 'No value': '#cbd5e1' }[s]}"></span>${s === 'No value' ? 'not recorded' : s.toLowerCase()} ${c[s]}</span>`).join('')}</div>
      <div class="hint mt">${VCH[k].how}</div></div>`; }).join('')}</div>
  <div class="card"><div class="tabs">${[['doctors', 'Doctors'], ['outbox', `Outbox (demo) <span class="badge b-grey">${S.outbox.length}</span>`]].map(([t, l]) => `<button class="${vf.tab === t ? 'on' : ''}" onclick="vf.tab='${t}';VIEWS.verify()">${l}</button>`).join('')}</div>
  ${vf.tab === 'outbox' ? outboxHtml() : `<div class="filters">
    <input id="vfq" placeholder="Search doctor, email, number…" value="${esc(vf.q)}" style="width:240px">
    <select id="vfch"><option value="">Any channel</option>${Object.keys(VCH).map(k => `<option value="${k}" ${vf.ch === k ? 'selected' : ''}>${VCH[k].label}</option>`).join('')}</select>
    <select id="vfst"><option value="">Any status</option>${['Not verified', 'Pending', 'Expired', 'Failed', 'Rejected', 'Verified', 'No value'].map(s => `<option ${vf.st === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
    ${vf.q || vf.ch || vf.st ? `<button class="btn ghost" onclick="vf.q='';vf.ch='';vf.st='';VIEWS.verify()">Clear</button>` : ''}</div>
    ${canAny && vf.sel.length ? `<div class="filters" style="background:var(--teal-l)"><b>${vf.sel.length} selected</b><span class="hint">Send to those not yet verified:</span>${Object.keys(VCH).filter(canVerify).map(k => `<button class="btn pri sm" onclick="bulkVerify('${k}')">${k === 'email' ? '✉ Confirmation email' : k === 'mobile' ? '📱 SMS link' : '🟢 WhatsApp code'}</button>`).join('')}<button class="btn ghost sm" onclick="vf.sel=[];VIEWS.verify()">Clear</button></div>` : ''}
    <div class="tbl-wrap"><table class="sticky1"><thead><tr>${canAny ? `<th style="width:30px"><input type="checkbox" id="vfAll" ${rows.length && vf.sel.length === rows.length ? 'checked' : ''}></th>` : ''}<th>Doctor</th><th>Email</th><th>Mobile</th><th>WhatsApp</th><th></th></tr></thead><tbody>
    ${rows.map(d => `<tr>${canAny ? `<td><input type="checkbox" class="vfC" data-id="${d.id}" ${vf.sel.includes(d.id) ? 'checked' : ''}></td>` : ''}<td><b>${esc(d.name)}</b><div class="mono mute">${esc(d.drCode)}</div></td>
      ${Object.keys(VCH).map(k => `<td>${d[k] ? `<div class="${k === 'email' ? 'small' : 'mono'}">${esc(d[k])}</div>${vBadge(d, k)}` : '<span class="mute">—</span>'}</td>`).join('')}
      <td><button class="btn sm" onclick="openDoc('${d.id}','Contacts')">Open</button></td></tr>`).join('') || `<tr><td colspan="6">${emptyState('No doctors match')}</td></tr>`}
    </tbody></table></div><div class="filters" style="border-top:1px solid var(--line);border-bottom:0"><span class="hint">${rows.length} doctors · a confirmation applies to the exact value — if the email or number is changed later it must be confirmed again.</span></div>`}</div>`;
  if (vf.tab === 'doctors') {
    $('#vfq').onchange = e => { vf.q = e.target.value; VIEWS.verify(); };
    $('#vfch').onchange = e => { vf.ch = e.target.value; VIEWS.verify(); };
    $('#vfst').onchange = e => { vf.st = e.target.value; VIEWS.verify(); };
    document.querySelectorAll('.vfC').forEach(cb => cb.onchange = () => { vf.sel = cb.checked ? [...vf.sel, cb.dataset.id] : vf.sel.filter(x => x !== cb.dataset.id); VIEWS.verify(); });
    const all = $('#vfAll'); if (all) all.onchange = () => { vf.sel = all.checked ? rows.map(d => d.id) : []; VIEWS.verify(); };
  }
};
async function bulkVerify(k) {
  let sent = 0, skip = 0;
  for (const id of vf.sel) { const d = docById(id), st = vstate(d, k).status; if (['No value', 'Verified', 'Pending'].includes(st)) { skip++; continue; } if (await sendVerify(id, k, true)) sent++; else skip++; }
  vf.sel = []; save(); rerender(); toast(`${sent} ${VCH[k].ch} message${sent === 1 ? '' : 's'} sent (demo)${skip ? ` · ${skip} skipped (no value, already verified or pending)` : ''}`);
}
function outboxHtml() {
  if (!S.outbox.length) return emptyState('Outbox is empty', 'Messages you send for verification appear here.');
  return `<div class="bd"><div class="note mb">Demo only — these messages were <b>not</b> delivered. Use the “Act out doctor” buttons to test each confirmation path. Codes are shown here only because this is demo mode.</div>
  ${S.outbox.slice(0, 60).map(m => { const d = docById(m.docId); if (!d) return ''; const v = (d.verify || {})[m.ch]; const live = v && v.token === m.token; const st = live ? vstate(d, m.ch).status : 'Superseded';
    return `<div class="card" style="margin-bottom:10px"><div class="row" style="padding:9px 12px;border-bottom:1px solid var(--line)"><span class="badge ${{ email: 'b-info', mobile: 'b-pur', whatsapp: 'b-ok' }[m.ch]}">${VCH[m.ch].ch}</span><b>${esc(d.name)}</b><span class="mono mute">${esc(m.to)}</span><span class="sp"></span><span class="hint">${m.at} · by ${esc(m.by)}</span><span class="badge ${VST[st] || 'b-grey'}">${st}</span></div>
      <div class="grid" style="grid-template-columns:1fr 250px;gap:0"><pre style="margin:0;padding:10px 12px;white-space:pre-wrap;font:12px Consolas,monospace;background:#fafbfc;max-height:190px;overflow:auto">${esc(m.body)}</pre>
      <div class="bd" style="border-left:1px solid var(--line)">${m.otpDemo ? `<div class="hint">Demo code</div><div class="mono" style="font-size:20px;letter-spacing:4px">${m.otpDemo}</div>` : `<div class="hint">Reference</div><div class="mono" style="font-size:18px">${esc(m.ref)}</div>`}
      ${st === 'Pending' ? `<div class="sec">Act out doctor</div><div style="display:flex;flex-direction:column;gap:5px">${m.ch === 'email'
        ? `<button class="btn sm" onclick="simReply('${m.id}','YES')">Replies “YES ${esc(m.ref)}”</button><button class="btn sm" onclick="simReply('${m.id}','NO')">Replies “NO ${esc(m.ref)}”</button><button class="btn sm" onclick="verifyByToken('${m.token}','Email link')">Clicks the link</button>`
        : m.ch === 'mobile' ? `<button class="btn sm" onclick="verifyByToken('${m.token}','SMS link (auto)')">Taps the SMS link (auto-confirm)</button><button class="btn sm" onclick="vOtp('${d.id}','mobile')">Tells you the code → enter it</button>`
        : `<button class="btn sm" onclick="vOtp('${d.id}','whatsapp')">Tells you the code → enter it</button>`}</div>` : ''}</div></div></div>`; }).join('')}</div>`;
}
function simReply(mid, word) {
  const m = S.outbox.find(x => x.id === mid), d = docById(m.docId);
  const text = word === 'YES' ? `Dear team,\n\nYES ${m.ref} — this is my email.\n\nRegards,\n${d.name}` : `NO ${m.ref}. This is not my email address.`;
  applyReply(d, text, 'Email reply (demo)');
}

/* =====================================================================
   SHELL
   ===================================================================== */
const NAV = [
  ['Overview', [['home', '▦', 'Dashboard'], ['work', '☑', 'My Work', () => myIssues().length + myApprovals().length, true], ['approvals', '✔', 'Approvals', () => pendingApprovals().length, true]]],
  ['Doctors', [['master', '☰', 'Doctor Master', () => L().length], ['monthly', '▥', 'Monthly Status'], ['loa', '⏱', 'LOA Tracker'], ['codes', '⇄', 'Code Mapping'], ['dups', '⧉', 'Duplicates & Merge', () => findDupPairs().filter(p => p.strength >= 3).length, true]]],
  ['Compliance', [['nc', '⚑', 'Non-compliance', () => openIssues().length], ['verify', '✆', 'Contact Verification'], ['docs', '🗎', 'Documents'], ['bulk', '⇪', 'Templates & Upload'], ['audit', '≡', 'Change Log']]],
  ['Admin', [['users', '👥', 'Users & Roles'], ['agent', '⚙', 'Debug Agent'], ['ai', '✦', 'AI Assistant'], ['settings', '⚒', 'Settings']]]
];
const TITLES = { dups: 'Duplicate doctors — compare & merge', home: 'Dashboard', work: 'My Work', approvals: 'Approvals (maker-checker)', master: 'Doctor Master', monthly: 'Month-wise Status', loa: 'LOA Tracker', codes: 'Code Mapping', nc: 'Non-compliance', verify: 'Contact Verification — email, mobile, WhatsApp', docs: 'Documents', bulk: 'Templates & Bulk Upload', audit: 'Change Log (audit trail)', users: 'Users & Roles', agent: 'Debug & Correction Agent', ai: 'AI Assistant', settings: 'Settings' };
function renderNav() {
  $('#nav').innerHTML = NAV.map(([g, items]) => `<div class="grp">${g}</div>` + items.map(([k, ic, l, c, red]) => {
    const n = c ? c() : 0;
    return `<a data-k="${k}" class="${cur === k ? 'on' : ''}"><span class="ic">${ic}</span>${l}${c && (n || !red) ? `<span class="cnt ${red && n ? 'red' : ''}">${n}</span>` : ''}</a>`;
  }).join('')).join('');
  document.querySelectorAll('#nav a').forEach(a => a.onclick = () => go(a.dataset.k));
}
function renderTop() {
  const maxYm = shiftYm(CUR_YM, 1);
  const years = []; for (let y = +FIRST_YM.slice(0, 4); y <= +maxYm.slice(0, 4); y++) years.push(y);
  $('#py').innerHTML = years.map(y => `<option ${+PERIOD.slice(0, 4) === y ? 'selected' : ''}>${y}</option>`).join('');
  $('#pm').innerHTML = MONTH_FULL.map((m, i) => { const ym = PERIOD.slice(0, 4) + '-' + pad(i + 1); return `<option value="${pad(i + 1)}" ${PERIOD.slice(5) === pad(i + 1) ? 'selected' : ''} ${ym > maxYm || ym < FIRST_YM ? 'disabled' : ''}>${m}</option>`; }).join('');
  const u = me();
  if (SYNC.mode === 'production') {   // signed in with a password: no switching users
    const who = $('.who'); who.innerHTML = `<div class="avatar" id="av" title="Signed in as ${esc(u.name)} — ${esc(u.role)}"></div><div class="whoname"><b title="${esc(u.username)}">${esc(u.name)}</b><small>${esc(u.role)}</small></div><button class="btn sm" onclick="changePassword()" title="Change password">🔑</button><button class="btn sm" onclick="signOut()">Sign out</button>`;
  } else $('#user').innerHTML = S.users.filter(x => x.active).map(x => `<option value="${x.id}" ${x.id === u.id ? 'selected' : ''}>${esc(x.name)} — ${x.role}</option>`).join('');
  $('#av').textContent = u.name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
}
function setPeriod(ym) {
  const maxYm = shiftYm(CUR_YM, 1);
  if (ym > maxYm) ym = maxYm; if (ym < FIRST_YM) ym = FIRST_YM;
  PERIOD = ym; renderTop(); rerender();
}
function go(k, opts = {}) {
  cur = k; renderNav();
  $('#title').textContent = TITLES[k]; $('#crumb').textContent = 'Home / ' + TITLES[k] + ' · ' + ymLong(PERIOD);
  VIEWS[k](opts); $('.content').scrollTop = 0;
}
function rerender() {
  renderNav(); $('#crumb').textContent = 'Home / ' + TITLES[cur] + ' · ' + ymLong(PERIOD);
  const sc = $('.content').scrollTop; VIEWS[cur]({}); $('.content').scrollTop = sc;
  if (DR.id && !DR.edit) renderDrawer();
  if ($('#viewer').classList.contains('open')) renderViewer();
}

/* =====================================================================
   VIEWS
   ===================================================================== */
const VIEWS = { verify: () => viewVerify() };

/* ---------- Dashboard ---------- */
function stackChart(endYm) {
  const months = []; for (let i = 11; i >= 0; i--) { const ym = shiftYm(endYm, -i); if (ym >= FIRST_YM) months.push(ym); }
  const total = L().length;
  return `<div class="stack">${months.map(ym => {
    const cnt = {}; L().forEach(d => { const r = rec(d, ym); const s = r ? r.s : ''; cnt[s] = (cnt[s] || 0) + 1; });
    const segs = [...MONTHLY_ST, ''].map(s => cnt[s] ? `<i style="height:${cnt[s] / total * 100}%;background:${ST_META[s].col}" title="${ymLabel(ym)} · ${s || 'Not recorded'}: ${cnt[s]}"></i>` : '').join('');
    return `<div class="col ${ym === PERIOD ? 'cur' : ''}" onclick="setPeriod('${ym}');go('monthly')"><div class="bars">${segs}</div><span>${MON[+ym.slice(5) - 1]}<br>${ym.slice(2, 4)}</span></div>`;
  }).join('')}</div><div class="legend mt">${MONTHLY_ST.map(s => `<span><i style="background:${ST_META[s].col}"></i>${s}</span>`).join('')}<span><i style="background:${ST_META[''].col}"></i>Not recorded</span></div>`;
}
VIEWS.home = () => {
  const ym = PERIOD, u = me(), docs = L();
  const cnt = {}; let nrec = 0; docs.forEach(d => { const r = rec(d, ym); if (r) cnt[r.s] = (cnt[r.s] || 0) + 1; else nrec++; });
  const iss = openIssues(), by = o => iss.filter(i => i.owner === o).length;
  const mism = docs.filter(d => { const r = rec(d, ym); return r && checkMonth(d, ym, r.s); }).length;
  const soon = docs.filter(d => ['d30', 'd60', 'expired'].includes(loaFlag(d).k)).sort((a, b) => (a.end || '').localeCompare(b.end || '')).slice(0, 7);
  const avg = docs.length ? Math.round(docs.reduce((s, d) => s + completeness(d), 0) / docs.length) : 0;
  const hr = new Date().getHours(), greet = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
  const mw = myIssues().length + myApprovals().length;
  $('#view').innerHTML = `
  <div class="hello"><div><h2>${greet}, ${esc(u.name.split(' ')[0])}</h2><div class="sub">${u.role} · showing <b>${ymLong(ym)}</b> — change the month at the top</div></div><span class="sp"></span>
    ${mw ? `<button class="btn pri lg" onclick="go('work')">☑ My Work · ${mw} item${mw === 1 ? '' : 's'}</button>` : ''}</div>
  ${REAL ? (() => { const all = docs.flatMap(d => Object.values(S.files[d.id] || {}).flat().filter(v => v.folder && !v.deleted)), low = all.filter(v => v.conf === 'low').length,
      cv = docs.filter(d => hasFile(d, 'Resume')).length, edu = docs.filter(d => EDU_DOCS.some(t => hasFile(d, t))).length, q = docs.filter(d => d.qual).length;
    return `<div class="sec" style="margin-top:0">Doctor Master database</div><div class="grid g6 kpis">
      ${kpi('Doctors', docs.length, 'from Doctors Master folder', 'hero', "go('master')", 'Open the Doctor Master list')}
      ${kpi('Attachments', all.length.toLocaleString('en-IN'), 'files linked to doctors', '', "go('docs')", 'Open Documents')}
      ${kpi('Resume / CV on file', cv, Math.round(cv / docs.length * 100) + '% of doctors', cv / docs.length > .8 ? 'ok' : 'warn', "go('master',{edu:'nocv'})", 'Doctors without a CV')}
      ${kpi('Education certificates', edu, 'doctors with at least one', edu / docs.length > .8 ? 'ok' : 'warn', "go('master',{edu:'noedu'})", 'Doctors without education certificates')}
      ${kpi('Qualification known', q, (docs.length - q) + ' still to fill in', q / docs.length > .8 ? 'ok' : 'warn', "go('master',{edu:'noqual'})", 'Doctors with no qualification recorded')}
      ${kpi('Files to check', low.toLocaleString('en-IN'), 'type guessed from file name', low ? 'warn' : 'ok', "go('docs',{tab:'review'})", 'Open the review list')}</div>`; })() : ''}
  <div class="sec">Month-wise status — ${ymLong(ym)}</div>
  <div class="grid g6">${MONTHLY_ST.map(s => kpi(stBadge(s), cnt[s] || 0, ST_META[s].tip, '', `go('monthly',{st:'${s}'})`, 'Click to see these doctors')).join('')}</div>
  ${nrec ? `<div class="note warn mt">${nrec} doctor${nrec === 1 ? ' has' : 's have'} no status recorded for ${ymLong(ym)}. <a href="#" onclick="go('monthly',{st:'__none'});return false">Record now →</a></div>` : ''}
  <div class="grid g3 mt">
    <div class="card" style="grid-column:span 2"><div class="hd"><h3>Status trend — 12 months</h3><span class="sp"></span><span class="sub">click a month to open it</span></div><div class="bd">${stackChart(ym)}</div></div>
    <div class="card"><div class="hd"><h3>Open non-compliances</h3><span class="sp"></span><button class="btn sm" onclick="go('nc')">Open</button></div><div class="bd">
      ${Object.entries(OWNERS).map(([o, l]) => `<div class="hbar" onclick="go('nc',{owner:'${o}'})"><span><span class="badge ${OWNER_BADGE[o]}">${l}</span></span><div class="bar"><i style="width:${by(o) / Math.max(1, iss.length) * 100}%;background:${{ fin: '#3b82f6', med: '#7c3aed', hr: '#d97706' }[o]}"></i></div><b>${by(o)}</b></div>`).join('')}
      <div class="sec">Data quality</div>
      <div class="hbar" onclick="go('docs',{tab:'missing'})"><span>Doc completeness</span><div class="bar"><i style="width:${avg}%;background:${avg > 80 ? '#16a34a' : '#d97706'}"></i></div><b>${avg}%</b></div>
      <div class="hbar" onclick="go('monthly',{only:'check'})"><span>Status vs LOA mismatches ${DER}</span><div class="bar"><i style="width:${Math.min(100, mism * 5)}%;background:#dc2626"></i></div><b>${mism}</b></div>
    </div></div>
  </div>
  <div class="grid g2 mt">
    <div class="card"><div class="hd"><h3>Needs attention</h3></div><div class="bd" style="display:flex;flex-direction:column;gap:8px">
      ${att('✔', pendingApprovals().length + ' approvals waiting', 'Bank, LOA, status and import changes', "go('approvals')", 'b-warn')}
      ${att('▥', mism + ' status / LOA mismatches in ' + ymLabel(ym), 'e.g. LIVE while LOA has expired', "go('monthly',{only:'check'})", 'b-bad')}
      ${att('⚑', by('med') + ' medical · ' + by('hr') + ' HR items open', 'MMC, indemnity, certificates · empanelment, resume, contact', "go('nc')", 'b-pur')}
      ${att('⇄', L().filter(d => !d.gl).length + ' doctors without Sun Code · ' + L().filter(d => !d.drCode).length + ' without Dr Code', 'Map HIS and SUN codes', "go('codes')", 'b-bad')}
      ${REAL ? att('🎓', L().filter(d => !hasFile(d, 'Resume')).length + ' doctors without a CV', 'Resume & education certificates', "go('master',{edu:'nocv'})", 'b-warn') : ''}
      ${REAL ? att('⧉', L().filter(d => d.dup).length + ' possible duplicate doctor folders', 'Same doctor, spelling differs — merge or keep', "go('master',{edu:'dup'})", 'b-warn') : ''}
    </div></div>
    <div class="card"><div class="hd"><h3>Next LOA expiries</h3>${DER}<span class="sp"></span><button class="btn sm" onclick="go('loa')">LOA Tracker</button></div>
      ${soon.length ? `<table><tbody>${soon.map(d => `<tr class="click" onclick="openDoc('${d.id}')"><td><b>${esc(d.name)}</b><div class="mono mute">${esc(d.drCode)}</div></td><td>${fmt(d.end)}</td><td><span class="badge ${loaFlag(d).c}">${daysTo(d.end) < 0 ? Math.abs(daysTo(d.end)) + ' days ago' : 'in ' + daysTo(d.end) + ' days'}</span></td></tr>`).join('')}</tbody></table>` : `<div class="bd">${emptyState('No LOA end dates entered yet', REAL ? docs.filter(d => loaFlag(d).k === 'nodates').length + ' doctors have an LOA file in their folder — enter the dates to start tracking expiries.' : '')}</div>`}</div>
  </div>`;
};
const att = (ic, t, s, on, c) => `<div class="row" style="padding:9px 11px;border:1px solid var(--line);border-radius:8px;cursor:pointer" onclick="${on}"><span class="badge ${c}">${ic}</span><div><b>${t}</b><div class="hint">${s}</div></div><span class="sp"></span>›</div>`;

/* ---------- My Work ---------- */
let wkKind = '';
VIEWS.work = () => {
  const u = me(), ap = myApprovals(); let list = myIssues();
  const kinds = { '': 'All', doc: 'Documents', field: 'Fields', docv: 'Verify vs document', loa: 'LOA' };
  const counts = k => k ? list.filter(i => i.kind === k).length : list.length;
  if (wkKind) list = list.filter(i => i.kind === wkKind);
  const sevOrder = { high: 0, med: 1, low: 2 };
  list.sort((a, b) => sevOrder[a.sev] - sevOrder[b.sev] || a.d.name.localeCompare(b.d.name));
  $('#view').innerHTML = `
  <div class="note info mb">Signed in as <b>${esc(u.name)}</b> (${u.role}). ${u.queue === 'none' ? 'This role is read-only — there is no work queue.' : u.queue === 'all' ? 'You see open items for all owners.' : `You see items owned by <b>${OWNERS[u.queue]}</b>.`} Items close on their own once the document is uploaded or the field is fixed.</div>
  ${ap.length ? `<div class="card mb"><div class="hd"><h3>Waiting for your approval</h3><span class="badge b-warn">${ap.length}</span><span class="sp"></span><button class="btn sm pri" onclick="go('approvals')">Review all</button></div>
    <table><tbody>${ap.slice(0, 5).map(a => `<tr><td class="mono">${a.id}</td><td>${esc(a.title)}</td><td>${a.docId ? esc(docById(a.docId).name) : ''}</td><td class="mute">by ${esc(a.by)} · ${a.at}</td></tr>`).join('')}</tbody></table></div>` : ''}
  ${u.queue === 'none' ? '' : `<div class="card"><div class="filters"><b>Your non-compliance queue</b><div class="chips">${Object.entries(kinds).map(([k, l]) => `<span class="chip ${wkKind === k ? 'on' : ''}" onclick="wkKind='${k}';VIEWS.work()">${l} <span style="opacity:.6">${counts(k)}</span></span>`).join('')}</div><span class="sp"></span>
    <button class="btn" onclick="reminderDraft('${u.queue}')">✉ Draft reminder</button></div>
    <div class="tbl-wrap tall">${issueTable(list, 'work')}</div></div>`}`;
};

/* ---------- Approvals ---------- */
let apTab = 'Pending';
VIEWS.approvals = () => {
  const list = S.approvals.filter(a => apTab === 'Pending' ? a.status === 'Pending' : a.status !== 'Pending');
  $('#view').innerHTML = `<div class="note mb">Maker-checker: changes to bank details, PAN, Sun Code, LOA, new joinings, imports and LIVE-without-LOA statuses apply only after approval. <b>The person who raised a request cannot approve it.</b> ${can('approve') ? '' : '<br>Your role cannot approve.'}</div>
  <div class="card"><div class="tabs">${['Pending', 'History'].map(t => `<button class="${apTab === t ? 'on' : ''}" onclick="apTab='${t}';VIEWS.approvals()">${t}${t === 'Pending' ? ` <span class="badge b-warn">${pendingApprovals().length}</span>` : ''}</button>`).join('')}</div>
  ${list.length ? `<div class="tbl-wrap tall"><table><thead><tr><th>Ref</th><th>Request</th><th>Doctor / subject</th><th>What changes</th><th>Raised by</th><th>Reason</th><th>${apTab === 'Pending' ? 'Decision' : 'Outcome'}</th></tr></thead><tbody>
  ${list.map(a => { const d = a.docId && docById(a.docId); const mine = a.by === me().username;
    return `<tr><td class="mono">${a.id}</td><td><b>${esc(a.title)}</b></td><td>${d ? `<a href="#" onclick="openDoc('${d.id}');return false">${esc(d.name)}</a><div class="mono mute">${esc(d.drCode)}</div>` : esc(a.file || (a.items ? a.items.length + ' doctors' : ''))}</td>
    <td class="wrap small">${approvalSummary(a)}</td><td>${esc(a.by)}<div class="hint">${a.at}</div></td><td class="wrap small">${esc(a.reason || '—')}</td>
    <td>${a.status === 'Pending' ? `<button class="btn sm pri" ${can('approve') && !mine ? `onclick="decide('${a.id}','Approved')"` : `disabled title="${mine ? 'You raised this — another approver must check it' : 'Your role cannot approve'}"`}>Approve</button> <button class="btn sm dan" ${can('approve') && !mine ? `onclick="decide('${a.id}','Rejected')"` : 'disabled'}>Reject</button>`
      : `<span class="badge ${a.status === 'Approved' ? 'b-ok' : 'b-bad'}">${a.status}</span><div class="hint">${esc(a.decidedBy || '')} · ${a.decidedAt || ''}</div>${a.comment ? `<div class="hint">${esc(a.comment)}</div>` : ''}`}</td></tr>`; }).join('')}</tbody></table></div>` : emptyState(apTab === 'Pending' ? 'Nothing waiting for approval' : 'No decisions yet')}</div>`;
};
function approvalSummary(a) {
  if (a.kind === 'edit') return a.changes.map(c => `${COL[c.key].label}: <span class="mute">${esc(showVal(c.key, c.old, true))}</span> → <b>${esc(showVal(c.key, c.neu, true))}</b>`).join('<br>');
  if (a.kind === 'merge') { const k = docById(a.keep), d = docById(a.dup); return `Retain <b>${esc(k.name)}</b> ${esc(k.drCode || k.id)} · remove duplicate <b>${esc(d.name)}</b> ${esc(d.drCode || d.id)}<br>Fill ${a.take.length} field(s) from the duplicate: ${esc(a.take.map(x => (COL[x] || {}).label || x).join(', ') || 'none')}<br><span class="hint">${esc(a.reason)}</span>`; }
  if (a.kind === 'new') { const d = docById(a.docId); return `New doctor ${esc(d.name)} · ${esc(d.drCode)} · Sun Code ${esc(d.gl || '—')} · ${esc(d.spec || '')}`; }
  if (a.kind === 'monthly') return `${a.items.length} doctor(s) → <b>LIVE</b> for ${ymLabel(a.ym)} although LOA is not valid`;
  if (a.kind === 'doc') return `${esc(a.docType)} · <b>${esc(a.fileName)}</b> · photo taken on a phone, held in Pending approval. Not filed to the doctor until you approve.`;
  if (a.kind === 'note') return esc(a.text || '');
  if (a.kind === 'import') return `${a.rows.length} row(s) from <b>${esc(a.file)}</b> — ${a.mode === 'new' ? 'new joinings' : a.rows.reduce((s, r) => s + r.changes.length, 0) + ' field changes'}`;
  return '';
}
/* Phone photo decision: the server moves the file (Pending approval -> Uploaded or Rejected) first.
   The document is filed to the doctor only after the server confirms. */
async function docDecide(a, verdict, c) {
  let j;
  try {
    const r = await fetch('/api/pending/decide', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-User': encodeURIComponent(me().username) }, body: JSON.stringify({ path: a.path, verdict }) });
    j = await r.json();
    if (!r.ok) { toast('Not done: ' + (j.error || r.status)); return; }
  } catch (e) { toast('Server not reachable. Nothing was filed. Try again when the server is back.'); return; }
  a.status = verdict; a.decidedBy = me().username; a.decidedAt = stamp(); a.comment = c;
  const d = docById(a.docId);
  if (verdict === 'Approved') {
    const m = S.files[d.id] || (S.files[d.id] = {}), arr = m[a.docType] || (m[a.docType] = []);
    const v = (arr.length ? Math.max(...arr.map(x => x.v)) : 0) + 1;
    arr.push({ v, name: a.fileName, size: a.size, mime: mimeOf((a.fileName.split('.').pop() || '').toLowerCase()), sha: a.sha, by: a.by, at: a.at, key: null, path: j.path, sample: false, expiry: a.exp, remark: a.rm });
    d.docs[a.docType] = true;
    log('UPLOAD', d.drCode || d.id, a.docType, 'v' + v, 'v' + v + ' · ' + a.fileName + ' (phone photo, approved ' + a.id + ')', a.rm);
  }
  log(verdict.toUpperCase(), d.drCode || d.id, a.id + ' ' + a.title, '', verdict, c);
  save(); rerender();
  toast(`${a.id} ${verdict.toLowerCase()}${verdict === 'Approved' ? ': filed to ' + d.name : ': kept in Rejected'}`);
}
function decide(id, verdict) {
  const a = S.approvals.find(x => x.id === id);
  modal(`${verdict === 'Approved' ? 'Approve' : 'Reject'} ${a.id}`, `<div class="note mb">${esc(a.title)}<br>${approvalSummary(a)}</div><div class="field"><label>Comment * (goes to the change log)</label><textarea name="c" rows="3"></textarea></div>`,
    [{ t: 'Cancel' }, { t: 'Confirm ' + verdict.toLowerCase(), pri: verdict === 'Approved', dan: verdict !== 'Approved', fn: box => {
      const c = box.querySelector('[name=c]').value.trim(); if (!c) { fieldErr(box, 'c', 'Please add a comment'); return false; }
      if (a.kind === 'doc') return docDecide(a, verdict, c);   // phone photo: the server moves the file first
      a.status = verdict; a.decidedBy = me().username; a.decidedAt = stamp(); a.comment = c;
      if (verdict === 'Approved') applyApproval(a);
      else { if (a.kind === 'new') docById(a.docId).rec = 'Rejected'; const im = S.imports.find(x => x.id === a.id); if (im) im.status = 'Rejected'; }
      log(verdict.toUpperCase(), a.docId ? docById(a.docId).drCode : '', a.id + ' ' + a.title, '', verdict, c);
      save(); rerender(); toast(`${a.id} ${verdict.toLowerCase()}`);
    } }]);
}
function applyApproval(a) {
  if (a.kind === 'edit') { const d = docById(a.docId); a.changes.forEach(c => { setVal(d, c.key, c.neu); log('UPDATE', d.drCode, COL[c.key].label, showVal(c.key, c.old), showVal(c.key, c.neu), 'Approved ' + a.id); }); }
  if (a.kind === 'new') { const d = docById(a.docId); d.rec = 'Active'; log('CREATE', d.drCode, 'New joining', '', d.name, 'Approved ' + a.id); }
  if (a.kind === 'monthly') a.items.forEach(it => { const d = docById(it.id); (S.monthly[d.id] || (S.monthly[d.id] = {}))[a.ym] = { s: a.s, r: a.reason + ' (approved ' + a.id + ')', by: a.by, at: stamp() }; if (a.ym === CUR_YM) d.pay = a.s; log('MONTHLY-STATUS', d.drCode, 'Status ' + ymLabel(a.ym), it.old || 'not recorded', a.s, 'Approved ' + a.id); });
  if (a.kind === 'import') applyImport(a);
  if (a.kind === 'merge') applyMerge(a);
}

/* ---------- Doctor Master ---------- */
let mState = { q: '', type: '', loa: '', tl: '', view: 'All doctors', sort: 'name', dir: 1, groups: REAL ? ['core'] : ['core', 'loa'], missingPan: 0, rec: '', edu: '' };
const SAVED_BUILTIN = { 'All doctors': {}, 'Fixed': { type: 'Fixed' }, 'Visiting': { type: 'Visiting' }, 'No CV': { edu: 'nocv' }, 'No education certificates': { edu: 'noedu' }, 'Qualification unknown': { edu: 'noqual' }, 'Possible duplicates': { edu: 'dup' }, 'Check folder match': { edu: 'match' }, 'No folder (MASTER only)': { edu: 'nofolder' }, 'Invalid LOA': { loa: 'Invalid' }, 'No agreement': { loa: 'Agreement Not Available' }, 'Missing PAN': { missingPan: 1 }, 'Pending approval': { rec: 'Pending approval' } };
const EDU_FILTER = { nocv: d => !hasFile(d, 'Resume'), noedu: d => !EDU_DOCS.some(t => hasFile(d, t)), noqual: d => !d.qual, dup: d => !!d.dup, match: d => !!d.matchNote, nofolder: d => !!d.noFolder };
const savedViews = () => ({ ...SAVED_BUILTIN, ...(S.views || {}) });
const FIRST_COLS = ['title', 'name', 'spec', 'qual'];   // F-pattern: the doctor's name is the first thing the eye lands on in every row
const shownCols = () => { const c = COLS.filter(x => mState.groups.includes(x.grp) || (REAL && FIRST_COLS.includes(x.key))); return [...FIRST_COLS.map(k => c.find(x => x.key === k)).filter(Boolean), ...c.filter(x => !FIRST_COLS.includes(x.key))]; };
VIEWS.master = (o = {}) => {
  if (o.loa) Object.assign(mState, { loa: o.loa, view: '' });
  if (o.edu) { const v = Object.keys(SAVED_BUILTIN).find(k => SAVED_BUILTIN[k].edu === o.edu); Object.assign(mState, { q: '', type: '', loa: '', tl: '', missingPan: 0, rec: '', edu: o.edu, view: v || '' }); }
  if (o.q != null) mState.q = o.q;
  const sv = savedViews();
  $('#view').innerHTML = `<div class="card">
    <div class="filters">
      <input id="mq" placeholder="Search name, code, PAN, MMC, email…" value="${esc(mState.q)}" style="width:250px">
      <select id="mtype"><option value="">All types</option>${['Visiting', 'Fixed', 'Locum'].map(t => `<option ${mState.type === t ? 'selected' : ''}>${t}</option>`).join('')}</select>
      <select id="mloa"><option value="">All LOA status</option>${LOA_LIST.map(t => `<option ${mState.loa === t ? 'selected' : ''}>${t}</option>`).join('')}</select>
      ${REAL ? `<select id="mspec"><option value="">All specialities</option>${SPEC.map(t => `<option ${mState.spec === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>` : `<select id="mtl"><option value="">All team leaders</option>${TL.map(t => `<option ${mState.tl === t ? 'selected' : ''}>${t}</option>`).join('')}</select>`}
      <span class="sp"></span>
      <button class="btn" onclick="exportMaster()" title="All MASTER columns — PAN, Aadhaar and account number masked in the export">⭳ Export CSV</button>
      <button class="btn pri" ${can('edit_master') && me().scope === 'all' ? 'onclick="newJoining()"' : 'disabled title="Your role cannot add doctors"'}>＋ New joining</button>
    </div>
    <div class="filters" style="padding-top:6px;padding-bottom:6px">
      <span class="hint">Views:</span><div class="chips">${Object.keys(sv).map(v => `<span class="chip ${mState.view === v ? 'on' : ''}" data-v="${esc(v)}">${esc(v)}</span>`).join('')}<span class="chip" onclick="saveView()">＋ Save current</span></div>
    </div>
    <div class="filters" style="padding-top:6px;padding-bottom:6px">
      <span class="hint">Columns:</span><div class="chips">${Object.entries(COL_GROUPS).map(([g, l]) => `<span class="chip ${mState.groups.includes(g) ? 'on' : ''}" data-g="${g}">${l} <span style="opacity:.6">${COLS.filter(c => c.grp === g).length}</span></span>`).join('')}<span class="chip" data-g="*">All ${COLS.length}</span></div>
      <span class="sp"></span><span class="hint"><span class="kbd">↑</span><span class="kbd">↓</span> move · <span class="kbd">Enter</span> open · red <b>missing ✎</b> = click to fill · drag a column edge to resize, double-click to fit</span><button class="btn sm ghost" onclick="resetColWidths('id:mt')" title="Back to automatic column widths">↺ Reset column widths</button>
    </div>
    <div class="tbl-wrap"><table id="mt" class="sticky1"><thead><tr>
      ${shownCols().map(c => `<th class="sort" data-k="${c.key}" title="Excel column: ${esc(c.src.trim())}">${c.label}${mState.sort === c.key ? (mState.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}
      ${mState.groups.includes('loa') ? `<th class="sort" data-k="flag" title="Worked out from LOA end date">Expiry flag</th>` : ''}
      <th class="sort" data-k="comp" title="Required documents attached">Docs %</th>
    </tr></thead><tbody id="mtb"></tbody></table></div>
    <div class="filters" style="border-top:1px solid var(--line);border-bottom:0" id="mfoot"></div></div>`;
  const bind = (id, k) => $(id).oninput = e => { mState[k] = e.target.value; mState.view = ''; drawMaster(); };
  bind('#mq', 'q'); bind('#mtype', 'type'); bind('#mloa', 'loa'); if ($('#mtl')) bind('#mtl', 'tl'); if ($('#mspec')) bind('#mspec', 'spec');
  document.querySelectorAll('.chip[data-v]').forEach(c => c.onclick = () => { const s = sv[c.dataset.v]; Object.assign(mState, { q: '', type: '', loa: '', tl: '', missingPan: 0, rec: '', edu: '' }, s, { view: c.dataset.v }); VIEWS.master(); });
  document.querySelectorAll('.chip[data-g]').forEach(c => c.onclick = () => {
    const g = c.dataset.g;
    if (g === '*') mState.groups = Object.keys(COL_GROUPS);
    else { mState.groups = mState.groups.includes(g) ? mState.groups.filter(x => x !== g) : [...mState.groups, g]; if (!mState.groups.length) mState.groups = ['core']; }
    VIEWS.master();
  });
  document.querySelectorAll('#mt th').forEach(th => th.onclick = () => { mState.dir = mState.sort === th.dataset.k ? -mState.dir : 1; mState.sort = th.dataset.k; VIEWS.master(); });
  drawMaster();
};
function filteredMaster() {
  const q = mState.q.toLowerCase();
  const r = L().filter(d => (!q || [d.name, d.drCode, d.gl, d.pan, d.spec, d.specAll, d.tl, d.his, d.group, d.affil, d.mmcNo, d.ifsc, d.bankName, d.email, d.mobile, d.qual, d.fellowships, d.remarks, d.id].join(' ').toLowerCase().includes(q))
    && (!mState.edu || EDU_FILTER[mState.edu](d))
    && (!mState.type || d.type === mState.type) && (!mState.loa || d.loa === mState.loa) && (!mState.tl || d.tl === mState.tl) && (!mState.missingPan || !d.pan) && (!mState.rec || d.rec === mState.rec) && (!mState.spec || (d.specAll || d.spec || '').split('; ').includes(mState.spec)));
  const col = COL[mState.sort];
  const key = d => { if (mState.sort === 'flag') return daysTo(d.end) ?? -99999; if (mState.sort === 'comp') return completeness(d); const v = col ? colVal(d, col) : d[mState.sort]; return typeof v === 'boolean' ? +v : (v ?? ''); };
  return r.sort((a, b) => { const x = key(a), y = key(b); return (x > y ? 1 : x < y ? -1 : 0) * mState.dir; });
}
function drawMaster() {
  const r = filteredMaster(), cols = shownCols(), showFlag = mState.groups.includes('loa');
  $('#mtb').innerHTML = r.map(d => { const f = loaFlag(d), c = completeness(d); return `<tr tabindex="0" data-id="${d.id}" class="click">
    ${cols.map(col => `<td${col.type === 'num' ? ' class="num"' : ''}${col.key === 'address' || col.key === 'remarks' ? ' style="max-width:260px;overflow:hidden;text-overflow:ellipsis"' : ''}>${fmtVal(d, col, true)}</td>`).join('')}
    ${showFlag ? `<td><span class="badge ${f.c}" title="Worked out from LOA end date">${f.t}</span></td>` : ''}
    <td><div class="row" style="gap:6px;flex-wrap:nowrap"><div class="bar" style="width:56px"><i style="width:${c}%;background:${c >= 80 ? '#16a34a' : c >= 50 ? '#d97706' : '#dc2626'}"></i></div><span class="mute">${c}%</span></div></td></tr>`; }).join('')
    || `<tr><td colspan="${cols.length + 2}">${emptyState('No doctors match these filters', 'Clear a filter or pick "All doctors".')}</td></tr>`;
  $('#mfoot').innerHTML = `<span class="hint">${r.length} of ${L().length} doctors</span>`;
  const rows = [...document.querySelectorAll('#mtb tr[data-id]')];
  rows.forEach((tr, i) => {
    tr.onclick = () => openDoc(tr.dataset.id);
    tr.onkeydown = e => { if (e.key === 'ArrowDown') { rows[i + 1] && rows[i + 1].focus(); e.preventDefault(); } if (e.key === 'ArrowUp') { rows[i - 1] && rows[i - 1].focus(); e.preventDefault(); } if (e.key === 'Enter') openDoc(tr.dataset.id); };
  });
}
function saveView() {
  modal('Save current view', '<div class="field"><label>View name</label><input name="n" placeholder="e.g. Team B — invalid LOA"></div>', [{ t: 'Cancel' }, { t: 'Save', pri: 1, fn: box => {
    const n = box.querySelector('[name=n]').value.trim(); if (!n) { fieldErr(box, 'n', 'Enter a name'); return false; }
    S.views = S.views || {}; S.views[n] = { q: mState.q, type: mState.type, loa: mState.loa, tl: mState.tl }; mState.view = n; save(); VIEWS.master(); toast('View saved');
  } }]);
}
function exportMaster() {
  const r = filteredMaster();
  downloadCsv(`doctor_master_${TODAY}.csv`, [COLS.map(c => c.src.trim()), ...r.map(d => COLS.map(c => rawVal(d, c)))]);
  log('EXPORT', '', 'Doctor master CSV', '', r.length + ' rows', ''); save();
  toast(`Exported ${r.length} doctors × ${COLS.length} columns (PAN / Aadhaar / account masked)`);
}
function newJoining() {
  const cols = COLS.filter(c => !c.key.startsWith('doc:') && c.key !== 'pay');
  modal('New joining — doctor details', `<div class="note mb">Fill what you have now — fields marked * are required. The doctor is saved as <b>Pending approval</b> and becomes active after the Finance Controller approves. Upload documents from the doctor's Documents tab, or use <a href="#" onclick="closeModal();go('bulk');return false">Templates & Upload</a> for many joinings at once.</div>
    <div class="grid g3" style="gap:0 14px"><div class="field"><label>Doctor type *</label><select name="__type"><option>Visiting</option><option>Fixed</option><option>Locum</option></select></div>
    <div class="field"><label>Status for ${ymLong(CUR_YM)} *</label><select name="__st">${MONTHLY_ST.map(s => `<option ${s === 'LOA PENDING' ? 'selected' : ''}>${s}</option>`).join('')}</select></div></div>
    ${Object.entries(COL_GROUPS).map(([g, l]) => { const cs = cols.filter(c => c.grp === g); return cs.length ? `<div class="sec">${l}</div><div class="grid g3" style="gap:0 14px">${cs.map(c => fieldHtml(c, null, true)).join('')}</div>` : ''; }).join('')}`,
    [{ t: 'Cancel' }, { t: 'Save & send for approval', pri: 1, fn: box => {
      const { vals, errors } = readForm(box, cols, null);
      box.querySelectorAll('.field.err').forEach(f => f.classList.remove('err'));
      Object.entries(errors).forEach(([k, m]) => fieldErr(box, k, m));
      if (Object.keys(errors).length) { toast(Object.keys(errors).length + ' field(s) need attention — shown in red'); box.querySelector('.field.err')?.scrollIntoView({ block: 'center' }); return false; }
      const d = blankDoctor(); Object.entries(vals).forEach(([k, v]) => { d[k] = v; });
      d.type = box.querySelector('[name=__type]').value; d.rec = 'Pending approval';
      d.pay = box.querySelector('[name=__st]').value; S.monthly[d.id] = { [CUR_YM]: { s: d.pay, r: 'New joining', by: me().username, at: stamp() } };
      S.doctors.push(d);
      const a = { id: nextCr(), kind: 'new', title: 'New joining', docId: d.id, by: me().username, at: stamp(), reason: 'New joining entered in application', status: 'Pending' };
      S.approvals.unshift(a);
      log('CREATE-DRAFT', d.drCode, 'New joining', '', d.name, a.id + ' sent for approval');
      save(); rerender(); toast(`${d.name} saved — ${a.id} sent for approval`); openDoc(d.id, 'Documents');
    } }], { wide: true });
}
function blankDoctor() {
  const n = Math.max(10000, ...S.doctors.map(d => +d.id.slice(3))) + 1;
  const d = { id: 'DM-' + n, rec: 'Active', type: 'Visiting', his: null, oracle: null, retainer: null, mg: null, docs: {} };
  COLS.forEach(c => { if (!c.key.startsWith('doc:')) d[c.key] = null; });
  d.indemnity = 'Not available'; DOC_TYPES.forEach(t => d.docs[t] = false);
  return d;
}

/* ---------- Doctor drawer ---------- */
const DR = { id: null, tab: 'Overview', edit: false, yr: null };
const DTAB_LABEL = { Overview: 'Overview', Education: 'Resume & Education', Documents: 'Documents', Verify: 'Data verification', Fields: 'Master fields', Contacts: 'Contact verification', Monthly: 'Month-wise status', Codes: 'Codes', Log: 'Change log' };
function openDoc(id, tab) { DR.id = id; if (tab) DR.tab = tab; DR.edit = false; DR.yr = +PERIOD.slice(0, 4); renderDrawer(); $('#drawer').classList.add('open'); $('#scrim').style.display = 'block'; }
function closeDoc() { DR.id = null; DR.edit = false; $('#drawer').classList.remove('open'); $('#scrim').style.display = 'none'; }
function renderDrawer() {
  const d = docById(DR.id); if (!d) return closeDoc();
  const f = loaFlag(d), r = rec(d, PERIOD), iss = issuesOf(d).filter(i => i.tr.status !== 'Not applicable'), req = reqDocs(d);
  const dvk = Object.keys(FIELD_DOCS).filter(k => COL[k] && d[k] != null && d[k] !== '');
  const count = { Verify: dvk.filter(k => dvState(d, k) === 'Verified').length + '/' + dvk.length, Overview: iss.length, Education: [...EDU_DOCS, ...PROF_DOCS, 'Resume'].reduce((n, t) => n + vers(d, t).length, 0), Documents: req.filter(t => d.docs[t]).length + '/' + req.length, Contacts: Object.keys(VCH).filter(k => vstate(d, k).status === 'Verified').length + '/' + Object.keys(VCH).filter(k => d[k]).length };
  $('#drawer').innerHTML = `<div class="dh"><div class="row"><h2>${esc(fullName(d))}</h2>${d.rec !== 'Active' ? `<span class="badge b-warn">${d.rec}</span>` : ''}<span class="sp"></span><button class="btn sm" onclick="closeDoc()">✕ Close <span class="kbd">Esc</span></button></div>
    <div class="row small"><span class="mono">${esc(d.drCode)}</span>·<span class="mono">Sun ${esc(d.gl || '—')}</span>·<span>${d.type}</span>·<span>${esc(d.spec || '')}</span>·${loaBadge(d.loa)}<span class="badge ${f.c}">${f.t}</span>· ${ymLabel(PERIOD)}: ${stBadge(r && r.s, r && r.derived)}</div></div>
    <div class="tabs">${Object.keys(DTAB_LABEL).map(t => `<button class="${DR.tab === t ? 'on' : ''}" data-t="${t}">${DTAB_LABEL[t]}${count[t] != null ? ` <span class="badge ${t === 'Overview' ? (iss.length ? 'b-bad' : 'b-ok') : 'b-grey'}">${count[t]}</span>` : ''}</button>`).join('')}</div>
    <div class="db" id="dbody">${DTABS[DR.tab](d)}</div>${DR.edit ? `<div class="df"><input name="__reason" id="editReason" placeholder="Reason for change (required when correcting an existing value)" style="flex:1;padding:7px 9px;border:1px solid var(--line-2);border-radius:7px"><button class="btn" onclick="DR.edit=false;renderDrawer()">Cancel</button><button class="btn pri" onclick="saveEdit()">Save changes</button></div>` : ''}`;
  $('#drawer').querySelectorAll('.tabs button').forEach(b => b.onclick = () => { if (DR.edit && !confirmLeave()) return; DR.tab = b.dataset.t; DR.edit = false; renderDrawer(); });
  if (DR.edit) $('#dbody').querySelectorAll('input,select,textarea').forEach(el => el.addEventListener('input', () => el.closest('.field').classList.add('changed')));
}
const confirmLeave = () => !document.querySelector('#dbody .field.changed') || window.confirm('Discard unsaved changes?');
const DTABS = {
  Overview: d => {
    const r = rec(d, PERIOD), iss = issuesOf(d).filter(i => i.tr.status !== 'Not applicable'), c = completeness(d);
    return `<div class="grid g3">
      <div class="card bd"><div class="hint">Status — ${ymLong(PERIOD)}</div><div style="margin:6px 0">${stBadge(r && r.s, r && r.derived)}</div><div class="hint">${r ? esc(r.r || 'no remark') + ' · ' + esc(r.by) : 'Not recorded'}</div>${can('monthly_status') ? `<button class="btn sm mt" onclick="statusDialog('${d.id}','${PERIOD}')">Change</button>` : ''}</div>
      <div class="card bd"><div class="hint">LOA</div><div style="margin:6px 0">${loaBadge(d.loa)} <span class="badge ${loaFlag(d).c}">${loaFlag(d).t}</span></div><div class="hint">${fmt(d.start)} → ${fmt(d.end)}${d.end ? ' · ' + daysTo(d.end) + ' days' : ''} ${DER}</div>${d.loaHint && !d.end ? `<div class="hint mt">Latest LOA file: <b>${esc(d.loaHint)}</b> <a href="#" onclick="event.preventDefault();openViewer('${d.id}','LOA / Agreement')">open</a></div>` : ''}</div>
      <div class="card bd"><div class="hint">Required documents</div><div style="font-size:22px;font-weight:650;margin:2px 0">${c}%</div><div class="bar"><i style="width:${c}%;background:${c >= 80 ? '#16a34a' : '#d97706'}"></i></div><button class="btn sm mt" onclick="openViewer('${d.id}')">🗎 View documents</button></div></div>
    ${d.type === 'Fixed' ? `<div class="sec">Rates (read-only, from payout sheet)</div><dl class="kv"><dt>Retainer / month</dt><dd>${inr(d.retainer)}</dd><dt>MG fees</dt><dd>${inr(d.mg)}</dd></dl>` : ''}
    ${d.matchNote ? `<div class="note warn mt">⚠ ${esc(d.matchNote)}${d.masterName ? ` · MASTER sheet name: <b>${esc(d.masterName)}</b>` : ''}</div>` : ''}
    ${d.noFolder ? `<div class="note warn mt">📁 No folder in Doctors Master for this doctor — they are on the MASTER sheet only. Upload their documents, or create a folder named "<b>${esc(d.name.replace(/^Dr\. /, ''))} - ${esc(d.spec || 'Speciality')}</b>" and rebuild the database.</div>` : ''}
    ${d.folder ? `<div class="note info mt">📁 Folder: <b>${esc(d.folder)}</b> · ${Object.values(S.files[d.id] || {}).flat().filter(v => v.folder).length} files found${d.dup ? ` · <span class="badge b-warn">possible duplicate of</span> <a href="#" onclick="event.preventDefault();openDoc('${d.dup}','Overview')">${esc((docById(d.dup) || {}).name || d.dup)}</a>` : ''}</div>` : ''}
    <div class="sec">Open non-compliances (${iss.length})</div>${issueTable(iss, 'drawer', true)}`;
  },
  Verify: d => {
    const ks = Object.keys(FIELD_DOCS).filter(k => COL[k]);
    const by = st => ks.filter(k => dvState(d, k) === st).length;
    return `<div class="row mb"><button class="btn pri" onclick="autoVerifyDoctor('${d.id}')">🔎 Auto-verify all documents of this doctor</button><span class="hint">reads every document with Windows OCR on this computer and reports values that differ</span></div>
    <div class="note mb">Each value in the master should be checked against the document it comes from (PAN card, Aadhaar, cancelled cheque, MMC certificate, indemnity policy, degree certificates, LOA). Open the document, compare, then mark <b>✓ Matches</b> or <b>✗ Differs</b>. The person who typed a value cannot verify it. Changing a value later resets its verification.</div>
    <div class="grid g4 mb">${kpi('Verified', by('Verified'), 'values confirmed', 'ok')}${kpi('Differs from document', by('Mismatch'), 'need correction', by('Mismatch') ? 'bad' : '')}${kpi('Not verified yet', by('Not verified') + by('Changed since verified'), 'document is on file', 'warn')}${kpi('No document', by('No document'), 'upload to verify', '')}</div>
    <table><thead><tr><th>Field</th><th>Value in master</th><th>Source</th><th>Status</th><th>Auto-check</th><th>Checked against</th><th></th></tr></thead><tbody>
    ${ks.map(k => { const st = dvState(d, k), r = (d.dv || {})[k], docs = (FIELD_DOCS[k] || []).filter(t => hasFile(d, t)), has = d[k] != null && d[k] !== '';
      return `<tr style="${st === 'No value' ? 'opacity:.55' : ''}"><td>${COL[k].label}${KEY_VERIFY.includes(k) ? ' <span class="tag sens" title="Tracked as a non-compliance until verified">key</span>' : ''}</td><td class="mono wrap" style="min-width:140px">${has ? esc(showVal(k, d[k], true)) : '<span class="mute">—</span>'}</td>
      <td>${d.src && d.src[k] ? `<span class="tag auto">${esc(/older/.test(d.src[k]) ? 'older sheet' : d.src[k])}</span>` : '<span class="hint">app / folder</span>'}</td>
      <td><span class="badge ${DVST[st][0]}">${DVST[st][1]}</span></td><td>${acBadge(d, k) || '<span class="hint">—</span>'}</td>
      <td class="hint wrap">${r ? `${esc(r.doc)} · ${esc(r.file)}<br>${esc(r.by)} · ${esc(r.at)}${r.note ? '<br>' + esc(r.note) : ''}` : esc(FIELD_DOCS[k].join(' / '))}</td>
      <td style="white-space:nowrap">${docs.length ? `<button class="btn sm ${st === 'Not verified' || st === 'Changed since verified' ? 'pri' : ''}" onclick="openViewer('${d.id}','${docs[0]}')">🗎 Open & verify</button>` : (FIELD_DOCS[k].some(canUploadType) ? `<button class="btn sm" onclick="uploadDialog('${d.id}','${FIELD_DOCS[k][0]}')">⇪ Upload ${esc(FIELD_DOCS[k][0])}</button>` : '')}</td></tr>`; }).join('')}</tbody></table>`;
  },
  Education: d => {
    const f = k => d[k] == null || d[k] === '' ? '<span class="mute">—</span>' : esc(d[k]);
    const row = (lv, deg, sub, inst, yr) => `<tr><td><b>${lv}</b></td><td>${f(deg)}</td><td>${sub ? f(sub) : '<span class="mute">—</span>'}</td><td>${f(inst)}</td><td class="num">${f(yr)}</td></tr>`;
    const fileRows = list => list.flatMap(t => vers(d, t).map(v => ({ t, v }))).map(({ t, v }) => `<tr><td>${esc(t)}</td><td class="wrap">${esc(v.name)}</td><td>${v.folder ? confBadge(v.conf) : '<span class="badge b-info">uploaded</span>'}</td><td class="hint">${v.at.slice(0, 10)}</td><td><button class="btn sm" onclick="openViewer('${d.id}','${t}');VW.v=${v.v};renderViewer()">View</button></td></tr>`).join('');
    const cv = vers(d, 'Resume'), edu = fileRows(EDU_DOCS), prof = fileRows(PROF_DOCS);
    return `<div class="row mb"><span class="hint">${d.qualSource ? 'Degrees were read from <b>' + esc(d.qualSource) + '</b> — check them against the certificates.' : 'No qualification found in file names or CV text yet — fill it in from the certificates.'} College, subject and year are entered by the Medical Head / HR.</span><span class="sp"></span>${can('edit_master') ? `<button class="btn pri sm" onclick="DR.tab='Fields';DR.edit=true;renderDrawer();setTimeout(()=>{const e=document.querySelector('#dbody [name=ugDegree]');e&&e.scrollIntoView({block:'center'})},50)">✎ Edit resume & education</button>` : ''}</div>
    <div class="grid g3 mb">
      <div class="card bd"><div class="hint">Qualification</div><div style="font-size:18px;font-weight:650;margin:4px 0">${f('qual')}</div><div class="hint">${esc(d.spec || '')}</div></div>
      <div class="card bd"><div class="hint">Resume / CV</div><div style="margin:6px 0">${cv.length ? `<span class="badge b-ok">${cv.length} on file</span>` : '<span class="badge b-bad">not on file</span>'}</div><div class="hint">${d.resumeDate ? 'Latest ' + fmt(d.resumeDate) : ''}</div>${cv.length ? `<button class="btn sm mt" onclick="openViewer('${d.id}','Resume')">Open CV</button>` : ''}</div>
      <div class="card bd"><div class="hint">Certificates on file</div><div style="font-size:18px;font-weight:650;margin:4px 0">${EDU_DOCS.reduce((n, t) => n + vers(d, t).length, 0)} education · ${PROF_DOCS.reduce((n, t) => n + vers(d, t).length, 0)} professional</div><div class="hint">degree, passing, MMC, fellowship, indemnity, experience</div></div></div>
    <div class="sec">Education</div><table><thead><tr><th>Level</th><th>Degree</th><th>Subject</th><th>College / University</th><th class="num">Year</th></tr></thead><tbody>
      ${row('Undergraduate', 'ugDegree', null, 'ugInstitute', 'ugYear')}${row('Post-graduate', 'pgDegree', 'pgSubject', 'pgInstitute', 'pgYear')}${row('Super speciality', 'superSpec', null, 'superInstitute', 'superYear')}</tbody></table>
    <div class="sec">Professional qualifications</div><dl class="kv"><dt>Fellowships / additional</dt><dd>${f('fellowships')}</dd><dt>Memberships</dt><dd>${f('memberships')}</dd><dt>MMC registration no.</dt><dd>${f('mmcNo')}</dd><dt>MMC valid up to</dt><dd>${d.mmcValid ? fmt(d.mmcValid) : '<span class="mute">—</span>'}</dd><dt>Experience (years)</dt><dd>${f('exp')}</dd></dl>
    <div class="sec">Resume summary</div><div class="card bd">${d.resumeSummary ? esc(d.resumeSummary).replace(/\n/g, '<br>') : '<span class="hint">Not written yet. Summarise key posts, years and procedures from the CV.</span>'}${d.cvInstitutions ? `<div class="hint mt">Institutions named in CV: ${esc(d.cvInstitutions)}</div>` : ''}</div>
    <div class="sec">Education certificates</div>${edu ? `<table><thead><tr><th>Type</th><th>File</th><th>Sorted</th><th>Date</th><th></th></tr></thead><tbody>${edu}</tbody></table>` : emptyState('No education certificates found', 'Upload the MBBS / PG degree and passing certificates.')}
    <div class="sec">Professional certificates</div>${prof ? `<table><thead><tr><th>Type</th><th>File</th><th>Sorted</th><th>Date</th><th></th></tr></thead><tbody>${prof}</tbody></table>` : emptyState('No professional certificates found', 'Upload MMC registration, fellowship and indemnity certificates.')}`;
  },
  Fields: d => {
    if (DR.edit) return `<div class="note info mb">Edit any field you are allowed to change. Changed fields turn teal. <span class="tag sens">needs approval</span> fields go to the Finance Controller; others save at once. Every change is logged with old and new value.</div>` +
      Object.entries(COL_GROUPS).map(([g, l]) => `<div class="sec">${l}</div><div class="grid g2" style="gap:0 14px">${COLS.filter(c => c.grp === g).map(c => c.key.startsWith('doc:') ? `<div class="field"><label>${c.label} <span class="tag auto">set by upload</span></label><div>${fmtVal(d, c)}</div></div>` : c.key === 'pay' ? `<div class="field"><label>${c.label} <span class="tag auto">monthly page</span></label><div>${stBadge(d.pay)}</div></div>` : fieldHtml(c, d[c.key])).join('')}</div>`).join('');
    return `<div class="row"><span class="hint">All ${COLS.length} MASTER columns · hover a label to see the Excel header · ✎ = fix one field</span><span class="sp"></span>${can('edit_master') ? `<button class="btn pri sm" onclick="DR.edit=true;renderDrawer()">✎ Edit fields</button>` : ''}</div>` +
      Object.entries(COL_GROUPS).map(([g, l]) => `<div class="sec">${l}</div><dl class="kv">${COLS.filter(c => c.grp === g).map(c => `<dt title="Excel column: ${esc(c.src.trim())}">${c.label}</dt><dd>${fmtVal(d, c, true)}${typeof acBadge === 'function' ? acBadge(d, c.key) : ''}${d.src && d.src[c.key] ? ` <span class="tag auto" title="Imported from the MASTER workbook — ${esc(d.src[c.key])}">${/older/.test(d.src[c.key]) ? 'older sheet' : esc(d.src[c.key])}</span>` : ''}${canEditField(c.key) && d[c.key] != null && d[c.key] !== '' ? ` <button class="btn ghost sm" title="Correct this value" onclick="fixField('${d.id}','${c.key}')">✎</button>` : ''}${c.key === 'mmcValid' && d.mmcValid && daysTo(d.mmcValid) < 0 ? ' <span class="badge b-bad">expired</span>' + DER : ''}</dd>`).join('')}</dl>`).join('');
  },
  Contacts: d => `<div class="note mb">Each contact must be confirmed by the doctor: <b>email</b> by replying YES / NO to a confirmation email, <b>mobile</b> by tapping an SMS link (confirms automatically), <b>WhatsApp</b> by a 6-digit code. If a value is changed later, it must be confirmed again. Demo mode — messages go to the Outbox, not to the doctor.</div>
    <div class="grid g3">${Object.keys(VCH).map(k => contactCard(d, k)).join('')}</div>
    <div class="sec">Verification history</div>${(() => { const l = S.audit.filter(a => a.doc === d.drCode && /^VERIF/.test(a.act)); return l.length ? `<table><tbody>${l.map(a => `<tr><td class="mono">${a.at}</td><td>${esc(a.user)}</td><td><span class="badge ${a.act === 'VERIFIED' ? 'b-ok' : /FAIL|REJECT/.test(a.act) ? 'b-bad' : 'b-grey'}">${a.act}</span></td><td>${esc(a.field)}</td><td>${esc(a.n)}</td><td class="hint">${esc(a.reason)}</td></tr>`).join('')}</tbody></table>` : '<div class="hint">No verification activity logged yet.</div>'; })()}`,
  Monthly: d => {
    const yrs = []; for (let y = +FIRST_YM.slice(0, 4); y <= +CUR_YM.slice(0, 4); y++) yrs.push(y);
    return `<div class="row mb"><span class="hint">Status of payout for each month, with LOA validity worked out for the month end.</span><span class="sp"></span><select onchange="DR.yr=+this.value;renderDrawer()" style="padding:5px 8px;border:1px solid var(--line-2);border-radius:7px">${yrs.map(y => `<option ${y === DR.yr ? 'selected' : ''}>${y}</option>`).join('')}</select></div>
    <div class="grid g4">${MONTH_FULL.map((m, i) => { const ym = DR.yr + '-' + pad(i + 1); if (ym > shiftYm(CUR_YM, 1)) return `<div class="card bd" style="opacity:.45"><b>${m}</b><div class="hint">future</div></div>`;
      const r = rec(d, ym), la = loaAsOf(d, ym), chk = r && checkMonth(d, ym, r.s);
      return `<div class="card bd ${can('monthly_status') ? 'kpi' : ''}" style="padding:10px 12px;${ym === PERIOD ? 'border-color:var(--teal)' : ''}" ${can('monthly_status') ? `onclick="statusDialog('${d.id}','${ym}')"` : ''} title="${can('monthly_status') ? 'Click to change' : ''}">
        <div class="row"><b>${m}</b><span class="sp"></span>${stBadge(r && r.s)}</div>
        <div class="hint" style="margin-top:4px">LOA: <span class="badge ${la.c}" style="font-size:10.5px">${esc(la.t)}</span></div>
        ${chk ? `<div class="mt"><span class="badge ${chk.c}">⚠ ${chk.t}</span></div>` : ''}
        <div class="hint" style="margin-top:4px">${r ? esc(r.r || '') + (r.r ? ' · ' : '') + esc(r.by) : 'Not recorded'}${r && r.derived ? DER : ''}</div></div>`; }).join('')}</div>`;
  },
  Documents: d => {
    const req = reqDocs(d);
    return `<div class="row mb"><span class="hint">Uploads are saved in the doctor's folder under <span class="mono">Uploaded\</span> with SHA-256 and the type you chose. Nothing is overwritten; a new upload is the next version.</span><span class="sp"></span><button class="btn sm" onclick="openViewer('${d.id}')">🗎 Open viewer</button>${DOC_TYPES.some(canUploadType) ? `<button class="btn pri sm" onclick="uploadDialog('${d.id}')">⇪ Upload</button>` : ''}</div>
    <table><thead><tr><th>Document</th><th>Owner</th><th>Master flag</th><th>File</th><th>Latest</th><th></th></tr></thead><tbody>
    ${[...req, ...DOC_TYPES.filter(t => !req.includes(t))].map(t => { const vs = vers(d, t), last = vs[vs.length - 1], isReq = req.includes(t), ti = DOC_TYPES.indexOf(t);
      return `<tr style="${isReq ? '' : 'opacity:.6'}"><td>${t}${isReq ? '' : ' <span class="hint">(not required)</span>'}</td><td><span class="badge ${OWNER_BADGE[DOC_OWNER[t]]}">${OWNERS[DOC_OWNER[t]]}</span></td>
      <td>${d.docs[t] ? '<span class="badge b-ok">Yes</span>' : '<span class="badge b-bad">No</span>'}</td>
      <td>${vs.length ? `<span class="badge b-ok">v${last.v}</span> <span class="hint">${vs.length} version${vs.length > 1 ? 's' : ''}</span>` : d.docs[t] ? '<span class="badge b-warn">no file</span>' : '—'}</td>
      <td class="hint">${last ? esc(last.by) + ' · ' + last.at.slice(0, 10) : ''}</td>
      <td>${vs.length ? `<button class="btn sm" onclick="openViewer('${d.id}',${ti})">View</button> ` : ''}${canUploadType(t) ? `<button class="btn sm ${vs.length ? '' : 'pri'}" onclick="uploadDialog('${d.id}',${ti})">${vs.length ? 'New version' : '⇪ Upload'}</button>` : ''}</td></tr>`; }).join('')}</tbody></table>
    ${(() => { const up = Object.entries(S.files[d.id] || {}).flatMap(([t, vs]) => vs.filter(v => !v.folder && !v.sample && !v.deleted).map(v => ({ t, v }))).sort((a, b) => b.v.at.localeCompare(a.v.at)); if (!up.length) return '';
      return `<div class="sec">Uploaded in the app (${up.length})</div><table><thead><tr><th>When</th><th>Document</th><th>File</th><th>Stored</th><th>By</th><th></th></tr></thead><tbody>${up.map(x => `<tr><td class="mono">${esc(x.v.at)}</td><td>${esc(x.t)} <span class="hint">v${x.v.v}</span></td><td class="small wrap">${esc(x.v.name)}</td><td>${x.v.path ? '<span class="badge b-ok">saved in folder</span>' : '<span class="badge b-warn">this browser only</span>'}</td><td>${esc(x.v.by)}</td><td>${viewBtn(d.id, x.t, x.v.v)}</td></tr>`).join('')}</tbody></table>`; })()}
    ${(() => { const all = Object.entries(S.files[d.id] || {}).flatMap(([t, vs]) => vs.filter(v => v.folder).map(v => ({ t, v }))); if (!all.length) return '';
      const low = all.filter(x => x.v.conf === 'low').length;
      return `<div class="sec">All files in the doctor's folder (${all.length})${low ? ` · <span class="badge b-warn">${low} to check</span>` : ''}</div><div class="hint mb">Each file was sorted into a document type from its name. <b>Low</b> = a guess — open it and move it if the type is wrong.</div>
      <table><thead><tr><th>File</th><th>Sorted as</th><th>Confidence</th><th>Modified</th><th></th></tr></thead><tbody>${all.sort((a, b) => ({ low: 0, medium: 1, user: 3, high: 2 }[a.v.conf] - { low: 0, medium: 1, user: 3, high: 2 }[b.v.conf]) || a.v.name.localeCompare(b.v.name)).map(({ t, v }) => `<tr><td class="wrap">${esc(v.name)}${v.path.split('/').length > 2 ? `<div class="hint">${esc(v.path.split('/').slice(1, -1).join(' / '))}</div>` : ''}</td><td>${esc(t)}</td><td>${confBadge(v.conf)}</td><td class="hint">${v.at.slice(0, 10)}</td><td style="white-space:nowrap"><button class="btn sm" onclick="openViewer('${d.id}','${t}');VW.v=${v.v};renderViewer()">View</button>${can('upload_docs') ? ` <button class="btn sm ghost" title="Move to another document type" onclick="reclassDialog('${d.id}','${esc(v.path).replace(/'/g, '&#39;')}')">⇄</button>` : ''}</td></tr>`).join('')}</tbody></table>`; })()}`;
  },
  Codes: d => `<table><thead><tr><th>System</th><th>Code</th><th>Check</th></tr></thead><tbody>
    <tr><td>Dr Code (HIS billing)</td><td class="mono">${esc(d.drCode)}</td><td>${!d.drCode ? '<span class="badge b-warn">not mapped</span>' : L().filter(x => x.drCode === d.drCode).length > 1 ? '<span class="badge b-bad">duplicate</span>' : '<span class="badge b-ok">unique</span>'}</td></tr>
    ${(d.oldCodes || []).length ? `<tr><td>Old Dr Code(s) — merged duplicates</td><td class="mono">${esc(d.oldCodes.join(', '))}</td><td><span class="badge b-grey">retired</span></td></tr>` : ''}
    <tr><td>Sun Code (SUN GL)</td><td class="mono">${esc(d.gl || '—')}</td><td>${glCheck(d)}</td></tr>
    <tr><td>HIS Doctor ID</td><td class="mono">${esc(d.his || '—')}</td><td>${d.his ? '<span class="badge b-ok">linked</span>' : '<span class="badge b-warn">not linked</span>'}</td></tr>
    <tr><td>Oracle Supplier / Payee ID</td><td class="mono">—</td><td><span class="badge b-grey">future</span></td></tr>
    <tr><td>Internal Doctor ID</td><td class="mono">${d.id}</td><td><span class="hint">stable key for HIS / Oracle adapters</span></td></tr></tbody></table>`,
  Log: d => { const l = S.audit.filter(a => a.doc && (a.doc === d.drCode || a.doc === d.id)); return l.length ? `<table><thead><tr><th>When</th><th>User</th><th>Action</th><th>Field</th><th>Old</th><th>New</th><th>Reason</th></tr></thead><tbody>${l.map(a => `<tr><td class="mono">${a.at}</td><td>${esc(a.user)}</td><td><span class="badge b-grey">${a.act}</span></td><td>${esc(a.field)}</td><td class="mute">${esc(a.o)}</td><td>${esc(a.n)}</td><td class="wrap small">${esc(a.reason)}</td></tr>`).join('')}</tbody></table>` : emptyState('No changes logged yet', 'Edits, uploads and status changes for this doctor will appear here.'); }
};
function saveEdit() {
  const d = docById(DR.id), body = $('#dbody');
  const cols = COLS.filter(c => !c.key.startsWith('doc:') && c.key !== 'pay');
  const { changes, errors } = readForm(body, cols, d);
  body.querySelectorAll('.field.err').forEach(f => f.classList.remove('err'));
  Object.entries(errors).forEach(([k, m]) => fieldErr(body, k, m));
  if (Object.keys(errors).length) { toast(Object.keys(errors).length + ' field(s) need attention — shown in red'); body.querySelector('.field.err')?.scrollIntoView({ block: 'center' }); return; }
  if (!changes.length) { toast('No changes to save'); return; }
  const reason = $('#editReason').value.trim();
  if (!reason && changes.some(c => c.old != null && c.old !== '')) { $('#editReason').style.borderColor = '#dc2626'; $('#editReason').focus(); toast('Please give a reason — you are correcting existing values'); return; }
  DR.edit = false; applyChanges(d, changes, reason, 'Edited in application');
}
function glCheck(d) {
  if (!d.gl) return '<span class="badge b-bad">missing</span>';
  if (!RE.gl.test(d.gl)) return '<span class="badge b-bad" title="Sun Code must be exactly 11 digits">not 11 digits</span>';
  if (L().filter(x => x.gl === d.gl).length > 1) return '<span class="badge b-bad" title="Same Sun Code mapped to more than one doctor">duplicate</span>';
  return '<span class="badge b-ok">valid</span>';
}

/* ---------- Monthly status ---------- */
let mo = { q: '', type: '', tl: '', st: '', only: '', sel: [] };
VIEWS.monthly = (o = {}) => {
  if (o.st !== undefined) { mo.st = o.st; mo.only = ''; }
  if (o.only !== undefined) { mo.only = o.only; mo.st = ''; }
  const ym = PERIOD, prev = shiftYm(ym, -1), docs = L().filter(d => d.rec === 'Active');
  const cnt = {}; let none = 0, derivedN = 0;
  docs.forEach(d => { const r = rec(d, ym); if (r) { cnt[r.s] = (cnt[r.s] || 0) + 1; if (r.derived) derivedN++; } else none++; });
  const q = mo.q.toLowerCase();
  const rows = docs.filter(d => {
    const r = rec(d, ym), p = rec(d, prev);
    if (q && ![d.name, d.drCode, d.spec, d.tl].join(' ').toLowerCase().includes(q)) return false;
    if (mo.type && d.type !== mo.type) return false; if (mo.tl && d.tl !== mo.tl) return false;
    if (mo.st === '__none') { if (r) return false; } else if (mo.st && (!r || r.s !== mo.st)) return false;
    if (mo.only === 'changed' && (!r || !p || r.s === p.s)) return false;
    if (mo.only === 'check' && !(r && checkMonth(d, ym, r.s))) return false;
    return true;
  }).sort((a, b) => a.name.localeCompare(b.name));
  const chg = docs.filter(d => { const r = rec(d, ym), p = rec(d, prev); return r && p && r.s !== p.s; }).length;
  const chk = docs.filter(d => { const r = rec(d, ym); return r && checkMonth(d, ym, r.s); }).length;
  const edit = can('monthly_status');
  mo.sel = mo.sel.filter(id => rows.some(d => d.id === id));
  $('#view').innerHTML = `
  <div class="card mb"><div class="filters" style="border:0">
    <b style="font-size:15px">Status for</b>
    <button class="btn sm" onclick="setPeriod(shiftYm(PERIOD,-1))" title="Previous month">‹</button>
    <select id="moM">${MONTH_FULL.map((m, i) => `<option value="${pad(i + 1)}" ${ym.slice(5) === pad(i + 1) ? 'selected' : ''}>${m}</option>`).join('')}</select>
    <select id="moY">${$('#py').innerHTML}</select>
    <button class="btn sm" onclick="setPeriod(shiftYm(PERIOD,1))" title="Next month">›</button>
    <span class="hint">compared with ${ymLong(prev)}</span><span class="sp"></span>
    ${edit && none ? `<button class="btn pri" onclick="rollForward()" title="Propose a status for doctors with none, from last month and LOA dates">⤓ Fill ${none} missing from ${ymLabel(prev)}</button>` : ''}
    ${edit && derivedN ? `<button class="btn" onclick="confirmDerived()">✔ Confirm ${derivedN} proposed</button>` : ''}
    <button class="btn" onclick="exportMonthly()">⭳ Export CSV</button></div></div>
  <div class="grid g6 mb">${MONTHLY_ST.map(s => `<div class="card kpi ${mo.st === s ? 'sel' : ''}" onclick="mo.st=mo.st==='${s}'?'':'${s}';mo.only='';VIEWS.monthly()" title="${ST_META[s].tip}"><div class="l">${stBadge(s)}</div><div class="v">${cnt[s] || 0}</div><div class="d">${Math.round((cnt[s] || 0) / docs.length * 100)}% of doctors</div></div>`).join('')}</div>
  <div class="card"><div class="filters">
    <input id="moQ" placeholder="Search doctor, code, team…" value="${esc(mo.q)}" style="width:220px">
    <select id="moT"><option value="">All types</option>${['Visiting', 'Fixed', 'Locum'].map(t => `<option ${mo.type === t ? 'selected' : ''}>${t}</option>`).join('')}</select>
    <select id="moTL"><option value="">All team leaders</option>${TL.map(t => `<option ${mo.tl === t ? 'selected' : ''}>${t}</option>`).join('')}</select>
    <div class="chips">
      <span class="chip ${!mo.st && !mo.only ? 'on' : ''}" onclick="mo.st='';mo.only='';VIEWS.monthly()">All ${docs.length}</span>
      <span class="chip ${mo.only === 'changed' ? 'on' : ''}" onclick="mo.only=mo.only==='changed'?'':'changed';mo.st='';VIEWS.monthly()">Changed vs ${MON[+prev.slice(5) - 1]} <span style="opacity:.6">${chg}</span></span>
      <span class="chip ${mo.only === 'check' ? 'on' : ''}" onclick="mo.only=mo.only==='check'?'':'check';mo.st='';VIEWS.monthly()">⚠ Needs check <span style="opacity:.6">${chk}</span></span>
      ${none ? `<span class="chip ${mo.st === '__none' ? 'on' : ''}" onclick="mo.st=mo.st==='__none'?'':'__none';mo.only='';VIEWS.monthly()">Not recorded <span style="opacity:.6">${none}</span></span>` : ''}
    </div></div>
    ${edit && mo.sel.length ? `<div class="filters" style="background:var(--teal-l)"><b>${mo.sel.length} selected</b><span class="hint">Set status for ${ymLabel(ym)}:</span><select id="bulkSt">${MONTHLY_ST.map(s => `<option>${s}</option>`).join('')}</select><input id="bulkR" placeholder="Reason (required)" style="width:260px"><button class="btn pri" onclick="bulkStatus()">Apply</button><button class="btn ghost" onclick="mo.sel=[];VIEWS.monthly()">Clear</button></div>` : ''}
    <div class="tbl-wrap"><table class="sticky1"><thead><tr>
      ${edit ? `<th style="width:30px"><input type="checkbox" id="moAll" ${rows.length && mo.sel.length === rows.length ? 'checked' : ''} title="Select all shown"></th>` : ''}
      <th>Doctor</th><th>Type</th><th>Team leader</th><th>${ymLabel(ym)}</th><th>${ymLabel(prev)}</th><th>Change</th><th>LOA at month end ${DER}</th><th>Check</th><th>Reason / remark</th><th>Updated</th><th>Last 12 months</th></tr></thead><tbody>
    ${rows.map(d => { const r = rec(d, ym), p = rec(d, prev), la = loaAsOf(d, ym), c = r && checkMonth(d, ym, r.s);
      return `<tr>${edit ? `<td><input type="checkbox" class="moC" data-id="${d.id}" ${mo.sel.includes(d.id) ? 'checked' : ''}></td>` : ''}
      <td><a href="#" onclick="openDoc('${d.id}','Monthly');return false"><b>${esc(d.name)}</b></a><div class="mono mute">${esc(d.drCode)}</div></td><td>${d.type}</td><td class="small">${esc(d.tl)}</td>
      <td>${edit ? `<select class="badge ${ST_META[r ? r.s : ''].c}" style="border:1px solid transparent;cursor:pointer" data-id="${d.id}" onchange="statusDialog(this.dataset.id,PERIOD,this)"><option value="" ${r ? '' : 'selected'} disabled>Not recorded</option>${MONTHLY_ST.map(s => `<option ${r && r.s === s ? 'selected' : ''}>${s}</option>`).join('')}</select>${r && r.derived ? DER : ''}` : stBadge(r && r.s, r && r.derived)}</td>
      <td>${stBadge(p && p.s)}</td>
      <td>${r && p && r.s !== p.s ? '<span class="badge b-info">changed</span>' : '<span class="mute">—</span>'}</td>
      <td><span class="badge ${la.c}">${esc(la.t)}</span></td>
      <td>${c ? `<span class="badge ${c.c}">⚠ ${c.t}</span>` : '<span class="badge b-ok">ok</span>'}</td>
      <td class="small" style="max-width:220px;overflow:hidden;text-overflow:ellipsis" title="${esc(r ? r.r : '')}">${esc(r ? r.r || '' : '')}</td>
      <td class="hint">${r ? esc(r.by) + '<br>' + r.at.slice(0, 10) : ''}</td>
      <td>${trend(d, ym)}</td></tr>`; }).join('') || `<tr><td colspan="12">${emptyState('No doctors in this view', 'Try another filter.')}</td></tr>`}
    </tbody></table></div><div class="filters" style="border-top:1px solid var(--line);border-bottom:0"><span class="hint">${rows.length} doctors shown · statuses come from the monthly payout sheet; LOA check is worked out by the system from the LOA dates on record.</span></div></div>`;
  $('#moM').onchange = e => setPeriod(PERIOD.slice(0, 4) + '-' + e.target.value);
  $('#moY').value = ym.slice(0, 4); $('#moY').onchange = e => setPeriod(e.target.value + '-' + PERIOD.slice(5));
  $('#moQ').oninput = e => { mo.q = e.target.value; const p = e.target.selectionStart; VIEWS.monthly(); const el = $('#moQ'); el.focus(); el.setSelectionRange(p, p); };
  $('#moT').onchange = e => { mo.type = e.target.value; VIEWS.monthly(); };
  $('#moTL').onchange = e => { mo.tl = e.target.value; VIEWS.monthly(); };
  if (edit) {
    document.querySelectorAll('.moC').forEach(cb => cb.onchange = () => { mo.sel = cb.checked ? [...mo.sel, cb.dataset.id] : mo.sel.filter(x => x !== cb.dataset.id); VIEWS.monthly(); });
    const all = $('#moAll'); if (all) all.onchange = () => { mo.sel = all.checked ? rows.map(d => d.id) : []; VIEWS.monthly(); };
  }
};
function trend(d, ym) {
  let h = ''; for (let i = 11; i >= 0; i--) { const m = shiftYm(ym, -i); const r = m >= FIRST_YM ? rec(d, m) : null; h += `<i class="${i === 0 ? 'cur' : ''}" style="background:${ST_META[r ? r.s : ''].col}" title="${ymLabel(m)}: ${r ? r.s : 'Not recorded'}"></i>`; }
  return `<div class="trend">${h}</div>`;
}
function bulkStatus() {
  const s = $('#bulkSt').value, r = $('#bulkR').value.trim();
  if (!r) { $('#bulkR').style.borderColor = '#dc2626'; $('#bulkR').focus(); return toast('Please give a reason for the bulk change'); }
  const ids = [...mo.sel]; mo.sel = []; setMonthly(ids, PERIOD, s, r);
}
function rollForward() {
  const ym = PERIOD, prev = shiftYm(ym, -1), list = L().filter(d => d.rec === 'Active' && !rec(d, ym));
  const prop = {}; list.forEach(d => { const s = suggest(d, ym); prop[s] = (prop[s] || 0) + 1; });
  modal(`Fill ${list.length} missing statuses for ${ymLong(ym)}`, `<div class="note mb">The system proposes each status from <b>${ymLong(prev)}</b> and the LOA dates: expired LOA → EXPIRED, no agreement → LOA PENDING, HOLD carries forward, otherwise LIVE. Proposed statuses are marked ${DER} until someone confirms them.</div>
    <table><tbody>${Object.entries(prop).map(([s, n]) => `<tr><td>${stBadge(s)}</td><td class="num"><b>${n}</b></td></tr>`).join('')}</tbody></table>`,
    [{ t: 'Cancel' }, { t: 'Fill proposed statuses', pri: 1, fn: () => {
      list.forEach(d => { const s = suggest(d, ym); (S.monthly[d.id] || (S.monthly[d.id] = {}))[ym] = { s, r: 'Proposed from ' + ymLabel(prev) + ' + LOA dates', by: me().username, at: stamp(), derived: true }; if (ym === CUR_YM) d.pay = s; });
      log('ROLL-FORWARD', list.length + ' doctors', 'Status ' + ymLabel(ym), 'not recorded', 'proposed', 'From ' + ymLabel(prev) + ' + LOA dates'); save(); rerender(); toast(list.length + ' statuses proposed — review, then confirm');
    } }]);
}
function confirmDerived() {
  const ym = PERIOD, list = L().filter(d => { const r = rec(d, ym); return r && r.derived; });
  modal(`Confirm ${list.length} proposed statuses — ${ymLong(ym)}`, `<div class="note">Confirming marks these statuses as checked by you. Change any that are wrong first.</div>`, [{ t: 'Cancel' }, { t: 'Confirm all', pri: 1, fn: () => {
    list.forEach(d => { const r = rec(d, ym); r.derived = false; r.by = me().username; r.at = stamp(); r.r = (r.r || '') + ' · confirmed'; });
    log('CONFIRM', list.length + ' doctors', 'Status ' + ymLabel(ym), 'proposed', 'confirmed', ''); save(); rerender(); toast('Confirmed');
  } }]);
}
function exportMonthly() {
  const ym = PERIOD, prev = shiftYm(ym, -1);
  downloadCsv(`monthly_status_${ym}.csv`, [['Dr. Code', 'Doctor Name', 'Type', 'Team Leader', 'Status ' + ymLabel(ym), 'Status ' + ymLabel(prev), 'LOA at month end (derived)', 'Check (derived)', 'Reason / remark', 'Updated by', 'Updated at'],
    ...L().filter(d => d.rec === 'Active').map(d => { const r = rec(d, ym), p = rec(d, prev), c = r && checkMonth(d, ym, r.s); return [d.drCode, d.name, d.type, d.tl, r ? r.s : 'Not recorded', p ? p.s : '', loaAsOf(d, ym).t, c ? c.t : 'ok', r ? r.r : '', r ? r.by : '', r ? r.at : '']; })]);
  toast('Exported ' + ymLong(ym));
}

/* ---------- LOA tracker ---------- */
VIEWS.loa = () => {
  const lanes = [['expired', 'Expired', 'b-bad'], ['d30', '≤ 30 days', 'b-bad'], ['d60', '31–60 days', 'b-warn'], ['d90', '61–90 days', 'b-warn'], ['invalid', 'Invalid LOA', 'b-bad'], ['missing', 'No agreement', 'b-bad']];
  const hold = L().filter(d => { const r = rec(d, PERIOD); return r && ['HOLD', 'LOA PENDING'].includes(r.s); });
  $('#view').innerHTML = `<div class="row mb"><span class="hint">Buckets are ${DER} from LOA end date and LOA status as of ${fmt(TODAY)}.</span><span class="sp"></span><button class="btn" onclick="draftReminders()">✉ Draft renewal reminders</button></div>
  <div class="grid g6">${lanes.map(([k, l, c]) => { const it = L().filter(d => loaFlag(d).k === k).sort((a, b) => (a.end || '').localeCompare(b.end || ''));
    return `<div style="background:#eaeef3;border-radius:10px;padding:8px;min-height:140px"><div class="row" style="margin:2px 4px 8px"><b class="small">${l}</b><span class="sp"></span><span class="badge ${c}">${it.length}</span></div>
    ${it.slice(0, 9).map(d => `<div class="card" style="padding:7px 9px;margin-bottom:6px;cursor:pointer;font-size:12px" onclick="openDoc('${d.id}','Fields')"><b>${esc(d.name)}</b><br><span class="mono mute">${esc(d.drCode)}</span> · ${d.type}<br>${d.end ? 'End ' + fmt(d.end) + ' · ' + daysTo(d.end) + ' d' : esc(d.loa)}</div>`).join('')}${it.length > 9 ? `<div class="hint" style="padding:4px">+ ${it.length - 9} more</div>` : ''}</div>`; }).join('')}</div>
  <div class="card mt"><div class="hd"><h3>On HOLD / LOA PENDING — ${ymLong(PERIOD)}</h3><span class="badge b-pur">${hold.length}</span></div>
    <table><thead><tr><th>Dr Code</th><th>Doctor</th><th>Type</th><th>Status</th><th>LOA</th><th>LOA end</th><th>Reason</th></tr></thead><tbody>
    ${hold.map(d => { const r = rec(d, PERIOD); return `<tr class="click" onclick="openDoc('${d.id}','Monthly')"><td class="mono">${esc(d.drCode)}</td><td>${esc(d.name)}</td><td>${d.type}</td><td>${stBadge(r.s)}</td><td>${loaBadge(d.loa)}</td><td>${fmt(d.end)}</td><td class="mute">${esc(r.r || '—')}</td></tr>`; }).join('')}</tbody></table></div>`;
};
function draftReminders() {
  const list = L().filter(d => ['d30', 'd60', 'expired'].includes(loaFlag(d).k)).slice(0, 4);
  modal('Draft LOA renewal reminders', `<div class="note warn mb">Drafts only — nothing is sent. Copy and send from Outlook after review.</div>` +
    list.map(d => `<div class="note mb" style="background:#fff"><b>To: ${esc(d.tl)}</b><br>Subject: LOA renewal — ${esc(d.name)} (${esc(d.drCode)})<br><br>The LOA for ${esc(d.name)} ${daysTo(d.end) < 0 ? 'expired on' : 'ends on'} ${fmt(d.end)}. Please arrange renewal and share the signed copy with Finance.</div>`).join(''),
    [{ t: 'Close' }, { t: 'Copy all', pri: 1, fn: () => { navigator.clipboard && navigator.clipboard.writeText(list.map(d => `LOA renewal — ${d.name} (${d.drCode}) ends ${fmt(d.end)}`).join('\n')); toast('Copied to clipboard'); } }]);
}

/* ---------- Code mapping ---------- */
VIEWS.codes = () => {
  const bad = d => !d.gl || !RE.gl.test(d.gl) || L().filter(x => x.gl === d.gl).length > 1 || (d.drCode && L().filter(x => x.drCode === d.drCode).length > 1) || !d.his;
  const issues = L().filter(bad);
  $('#view').innerHTML = `<div class="grid g4 mb">${kpi('Mapped Dr ↔ Sun Code', L().filter(d => d.gl).length, 'of ' + L().length, 'ok')}${kpi('Sun Code gaps', L().filter(d => !d.gl).length, 'no Sun Code', 'bad')}${kpi('Conflicts', L().filter(d => d.gl && (!RE.gl.test(d.gl) || L().filter(x => x.gl === d.gl).length > 1)).length + L().filter(d => d.drCode && L().filter(x => x.drCode === d.drCode).length > 1).length, 'duplicate / invalid', 'bad')}${kpi('HIS not linked', L().filter(d => !d.his).length, 'no HIS Doctor ID', 'warn')}</div>
  <div class="card"><div class="filters"><b>Dr Code ↔ Sun Code ↔ HIS Doctor ID ↔ Oracle Payee</b><span class="sp"></span><label class="row small"><input type="checkbox" id="onlyIss"> Issues only (${issues.length})</label></div>
  <div class="tbl-wrap"><table><thead><tr><th>Internal ID</th><th>Doctor</th><th>Dr Code</th><th>Sun Code</th><th>Check</th><th>HIS Doctor ID</th><th>Oracle Payee ID</th></tr></thead><tbody id="ctb"></tbody></table></div></div>`;
  const draw = only => $('#ctb').innerHTML = (only ? issues : L()).map(d => `<tr class="click" onclick="openDoc('${d.id}','Codes')"><td class="mono mute">${d.id}</td><td>${esc(d.name)}</td><td class="mono">${esc(d.drCode)}${L().filter(x => x.drCode === d.drCode).length > 1 ? ' <span class="badge b-bad">dup</span>' : ''}</td><td class="mono">${esc(d.gl || '—')}</td><td>${glCheck(d)}</td><td class="mono">${d.his ? esc(d.his) : '<span class="badge b-warn">not linked</span>'}</td><td class="mute">— future</td></tr>`).join('');
  draw(false); $('#onlyIss').onchange = e => draw(e.target.checked);
};

/* ---------- Non-compliance ---------- */
let nc = { owner: '', kind: '', sev: '', st: 'open', q: '' };
VIEWS.nc = (o = {}) => {
  if (o.owner !== undefined) nc.owner = o.owner;
  const all = allIssues(), open = all.filter(i => i.tr.status !== 'Not applicable');
  let list = nc.st === 'open' ? open : nc.st === 'na' ? all.filter(i => i.tr.status === 'Not applicable') : all;
  if (nc.owner) list = list.filter(i => i.owner === nc.owner);
  if (nc.kind) list = list.filter(i => i.kind === nc.kind);
  if (nc.sev) list = list.filter(i => i.sev === nc.sev);
  if (nc.q) { const q = nc.q.toLowerCase(); list = list.filter(i => (i.d.name + ' ' + i.d.drCode + ' ' + i.text).toLowerCase().includes(q)); }
  const so = { high: 0, med: 1, low: 2 }; list.sort((a, b) => so[a.sev] - so[b.sev] || a.d.name.localeCompare(b.d.name));
  const ownerCard = (k, l, cls) => { const n = k ? open.filter(i => i.owner === k).length : open.length; const docsN = (k ? open.filter(i => i.owner === k) : open).filter(i => i.kind === 'doc').length;
    return `<div class="card kpi ${nc.owner === k ? 'sel' : ''}" onclick="nc.owner='${k}';VIEWS.nc()"><div class="l">${k ? `<span class="badge ${cls}">${l}</span>` : l}</div><div class="v">${n}</div><div class="d">${docsN} documents not available · ${n - docsN} fields / LOA</div></div>`; };
  $('#view').innerHTML = `<div class="grid g4 mb">${ownerCard('', 'All open items')}${ownerCard('fin', 'Finance', 'b-info')}${ownerCard('med', 'Medical Head', 'b-pur')}${ownerCard('hr', 'HR Head', 'b-warn')}</div>
  <div class="card"><div class="filters">
    <input id="ncQ" placeholder="Search doctor or issue…" value="${esc(nc.q)}" style="width:220px">
    <select id="ncK"><option value="">All types</option><option value="doc" ${nc.kind === 'doc' ? 'selected' : ''}>Documents not available</option><option value="field" ${nc.kind === 'field' ? 'selected' : ''}>Missing / wrong fields</option><option value="loa" ${nc.kind === 'loa' ? 'selected' : ''}>LOA</option><option value="verify" ${nc.kind === 'verify' ? 'selected' : ''}>Contact not confirmed</option><option value="docv" ${nc.kind === 'docv' ? 'selected' : ''}>Data not verified against document</option></select>
    <select id="ncS"><option value="">All severities</option>${Object.entries(SEV).map(([k, v]) => `<option value="${k}" ${nc.sev === k ? 'selected' : ''}>${v[0]}</option>`).join('')}</select>
    <select id="ncSt"><option value="open" ${nc.st === 'open' ? 'selected' : ''}>Open & in progress</option><option value="na" ${nc.st === 'na' ? 'selected' : ''}>Marked not applicable</option><option value="all" ${nc.st === 'all' ? 'selected' : ''}>All</option></select>
    <span class="sp"></span><button class="btn" onclick="reminderDraft(nc.owner||'all')">✉ Draft reminder${nc.owner ? ' to ' + OWNERS[nc.owner] : ''}</button><button class="btn" onclick="exportIssues()">⭳ Export CSV</button></div>
  <div class="tbl-wrap">${issueTable(list.slice(0, 300), 'nc')}</div>
  <div class="filters" style="border-top:1px solid var(--line);border-bottom:0"><span class="hint">${list.length} items${list.length > 300 ? ' (first 300 shown — narrow the filters)' : ''} · Medical Head owns MMC, qualifications and indemnity; HR Head owns PAN copy, empanelment, resume and contact data; Finance owns PAN, bank, Sun Code and LOA.</span></div></div>`;
  $('#ncQ').onchange = e => { nc.q = e.target.value; VIEWS.nc(); };
  $('#ncK').onchange = e => { nc.kind = e.target.value; VIEWS.nc(); };
  $('#ncS').onchange = e => { nc.sev = e.target.value; VIEWS.nc(); };
  $('#ncSt').onchange = e => { nc.st = e.target.value; VIEWS.nc(); };
};
function exportIssues() {
  const l = allIssues();
  downloadCsv(`non_compliance_${TODAY}.csv`, [['Dr. Code', 'Doctor Name', 'Issue', 'Type', 'Owner', 'Severity', 'Status', 'Note'], ...l.map(i => [i.d.drCode, i.d.name, i.text, i.kind, OWNERS[i.owner], SEV[i.sev][0], i.tr.status, i.tr.note || ''])]);
  toast('Exported ' + l.length + ' items');
}
function reminderDraft(owner) {
  const l = openIssues().filter(i => owner === 'all' || owner === 'none' || i.owner === owner);
  const byDoc = {}; l.forEach(i => (byDoc[i.d.drCode + ' — ' + i.d.name] = byDoc[i.d.drCode + ' — ' + i.d.name] || []).push(i.text));
  const entries = Object.entries(byDoc).slice(0, 15);
  const text = `Subject: Pending doctor documents / details — ${ymLong(PERIOD)}\n\nDear ${owner in OWNERS ? OWNERS[owner] : 'team'},\n\nThe following items are pending in the doctor master:\n\n` + entries.map(([k, v]) => `• ${k}: ${v.join('; ')}`).join('\n') + (Object.keys(byDoc).length > 15 ? `\n…and ${Object.keys(byDoc).length - 15} more doctors (see attached export).` : '') + `\n\nPlease arrange the documents / corrections.\n\nRegards,\nFinance — CDKD`;
  modal('Draft reminder (not sent)', `<div class="note warn mb">Draft only — review and send from Outlook.</div><textarea style="width:100%;height:320px;font:12.5px Consolas,monospace;padding:10px;border:1px solid var(--line-2);border-radius:8px">${esc(text)}</textarea>`, [{ t: 'Close' }, { t: 'Copy', pri: 1, fn: () => { navigator.clipboard && navigator.clipboard.writeText(text); toast('Copied'); } }], { wide: true });
}

/* ---------- Documents ---------- */
let docTab = 'browse', mdOwner = '', mdQ = '';
VIEWS.docs = (o = {}) => {
  if (o.tab) docTab = o.tab;
  const flat = []; Object.entries(S.files).forEach(([id, m]) => Object.entries(m).forEach(([t, vs]) => vs.forEach(v => flat.push({ id, t, v }))));
  const real = flat.filter(x => !x.v.sample && !x.v.deleted).length;
  const missing = L().reduce((s, d) => s + reqDocs(d).filter(t => !d.docs[t]).length, 0);
  const noFile = L().reduce((s, d) => s + reqDocs(d).filter(t => d.docs[t] && !hasFile(d, t)).length, 0);
  const shaN = {}; flat.forEach(x => { if (x.v.sha && x.v.sha.length > 20 && !x.v.deleted) shaN[x.v.sha] = (shaN[x.v.sha] || 0) + 1; });
  const dupN = Object.values(shaN).filter(n => n > 1).length, lowN = flat.filter(x => x.v.folder && x.v.conf === 'low' && !x.v.deleted).length;
  $('#view').innerHTML = `<div class="grid g4 mb">${REAL ? kpi('Files in system', flat.filter(x => !x.v.deleted).length.toLocaleString('en-IN'), flat.filter(x => x.v.folder).length.toLocaleString('en-IN') + ' from Doctors Master folder', '', "") + kpi('Files to check', lowN.toLocaleString('en-IN'), 'document type guessed from file name', 'warn', "docTab='review';VIEWS.docs()") : kpi('Files in system', flat.filter(x => !x.v.deleted).length, real + ' uploaded here · rest sample', '', "")}${kpi('Documents not available', missing, 'required, not attached', 'bad', "docTab='missing';VIEWS.docs()")}${kpi('Marked Yes but no file', noFile, 'master flag without a stored file', 'warn', "go('nc',{owner:''})")}${REAL ? '' : kpi('Duplicate copies', dupN, 'found by SHA-256', 'warn', "docTab='dups';VIEWS.docs()")}</div>
  <div class="card"><div class="tabs">${[['browse', 'Browse & view'], ['autov', '🔎 Auto-verify results'], ['uploads', 'Uploaded in the app (' + flat.filter(x => !x.v.folder && !x.v.sample && !x.v.deleted).length + ')'], ...(REAL ? [['review', 'Files to check (' + lowN.toLocaleString('en-IN') + ')']] : []), ['missing', 'Documents not available'], ['upload', 'Upload'], ['unmatched', 'Unmatched files'], ['dups', 'Duplicates']].map(([k, l]) => `<button class="${docTab === k ? 'on' : ''}" onclick="docTab='${k}';VIEWS.docs()">${l}</button>`).join('')}</div><div class="bd">${DOCTAB[docTab](flat)}</div></div>`;
  if (docTab === 'upload') bindDrop();
  if (docTab === 'browse') { const i = $('#vpick'); i.onchange = () => { const d = findDoctorInput(i.value); if (d) openViewer(d.id); else toast('Pick a doctor from the list'); }; }
  if (docTab === 'missing') { $('#mdQ').onchange = e => { mdQ = e.target.value; VIEWS.docs(); }; }
};
const doctorDatalist = () => `<datalist id="doclist">${L().map(d => `<option value="${esc(d.drCode + ' — ' + d.name)}">`).join('')}</datalist>`;
const findDoctorInput = v => { const code = String(v).split(' — ')[0].trim().toUpperCase(); return (code && L().find(d => (d.drCode || '').toUpperCase() === code || (d.oldCodes || []).includes(code))) || L().find(d => d.name.toLowerCase() === String(v).toLowerCase()); };
let rvQ = '', rvT = '';
const viewBtn = (id, t, v) => `<button class="btn sm pri" onclick="openViewer('${id}',${DOC_TYPES.indexOf(t)});VW.v=${v};renderViewer()">🗎 View</button>`;
const DOCTAB = {
  uploads: flat => {
    const list = flat.filter(x => !x.v.folder && !x.v.sample && !x.v.deleted).sort((a, b) => b.v.at.localeCompare(a.v.at));
    if (!list.length) return emptyState('Nothing uploaded yet', 'Documents uploaded from the app appear here, newest first.');
    return `<div class="note mb">Every document uploaded from the app. <b>Saved in folder</b> = written to the doctor's folder in Doctors Master (everyone can open it; included in the next database build). <b>This browser only</b> = the server was not running at upload — re-upload it while the app runs from <i>Start Doctor Master App.bat</i>.</div>
    <table><thead><tr><th>When</th><th>Doctor</th><th>Document</th><th>File</th><th>Stored</th><th>Data verified</th><th>By</th><th></th></tr></thead><tbody>
    ${list.map(x => { const d = docById(x.id); if (!d) return ''; const fs = (DOC_FIELDS[x.t] || []).filter(k => COL[k] && d[k] != null && d[k] !== ''), ok = fs.filter(k => dvState(d, k) === 'Verified').length, bad = fs.filter(k => dvState(d, k) === 'Mismatch').length;
      return `<tr><td class="mono">${esc(x.v.at)}</td><td><a href="#" onclick="openDoc('${d.id}','Documents');return false">${esc(d.name)}</a> <span class="mono mute">${esc(d.drCode || '')}</span></td><td>${esc(x.t)} <span class="hint">v${x.v.v}</span></td><td class="small wrap">${esc(x.v.name)}</td>
      <td>${x.v.path ? '<span class="badge b-ok" title="' + esc(x.v.path) + '">saved in folder</span>' : '<span class="badge b-warn">this browser only</span>'}</td>
      <td>${fs.length ? `<span class="badge ${bad ? 'b-bad' : ok === fs.length ? 'b-ok' : 'b-warn'}">${ok}/${fs.length}${bad ? ' · ' + bad + ' differ' : ''}</span>` : '<span class="hint">—</span>'}</td><td>${esc(x.v.by)}</td><td>${viewBtn(d.id, x.t, x.v.v)}</td></tr>`; }).join('')}</tbody></table>`;
  },
  review: flat => {
    const q = rvQ.toLowerCase(), list = flat.filter(x => x.v.folder && x.v.conf === 'low' && !x.v.deleted && (!rvT || x.t === rvT)).map(x => ({ ...x, d: docById(x.id) })).filter(x => x.d && (!q || (x.d.name + ' ' + x.v.name).toLowerCase().includes(q)));
    const types = [...new Set(flat.filter(x => x.v.folder && x.v.conf === 'low').map(x => x.t))];
    return `<div class="note mb">These files were sorted into a document type by guessing from the file name (camera / WhatsApp names, doctor name only, etc.). Open each one and use <b>⇄ Move</b> if the type is wrong. Corrections are logged and kept when the database is rebuilt.</div>
    <div class="row mb"><input placeholder="Search doctor or file…" value="${esc(rvQ)}" onchange="rvQ=this.value;VIEWS.docs()" style="width:260px;padding:6px 9px;border:1px solid var(--line-2);border-radius:7px"><select onchange="rvT=this.value;VIEWS.docs()" style="padding:6px 9px;border:1px solid var(--line-2);border-radius:7px"><option value="">All guessed types</option>${types.map(t => `<option ${rvT === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select><span class="sp"></span><span class="hint">${list.length.toLocaleString('en-IN')} files · first 200 shown</span></div>
    <table><thead><tr><th>Doctor</th><th>File</th><th>Guessed as</th><th>Why</th><th></th></tr></thead><tbody>
    ${list.slice(0, 200).map(x => `<tr><td><a href="#" onclick="openDoc('${x.d.id}','Documents');return false">${esc(x.d.name)}</a><div class="hint">${esc(x.d.spec || '')}</div></td><td class="wrap">${esc(x.v.name)}</td><td>${esc(x.t)}</td><td class="hint">${esc(x.v.rule)}</td><td style="white-space:nowrap"><button class="btn sm" onclick="openViewer('${x.d.id}','${x.t}');VW.v=${x.v.v};renderViewer()">View</button>${can('upload_docs') ? ` <button class="btn sm" onclick="reclassDialog('${x.d.id}','${esc(x.v.path).replace(/'/g, '&#39;')}')">⇄ Move</button>` : ''}</td></tr>`).join('') || `<tr><td colspan="5">${emptyState('Nothing left to check 🎉')}</td></tr>`}</tbody></table>`;
  },
  browse: flat => {
    const recent = flat.filter(x => !x.v.deleted).sort((a, b) => b.v.at.localeCompare(a.v.at)).slice(0, 25);
    return `<div class="row mb"><b>Open a doctor's documents:</b><input id="vpick" list="doclist" placeholder="Type Dr Code or name…" style="width:320px;padding:7px 9px;border:1px solid var(--line-2);border-radius:7px">${doctorDatalist()}<span class="hint">then press Enter</span></div>
    <div class="sec">Latest files</div><table><thead><tr><th>When</th><th>Doctor</th><th>Document</th><th>File</th><th>Version</th><th>By</th><th></th></tr></thead><tbody>
    ${recent.map(x => { const d = docById(x.id); return d ? `<tr><td class="mono">${x.v.at}</td><td>${esc(d.name)} <span class="mono mute">${esc(d.drCode)}</span></td><td>${x.t}</td><td class="small">${esc(x.v.name)}${x.v.sample ? ' <span class="badge b-grey">sample</span>' : ''}</td><td>v${x.v.v}</td><td>${esc(x.v.by)}</td><td><button class="btn sm" onclick="openViewer('${d.id}',${DOC_TYPES.indexOf(x.t)})">View</button></td></tr>` : ''; }).join('')}</tbody></table>`;
  },
  missing: () => {
    const types = DOCS.filter(x => !mdOwner || x.o === mdOwner).map(x => x.t);
    const q = mdQ.toLowerCase();
    const rows = L().filter(d => !q || (d.name + ' ' + d.drCode).toLowerCase().includes(q)).map(d => ({ d, miss: types.filter(t => reqDocs(d).includes(t) && !d.docs[t]).length })).filter(x => x.miss).sort((a, b) => b.miss - a.miss);
    return `<div class="row mb"><div class="chips">${[['', 'All owners'], ['med', 'Medical Head'], ['hr', 'HR Head'], ['fin', 'Finance']].map(([k, l]) => `<span class="chip ${mdOwner === k ? 'on' : ''}" onclick="mdOwner='${k}';VIEWS.docs()">${l}</span>`).join('')}</div><input id="mdQ" placeholder="Search doctor…" value="${esc(mdQ)}" style="padding:6px 9px;border:1px solid var(--line-2);border-radius:7px"><span class="sp"></span><span class="legend"><span><i style="background:#bbf7d0"></i>on file</span><span><i style="background:#fde68a"></i>Yes, no file</span><span><i style="background:#fecaca"></i>not available — click to upload</span><span><i style="background:#f1f5f9"></i>not required</span></span></div>
    <div class="tbl-wrap"><table class="heat sticky1"><thead><tr><th>Doctor</th><th>Missing</th>${types.map(t => `<th style="text-align:center;font-size:10px;white-space:normal;min-width:62px">${t}</th>`).join('')}</tr></thead><tbody>
    ${rows.slice(0, 150).map(({ d, miss }) => `<tr><td><a href="#" onclick="openDoc('${d.id}','Documents');return false">${esc(d.name)}</a> <span class="mono mute">${esc(d.drCode)}</span></td><td><b>${miss}</b></td>${types.map(t => { const req = reqDocs(d).includes(t), ti = DOC_TYPES.indexOf(t);
      const col = !req ? '#f1f5f9' : d.docs[t] ? (hasFile(d, t) ? '#bbf7d0' : '#fde68a') : '#fecaca';
      const act = !req ? '' : hasFile(d, t) ? `openViewer('${d.id}',${ti})` : canUploadType(t) ? `uploadDialog('${d.id}',${ti})` : '';
      return `<td class="h"><span class="dot" style="background:${col};${act ? 'cursor:pointer' : ''}" title="${t}: ${!req ? 'not required' : d.docs[t] ? (hasFile(d, t) ? 'on file — click to view' : 'marked Yes, no file') : 'not available' + (act ? ' — click to upload' : '')}" ${act ? `onclick="${act}"` : ''}></span></td>`; }).join('')}</tr>`).join('') || `<tr><td colspan="${types.length + 2}">${emptyState('No documents missing for this owner 🎉')}</td></tr>`}</tbody></table></div>`;
  },
  upload: () => `<div class="drop" id="drop"><div class="big">⇪</div><b>Drop a file here</b> or click to choose<br><span class="small">PDF, JPG, PNG, DOC/DOCX, XLS/XLSX, CSV · max ${MAX_MB} MB · you pick the doctor and document type next</span><input type="file" id="dropFile" hidden accept="${UPLOAD_EXT.map(e => '.' + e).join(',')}"></div>
    <div class="note mt">Uploaded files are stored with a SHA-256 hash. If the same file is already stored for any doctor you will be warned before saving a duplicate. In this prototype files stay in this browser; the full application stores them under <span class="mono">/Doctors/&lt;DrCode&gt;/&lt;DocType&gt;/v&lt;n&gt;</span> on the shared folder.</div>`,
  unmatched: () => REAL ? `<div class="note mb">Files the folder build could not match to one doctor are kept in <span class="mono">Doctors Master\\_NOT MATCHED - REVIEW</span> (not loaded here). Move a file into the right doctor's folder and run <span class="mono">python tools\\build_database.py</span> to pick it up.</div>` : `<div class="note mb">Files found in the shared folders that could not be matched to a doctor by Dr Code, PAN or name. Fills in after the folder scan runs.</div>${emptyState('Waiting for the folder scan', 'Run the scan from Settings once the OneDrive copy has finished.')}`,
  dups: () => `<div class="note mb">Identical files (same SHA-256). One copy is kept — clean name first, then shortest path, then oldest; others move to <span class="mono">_DUPLICATES_REVIEW</span> with an undo log. Nothing is deleted. Run <span class="mono">tools\\find_duplicates.py</span> once the copy has finished.</div>${emptyState('No scan results yet', 'Results of the duplicate scan will be listed here.')}`
};
function bindDrop() {
  const z = $('#drop'), f = $('#dropFile');
  z.onclick = () => f.click(); f.onchange = () => f.files[0] && uploadDialog(null, null, f.files[0]);
  ['dragenter', 'dragover'].forEach(e => z.addEventListener(e, ev => { ev.preventDefault(); z.classList.add('hover'); }));
  ['dragleave', 'drop'].forEach(e => z.addEventListener(e, ev => { ev.preventDefault(); z.classList.remove('hover'); if (e === 'drop' && ev.dataTransfer.files[0]) uploadDialog(null, null, ev.dataTransfer.files[0]); }));
}
const mimeOf = ext => ({ pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', csv: 'text/csv', txt: 'text/plain', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }[ext] || 'application/octet-stream');
function findSha(sha) { for (const [id, m] of Object.entries(S.files)) for (const [t, vs] of Object.entries(m)) for (const v of vs) if (!v.deleted && v.sha === sha) return { d: docById(id), t, v }; return null; }
function uploadDialog(id, t, file) {
  if (typeof t === 'number') t = DOC_TYPES[t];
  const types = DOC_TYPES.filter(canUploadType);
  if (!types.length) return toast('Your role cannot upload documents');
  const d = id ? docById(id) : null; let dupAck = false;
  modal('Upload document', `
    ${d ? `<dl class="kv mb"><dt>Doctor</dt><dd><b>${esc(d.name)}</b> <span class="mono mute">${esc(d.drCode)}</span></dd></dl>` : `<div class="field"><label>Doctor *</label><input name="doc" list="doclist" placeholder="Type Dr Code or name…">${doctorDatalist()}</div>`}
    <div class="field"><label>Document type *</label><select name="t">${types.map(x => `<option ${x === t ? 'selected' : ''}>${x}</option>`).join('')}</select>${types.length < DOC_TYPES.length ? `<div class="hint">You can upload ${me().scope === 'med' ? 'medical' : me().scope === 'hr' ? 'HR' : 'the allowed'} documents only.</div>` : ''}</div>
    <div class="field"><label>File *</label>${file ? `<div><b>${esc(file.name)}</b> <span class="hint">${(file.size / 1024).toFixed(0)} KB</span></div>` : `<input type="file" name="f" accept="${UPLOAD_EXT.map(e => '.' + e).join(',')}">`}</div>
    <div class="grid g2" style="gap:0 14px"><div class="field"><label>Valid until (if the document expires)</label><input type="date" name="exp"></div><div class="field"><label>Remark</label><input name="rm" placeholder="optional"></div></div>
    <div class="hint">Allowed: ${UPLOAD_EXT.join(', ').toUpperCase()} · max ${MAX_MB} MB. A new upload becomes the next version; earlier versions are kept.</div><label class="ux-phone-chk"><input type="checkbox" name="ph"> Photo taken on a phone: hold for approval before it is filed</label><div id="dupWarn"></div>`,
    [{ t: 'Cancel' }, { t: 'Upload', pri: 1, fn: async box => {
      const doc = d || findDoctorInput(box.querySelector('[name=doc]').value);
      if (!doc) { fieldErr(box, 'doc', 'Pick a doctor from the list'); return false; }
      const f = file || (box.querySelector('[name=f]').files || [])[0];
      if (!f) { fieldErr(box, 'f', 'Choose a file'); return false; }
      const ext = (f.name.split('.').pop() || '').toLowerCase();
      const ferr = !UPLOAD_EXT.includes(ext) ? `.${ext} files are not allowed` : f.size === 0 ? 'The file is empty' : f.size > MAX_MB * 1048576 ? `File is ${(f.size / 1048576).toFixed(1)} MB — limit is ${MAX_MB} MB` : '';
      if (ferr) { if (file) toast(ferr); else fieldErr(box, 'f', ferr); return false; }
      const type = box.querySelector('[name=t]').value, exp = box.querySelector('[name=exp]').value, rm = box.querySelector('[name=rm]').value.trim();
      const sha = await sha256(f), dup = sha !== 'unavailable' && findSha(sha);
      if (dup && !dupAck) { dupAck = true; $('#dupWarn').innerHTML = `<div class="note warn mt">⚠ This exact file is already stored as <b>${esc(dup.t)}</b> v${dup.v.v} for <b>${esc(dup.d.name)}</b>. Click <b>Upload</b> again to save it anyway, or Cancel.</div>`; return false; }
      // save into the doctor's folder on the shared drive (via tools/serve.py); fall back to this browser only if the server is not reachable
      const phone = !!box.querySelector('[name=ph]').checked;
      const srv = await serverUpload(doc, type, f, exp, rm, { phone });
      if (phone) {
        // phone photos are never filed directly: they wait in the approval queue until a checker decides
        if (!srv) { toast('Server not reachable: a phone photo cannot be kept in this browser. Try again when the server is back.'); return false; }
        const a = { id: nextCr(), kind: 'doc', title: `${type} photo from phone: ${doc.name}`, docId: doc.id, docType: type, path: srv.path, fileName: f.name, size: f.size, sha, exp: exp || null, rm: rm || '', by: me().username, at: stamp(), reason: 'Photo taken on a phone', status: 'Pending' };
        S.approvals.unshift(a);
        log('SUBMIT', doc.drCode || doc.id, a.id, '', `${type} photo waiting for approval`, rm);
        save(); rerender(); toast(`${a.id} sent for approval. Not filed until a checker approves.`);
        return;
      }
      let key = null;
      if (!srv) { key = 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); await idb.put(key, f); }
      const m = S.files[doc.id] || (S.files[doc.id] = {}), arr = m[type] || (m[type] = []);
      const v = (arr.length ? Math.max(...arr.map(x => x.v)) : 0) + 1;
      arr.push({ v, name: f.name, size: f.size, mime: f.type || mimeOf(ext), sha, by: me().username, at: stamp(), key, path: srv ? srv.path : null, sample: false, expiry: exp || null, remark: rm });
      if (srv && !doc.folder) { doc.folder = srv.folder; doc.noFolder = false; }
      if (!srv && REAL) toast('Server not reachable — the file is kept in this browser only. Start the app with "Start Doctor Master App.bat" to save it to the doctor\'s folder.');
      const was = doc.docs[type]; doc.docs[type] = true;
      log('UPLOAD', doc.drCode || doc.id, type, was ? 'v' + (v - 1) : 'not attached', 'v' + v + ' · ' + f.name + (dup ? ' (duplicate acknowledged)' : ''), rm);
      if (type === 'Professional indemnity' && exp) { const o = doc.indemDate; doc.indemDate = exp; doc.indemnity = exp < TODAY ? 'Expired' : 'Valid'; log('UPDATE', doc.drCode, COL.indemDate.label, showVal('indemDate', o), showVal('indemDate', exp), 'From uploaded indemnity'); }
      if (type === 'MMC renewal' && exp) { const o = doc.mmcValid; doc.mmcValid = exp; log('UPDATE', doc.drCode, COL.mmcValid.label, showVal('mmcValid', o), showVal('mmcValid', exp), 'From uploaded MMC renewal'); }
      save(); rerender(); toast(`${type} v${v} uploaded for ${doc.name}${srv ? ' — saved in the doctor\'s folder' : ''} — logged`);
      if (DOC_FIELDS[type] && canDv(DOC_FIELDS[type][0])) setTimeout(() => openViewer(doc.id, type), 300);   // straight to verifying the data on it
    } }]);
}

async function serverUpload(doc, type, f, exp, rm, opts = {}) {
  if (!REAL || location.protocol === 'file:') return null;
  const enc = encodeURIComponent, folder = doc.folder || '';
  const h = { 'X-Doctor-Id': enc(doc.id), 'X-Doc-Type': enc(type), 'X-File-Name': enc(f.name), 'X-User': enc(me().username), 'X-Expiry': enc(exp || ''), 'X-Remark': enc(rm || '') };
  if (opts.phone) h['X-Source'] = 'phone';
  if (folder) h['X-Folder'] = enc(folder); else h['X-New-Folder'] = enc(doc.name + ' - ' + (doc.spec || 'Speciality'));
  try {
    const r = await fetch('/api/upload', { method: 'POST', headers: h, body: f });
    const j = await r.json();
    if (!r.ok) { toast('Upload to folder failed: ' + (j.error || r.status)); return null; }
    return j;
  } catch (e) { return null; }
}

/* ---------- data verification against the uploaded / folder document ----------
   d.dv[field] = { st: 'match' | 'mismatch', val, by, at, doc, file, path, sha, note }
   A verification is for one value: if the value is changed later it shows "Changed since verified". */
const DVST = { 'Verified': ['b-ok', '✓ verified'], 'Mismatch': ['b-bad', '✗ differs from document'], 'Changed since verified': ['b-warn', '⟳ changed — re-verify'], 'Not verified': ['b-grey', 'not verified'], 'No document': ['b-grey', 'no document'], 'No value': ['b-grey', '—'] };
function dvState(d, k) {
  const v = d[k], r = (d.dv || {})[k];
  if (v == null || v === '') return 'No value';
  if (r && String(r.val) === String(v)) return r.st === 'match' ? 'Verified' : 'Mismatch';
  if (r) return 'Changed since verified';
  return (FIELD_DOCS[k] || []).some(t => hasFile(d, t)) ? 'Not verified' : 'No document';
}
function dvBadge(d, k) {
  if (!FIELD_DOCS[k]) return '';
  const st = dvState(d, k); if (st === 'No value' || (st === 'No document' && !KEY_VERIFY.includes(k))) return '';
  const r = (d.dv || {})[k], tip = r ? `${r.st === 'match' ? 'Verified' : 'Marked as different'} by ${r.by} on ${r.at} against ${r.doc} (${r.file})${r.note ? ' — ' + r.note : ''}` : st === 'No document' ? 'Upload the ' + FIELD_DOCS[k][0] + ' to verify this value' : 'Open the ' + FIELD_DOCS[k].filter(t => hasFile(d, t)).join(' / ') + ' and confirm the value';
  return ` <span class="badge ${DVST[st][0]}" title="${esc(tip)}">${DVST[st][1]}</span>`;
}
const canDv = k => (can('edit_master') || can('upload_docs')) && fieldScopeOk(k);
const normId = x => String(x ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
/* maker-checker: whoever last typed the value may not be the one who confirms it against the document */
function lastEditor(d, k) { const a = S.audit.find(a => (a.doc === d.drCode || a.doc === d.id) && a.field === (COL[k] || {}).label && /UPDATE|APPROVE/.test(a.act)); return a ? a.user : null; }
function dvMark(id, k, st) {
  const d = docById(id), vs = vers(d, VW.t), v = VW.v != null ? vs.find(x => x.v === VW.v) : vs[vs.length - 1];
  if (!v) return toast('Open the document first');
  if (!canDv(k)) return toast('Your role cannot verify ' + COL[k].label);
  if (st === 'match' && lastEditor(d, k) === me().username) return toast('You entered this value — another person must verify it against the document (maker-checker)');
  const rec = note => {
    d.dv = d.dv || {};
    d.dv[k] = { st, val: d[k], by: me().username, at: stamp(), doc: VW.t, file: v.name, path: v.path || null, sha: v.sha, note: note || '' };
    log(st === 'match' ? 'DOC-VERIFIED' : 'DOC-MISMATCH', d.drCode || d.id, COL[k].label, '', (st === 'match' ? 'matches ' : 'differs from ') + VW.t + ' v' + v.v, (note || '') + ' · ' + v.name);
    save(); rerender();
  };
  if (st === 'match') { rec(); toast(COL[k].label + ' verified against ' + VW.t); return; }
  modal(`${COL[k].label} differs from the ${esc(VW.t)}`, `<dl class="kv mb"><dt>In the system</dt><dd><b>${esc(showVal(k, d[k], true))}</b></dd><dt>Document</dt><dd>${esc(v.name)}</dd></dl>
    <div class="field"><label>What does the document show? *</label><input name="n" placeholder="e.g. the value as printed on the document"></div>
    <div class="hint">The mismatch is logged and raised as a high-priority non-compliance. ${canEditField(k) ? 'Use <b>Record & correct</b> to put the document value into the master' + (SENSITIVE.includes(k) ? ' (goes to Finance Controller approval)' : '') + '.' : ''}</div>`,
    [{ t: 'Cancel' }, { t: 'Record mismatch', fn: box => { const n = box.querySelector('[name=n]').value.trim(); if (!n) { fieldErr(box, 'n', 'Write what the document shows'); return false; } rec('Document shows: ' + n); toast('Mismatch recorded'); } },
     ...(canEditField(k) ? [{ t: 'Record & correct', pri: 1, fn: box => { const n = box.querySelector('[name=n]').value.trim(); if (!n) { fieldErr(box, 'n', 'Write what the document shows'); return false; } rec('Document shows: ' + n); setTimeout(() => fixField(id, k), 50); } }] : [])]);
}
function dvPanel(d, t, v) {
  const fs = DOC_FIELDS[t]; if (!fs || !v) return '';
  const fname = normId(v.name);
  const ad = (d.acDoc || {})[t], adOk = ad && ad.file === v.name;
  return `<div class="sec">Verify data against this document</div>
  <button class="btn pri" style="width:100%;margin-bottom:6px" onclick="runAutoVerify('${d.id}','${t}')">🔎 Auto-verify — read this document & compare</button>
  ${adOk ? `<div class="hint mb">Read ${esc(ad.at)} · ${ad.nameOnDoc ? '<span style="color:var(--ok)">doctor name found on document</span>' : ad.nameOnDoc === null ? '<span style="color:var(--warn)">doctor name could not be checked — part of the document is in a script the reader cannot read; check by eye</span>' : '<b style="color:var(--bad)">⚠ doctor name NOT found on document</b>'}${ad.chars < 30 ? ' · <b>little text could be read</b>' : ''}</div>` : '<div class="hint mb">Or compare each value with the document on the left.</div>'}
  ${fs.filter(k => COL[k]).map(k => { const st = dvState(d, k), r = (d.dv || {})[k], val = d[k], has = val != null && val !== '';
    const hint = has && normId(val).length >= 4 && fname.includes(normId(val)) ? '<div class="hint" style="color:var(--ok)">✓ file name contains this value</div>' : '';
    return `<div class="dvrow"><div class="row" style="gap:6px"><b style="font-size:12.5px">${COL[k].label}</b><span class="sp"></span><span class="badge ${DVST[st][0]}">${DVST[st][1]}</span></div>${acBadge(d, k)}
      <div class="mono" style="margin:3px 0;word-break:break-all">${has ? esc(showVal(k, val, true)) : '<span class="mute">not recorded</span>'}${d.src && d.src[k] ? ` <span class="tag auto">${esc(/older/.test(d.src[k]) ? 'older sheet' : d.src[k])}</span>` : ''}</div>${hint}
      ${r ? `<div class="hint">${r.st === 'match' ? 'Verified' : 'Differs'} · ${esc(r.by)} · ${esc(r.at)}${r.doc !== t ? ' · against ' + esc(r.doc) : ''}${r.note ? ' · ' + esc(r.note) : ''}</div>` : ''}
      <div class="row" style="gap:6px;margin-top:4px">${has && canDv(k) ? `<button class="btn sm" style="border-color:#86efac;color:var(--ok)" onclick="dvMark('${d.id}','${k}','match')">✓ Matches</button><button class="btn sm dan" onclick="dvMark('${d.id}','${k}','mismatch')">✗ Differs</button>` : ''}${canEditField(k) ? `<button class="btn sm ${has ? '' : 'pri'}" onclick="enterFromDoc('${d.id}','${k}')" title="Reads this document (PDF / image / Word) and suggests the value">${has ? '↻ Read from document' : '✎ Enter from document'}</button>` : ''}</div></div>`; }).join('')}`;
}

/* ---------- folder files: confidence badge and re-classification ---------- */
const confBadge = c => ({ high: '<span class="badge b-ok" title="File name clearly states the document type">high</span>', medium: '<span class="badge b-info" title="Likely — worth a quick look">medium</span>', low: '<span class="badge b-warn" title="Guess — open the file and correct the type if needed">low · check</span>', user: '<span class="badge b-pur" title="Corrected by a user">corrected</span>' }[c] || '');
function reclassDialog(id, path) {
  const d = docById(id), cur = Object.entries(S.files[id] || {}).find(([, vs]) => vs.some(v => v.path === path));
  if (!cur) return;
  const v = cur[1].find(x => x.path === path);
  modal('Move file to another document type', `<div class="mb"><b>${esc(v.name)}</b><div class="hint">${esc(d.name)} · now sorted as <b>${esc(cur[0])}</b></div></div>
    <div class="field"><label>Correct document type</label><select name="t">${DOC_TYPES.map(t => `<option ${t === cur[0] ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></div>
    <div class="hint">The file stays where it is in the Doctors Master folder — only its type in this system changes. The change is logged.</div>`,
    [{ t: 'Cancel' }, { t: 'Move', pri: 1, fn: box => {
      const t = box.querySelector('[name=t]').value; if (t === cur[0]) return;
      S.reclass[path] = t; attachFolderFiles(); log('RECLASSIFY', d.drCode || d.id, v.name, cur[0], t, 'Document type corrected'); save();
      if ($('#viewer').classList.contains('open')) { VW.t = t; VW.v = null; } rerender(); toast('Moved to ' + t);
    } }]);
}

/* ---------- Document viewer ---------- */
const VW = { id: null, t: null, v: null, url: null };
function openViewer(id, t) {
  const d = docById(id); if (typeof t === 'number') t = DOC_TYPES[t];
  VW.id = id; VW.v = null; VW.t = t || reqDocs(d).find(x => hasFile(d, x)) || reqDocs(d)[0] || DOC_TYPES[0];
  $('#viewer').classList.add('open'); renderViewer();
}
function closeViewer() { $('#viewer').classList.remove('open'); if (VW.url) { URL.revokeObjectURL(VW.url); VW.url = null; } }
function vwTypes(d) { const req = reqDocs(d); return [...req, ...DOC_TYPES.filter(t => !req.includes(t))]; }
function docState(d, t) {
  if (!reqDocs(d).includes(t) && !hasFile(d, t)) return { ic: '–', c: 'mute', tx: 'Not required' };
  if (hasFile(d, t)) return { ic: '✓', c: 'b-ok', tx: 'On file' };
  if (d.docs[t]) return { ic: '!', c: 'b-warn', tx: 'Marked Yes, no file' };
  return { ic: '✗', c: 'b-bad', tx: 'Not available' };
}
function renderViewer() {
  const d = docById(VW.id); if (!d) return closeViewer();
  const vs = vers(d, VW.t), curV = VW.v != null ? vs.find(v => v.v === VW.v) : vs[vs.length - 1], ti = DOC_TYPES.indexOf(VW.t), st = docState(d, VW.t);
  $('#viewer').innerHTML = `<div class="vbox"><div class="vh"><b>${esc(d.name)}</b><span class="mono mute">${esc(d.drCode)}</span><span class="sub">· Document viewer</span><span class="sp"></span><span class="hint"><span class="kbd">↑</span><span class="kbd">↓</span> switch document · <span class="kbd">Esc</span> close</span><button class="btn sm" onclick="closeViewer()">✕ Close</button></div>
  <div class="vgrid"><div class="vlist">${vwTypes(d).map(t => { const s = docState(d, t); return `<button class="${t === VW.t ? 'on' : ''}" onclick="VW.t=DOC_TYPES[${DOC_TYPES.indexOf(t)}];VW.v=null;renderViewer()"><span class="st"><span class="badge ${s.c}" style="padding:0 6px">${s.ic}</span></span><span style="flex:1">${t}</span>${vers(d, t).length > 1 ? `<span class="hint">v${vers(d, t).length}</span>` : ''}</button>`; }).join('')}</div>
  <div class="vprev" id="vprev"><div class="empty">Loading…</div></div>
  <div class="vmeta"><div style="font-size:15px;font-weight:600">${VW.t}</div><div class="row mt"><span class="badge ${st.c}">${st.tx}</span><span class="badge ${OWNER_BADGE[DOC_OWNER[VW.t]]}">${OWNERS[DOC_OWNER[VW.t]]}</span></div>
    ${curV ? `<div class="sec">This version</div><dl class="kv" style="grid-template-columns:90px 1fr;font-size:12.5px"><dt>Version</dt><dd>v${curV.v}${curV.sample ? ' <span class="badge b-grey">sample</span>' : ''}</dd><dt>File</dt><dd style="word-break:break-all">${esc(curV.name)}</dd><dt>Size</dt><dd>${(curV.size / 1024).toFixed(0)} KB</dd><dt>${curV.folder ? 'Source' : 'Uploaded'}</dt><dd>${esc(curV.by)}<br>${curV.folder ? 'modified ' + curV.at.slice(0, 10) : curV.at}</dd>${curV.folder ? `<dt>Folder path</dt><dd style="word-break:break-all;font-size:11.5px">${esc(curV.path)}</dd><dt>Sorted by</dt><dd>${confBadge(curV.conf)} <span class="hint">${esc(curV.rule)}</span></dd>` : ''}${curV.expiry ? `<dt>Valid until</dt><dd>${fmt(curV.expiry)} ${curV.expiry < TODAY ? '<span class="badge b-bad">expired</span>' : ''}</dd>` : ''}${curV.remark ? `<dt>Remark</dt><dd>${esc(curV.remark)}</dd>` : ''}<dt>SHA-256</dt><dd class="mono" style="word-break:break-all;font-size:10.5px">${curV.sha}</dd></dl>` : ''}
    ${vs.length ? `<div class="sec">Versions</div>${vs.slice().reverse().map(v => `<button class="btn sm ${curV && v.v === curV.v ? 'pri' : ''}" style="margin:0 4px 4px 0" onclick="VW.v=${v.v};renderViewer()">v${v.v} · ${v.at.slice(0, 10)}</button>`).join('')}` : ''}
    <div class="sec">Actions</div><div style="display:flex;flex-direction:column;gap:6px">
      ${canUploadType(VW.t) ? `<button class="btn pri" onclick="uploadDialog('${d.id}',${ti})">⇪ ${vs.length ? 'Upload new version' : 'Upload'}</button>` : '<span class="hint">You cannot upload this document type.</span>'}
      ${curV && !curV.sample ? `<button class="btn" onclick="downloadVersion()">⭳ Download</button>` : ''}
      ${curV && curV.folder && can('upload_docs') ? `<button class="btn" onclick="reclassDialog('${d.id}','${esc(curV.path).replace(/'/g, '&#39;')}')">⇄ Wrong type? Move to…</button>` : ''}
      ${curV && !curV.folder && can('manage_users') ? `<button class="btn dan" onclick="softDelete()">Soft-delete this version</button>` : ''}
    </div>${dvPanel(d, VW.t, curV)}</div></div></div>`;
  renderPreview(d, curV);
}
async function renderPreview(d, v) {
  const box = $('#vprev'); if (VW.url) { URL.revokeObjectURL(VW.url); VW.url = null; }
  if (!v) { box.innerHTML = `<div class="empty"><div style="font-size:40px">🗎</div><b>${esc(VW.t)} — not available</b>${canUploadType(VW.t) ? `<p><button class="btn pri" onclick="uploadDialog('${d.id}',${DOC_TYPES.indexOf(VW.t)})">⇪ Upload now</button></p>` : '<p>Ask the owner to upload it.</p>'}</div>`; return; }
  if (v.sample) { box.innerHTML = sampleDoc(d, VW.t, v); return; }
  if (v.path) {
    const url = fileUrl(v.path), ext = (v.name.split('.').pop() || '').toLowerCase();
    if (v.mime.startsWith('image/')) box.innerHTML = `<img src="${url}" alt="${esc(v.name)}">`;
    else if (v.mime === 'application/pdf' || /^(txt|csv|htm|html)$/.test(ext)) box.innerHTML = `<iframe src="${url}" title="${esc(v.name)}"${/^htm/.test(ext) ? ' sandbox' : ''}></iframe>`;
    else box.innerHTML = `<div class="empty"><div style="font-size:40px">🗎</div><b>No preview for .${esc(ext)} files</b><p>Open it in Word / Excel.</p><a class="btn pri" href="${url}" download="${esc(v.name)}">⭳ Download</a></div>`;
    return;
  }
  const blob = await idb.get(v.key).catch(() => null);
  if (!blob) { box.innerHTML = emptyState('File not found in this browser', 'It may have been uploaded on another computer.'); return; }
  const url = VW.url = URL.createObjectURL(blob);
  if (v.mime.startsWith('image/')) box.innerHTML = `<img src="${url}" alt="${esc(v.name)}">`;
  else if (v.mime === 'application/pdf') box.innerHTML = `<iframe src="${url}" title="${esc(v.name)}"></iframe>`;
  else if (/^text\//.test(v.mime) || /\.(csv|txt)$/i.test(v.name)) box.innerHTML = `<pre>${esc((await blob.text()).slice(0, 30000))}</pre>`;
  else box.innerHTML = `<div class="empty"><div style="font-size:40px">🗎</div><b>No preview for .${esc(v.name.split('.').pop())} files</b><p>Download to open it in Word / Excel.</p><button class="btn pri" onclick="downloadVersion()">⭳ Download</button></div>`;
}
function sampleDoc(d, t, v) {
  return `<div style="width:min(440px,80%);aspect-ratio:1/1.414;background:#fff;box-shadow:0 4px 20px rgba(0,0,0,.18);padding:34px 30px;display:flex;flex-direction:column;gap:12px;font-size:13px;color:#334155">
    <div style="display:flex;justify-content:space-between"><b style="color:var(--teal)">CDKD · Doctor file</b><span class="badge b-warn">SAMPLE PLACEHOLDER</span></div>
    <div style="font-size:22px;font-weight:700;color:#0f2a44;margin-top:20px">${esc(t)}</div>
    <div>${esc(d.name)}<br><span class="mono">${esc(d.drCode)}</span> · ${esc(d.spec || '')}</div>
    <div style="height:1px;background:#e2e8f0"></div>
    ${[90, 75, 85, 60, 80, 70].map(w => `<div style="height:9px;background:#eef2f6;border-radius:4px;width:${w}%"></div>`).join('')}
    <div style="margin-top:auto" class="hint">Version v${v.v} · ${esc(v.name)}<br>The real scanned file appears here after the shared-folder import, or when someone uploads it.</div></div>`;
}
async function downloadVersion() {
  const d = docById(VW.id), vs = vers(d, VW.t), v = VW.v != null ? vs.find(x => x.v === VW.v) : vs[vs.length - 1];
  if (v && v.path) { const a = document.createElement('a'); a.href = fileUrl(v.path); a.download = v.name; a.click(); log('DOWNLOAD', d.drCode || d.id, VW.t, '', v.name, ''); save(); return; }
  const blob = v && !v.sample && await idb.get(v.key); if (!blob) return toast('File not available in this browser');
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = v.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  log('DOWNLOAD', d.drCode || d.id, VW.t, '', 'v' + v.v, ''); save();
}
function softDelete() {
  const d = docById(VW.id), vs = vers(d, VW.t), v = VW.v != null ? vs.find(x => x.v === VW.v) : vs[vs.length - 1];
  modal('Soft-delete ' + VW.t + ' v' + v.v, `<div class="note warn mb">The file is not erased. It is hidden from users and kept for audit, with your reason.</div><div class="field"><label>Reason *</label><textarea name="r" rows="2"></textarea></div>`, [{ t: 'Cancel' }, { t: 'Soft-delete', dan: 1, fn: box => {
    const r = box.querySelector('[name=r]').value.trim(); if (!r) { fieldErr(box, 'r', 'Reason is required'); return false; }
    v.deleted = { by: me().username, at: stamp(), reason: r }; VW.v = null;
    if (!hasFile(d, VW.t)) d.docs[VW.t] = false;
    log('SOFT-DELETE', d.drCode, VW.t + ' v' + v.v, 'active', 'deleted', r); save(); rerender(); toast('Soft-deleted — kept for audit');
  } }]);
}

/* ---------- Templates & bulk upload ---------- */
let IMP = null, impMode = 'new';
VIEWS.bulk = () => {
  $('#view').innerHTML = `<div class="grid g3 mb">
    <div class="card tile"><div class="ic">⇩</div><div><h4>New joining template</h4><div class="hint mb">Blank sheet with the ${COLS.length} MASTER columns, headers exactly as in the hospital workbook. One row per new doctor.</div><div class="row"><button class="btn pri sm" onclick="dlTemplate('new')">⭳ Excel template</button><button class="btn sm ghost" onclick="dlTemplate('new','csv')">CSV</button></div></div></div>
    <div class="card tile"><div class="ic">✎</div><div><h4>Update existing doctors</h4><div class="hint mb">Current master as a sheet. Correct cells and upload. Blank cell = no change. PAN and account columns are left blank for security.</div><div class="row"><button class="btn sm" onclick="dlTemplate('update')">⭳ Excel</button><button class="btn sm ghost" onclick="dlTemplate('update','csv')">CSV</button></div></div></div>
    <div class="card tile"><div class="ic">?</div><div><h4>Field guide</h4><div class="hint mb">For every column: required or not, format, allowed values, example and who maintains it.</div><div class="row"><button class="btn sm" onclick="dlTemplate('guide')">⭳ Excel</button><button class="btn sm ghost" onclick="dlTemplate('guide','csv')">CSV</button></div></div></div></div>
  <div class="card"><div class="hd"><h3>Upload a filled sheet</h3><span class="sp"></span><span class="hint">Nothing is written until the Finance Controller approves</span></div><div class="bd">
    <div class="steps"><div class="step ${IMP ? 'done' : 'cur'}"><b>1 · Choose & upload</b>.xlsx or CSV</div><div class="step ${IMP && !IMP.fatal ? (IMP.sent ? 'done' : 'cur') : ''}"><b>2 · Check (dry run)</b>row-level report</div><div class="step ${IMP && IMP.sent ? 'cur' : ''}"><b>3 · Approval</b>Finance Controller</div><div class="step"><b>4 · Applied</b>with change log</div></div>
    <div class="row mb"><b>What does the file contain?</b><div class="chips"><span class="chip ${impMode === 'new' ? 'on' : ''}" onclick="impMode='new';IMP=null;VIEWS.bulk()">New joinings</span><span class="chip ${impMode === 'update' ? 'on' : ''}" onclick="impMode='update';IMP=null;VIEWS.bulk()">Corrections to existing doctors</span></div></div>
    ${IMP ? importReport() : `<div class="drop" id="impDrop"><div class="big">⇪</div><b>Drop the filled Excel (.xlsx) or CSV file here</b> or click to choose<br><span class="small">Excel workbook (.xlsx) — the sheet named <b>MASTER</b> or the first sheet is read · or CSV UTF-8 · old .xls: re-save as .xlsx</span><input type="file" id="impFile" hidden accept=".csv,.xlsx,.xls"></div>`}
  </div></div>
  <div class="card mt"><div class="hd"><h3>Import log</h3></div>${S.imports.length ? `<table><thead><tr><th>Ref</th><th>File</th><th>Type</th><th>By</th><th>When</th><th class="num">Rows</th><th class="num">Valid</th><th class="num">Errors</th><th>Status</th></tr></thead><tbody>${S.imports.map(i => `<tr><td class="mono">${i.id}</td><td>${esc(i.file)}</td><td>${i.mode === 'new' ? 'New joinings' : 'Corrections'}</td><td>${esc(i.by)}</td><td class="mono">${i.at}</td><td class="num">${i.total}</td><td class="num">${i.valid}</td><td class="num">${i.errors}</td><td><span class="badge ${i.status === 'Applied' ? 'b-ok' : i.status === 'Rejected' ? 'b-bad' : 'b-warn'}">${i.status}</span></td></tr>`).join('')}</tbody></table>` : emptyState('No imports yet')}</div>`;
  if (!IMP) { const z = $('#impDrop'), f = $('#impFile'); z.onclick = () => f.click(); f.onchange = () => f.files[0] && readImport(f.files[0]);
    ['dragenter', 'dragover'].forEach(e => z.addEventListener(e, ev => { ev.preventDefault(); z.classList.add('hover'); }));
    ['dragleave', 'drop'].forEach(e => z.addEventListener(e, ev => { ev.preventDefault(); z.classList.remove('hover'); if (e === 'drop' && ev.dataTransfer.files[0]) readImport(ev.dataTransfer.files[0]); })); }
};
function fmtGuide(c) {
  const t = c.type;
  if (t === 'yn') return 'Yes / No';
  if (t === 'date') return 'Date DD-MM-YYYY';
  if (t === 'gl') return '11 digits';
  if (t === 'pan') return '10 characters ABCDE1234F';
  if (t === 'masked') return 'Account number, 9–18 digits';
  if (t === 'loa') return 'One of: ' + LOA_LIST.join(' / ');
  if (t === 'pay') return 'One of: ' + MONTHLY_ST.join(' / ');
  if (t === 'emp') return 'One of: ' + EMP_TYPES.join(' / ');
  if (t === 'indem') return 'One of: ' + INDEM.join(' / ');
  if (t === 'num') return 'Number (years)';
  return { ifsc: '11 characters: 4 letters, 0, 6 letters/digits', mobile: '10 digits (+91 is removed)', whatsapp: '10 digits, or +country code and number', email: 'Email address', spec: 'One of: ' + SPEC.join(' / '), tl: 'Team leader / team name' }[c.key] || 'Text';
}
function guideRows() {
  const ex = { drCode: 'DR4500', gl: '34058405770', name: 'Dr. Sample Name', pan: 'ABCDE1234F', ifsc: 'HDFC0001234', bank: '50100123456789', mobile: '9876543210', whatsapp: '9876543210', email: 'doctor@example.com', start: '01-04-2026', end: '31-03-2029', exp: '12', mmcNo: 'MMC-2015/12345' };
  return [['Column header (exact)', 'Required for new joining', 'Format / allowed values', 'Example', 'Maintained by', 'Change control'],
    ...COLS.map(c => [c.src.trim(), REQUIRED_NEW.includes(c.key) ? 'Yes' : 'No', fmtGuide(c), ex[c.key] || (c.type === 'yn' ? 'Yes' : ''), c.key.startsWith('doc:') ? OWNERS[DOC_OWNER[c.key.slice(4)]] : OWNERS[FIELD_OWNER[c.key] || 'fin'], SENSITIVE.includes(c.key) ? 'Finance Controller approval' : c.key === 'pay' ? 'Monthly status page' : c.key in VCH ? 'Logged; doctor must confirm (Contact Verification)' : 'Logged, applied on save'])];
}
function dlTemplate(kind, fmtx) {
  const hdr = COLS.map(c => c.src.trim()), csv = fmtx === 'csv';
  const widths = COLS.map(c => c.key === 'name' || c.key === 'address' || c.key === 'tl' ? 30 : c.key === 'email' ? 28 : c.type === 'yn' ? 14 : 18);
  const how = [['How to use this template'], [''], ['1. Fill one row per doctor on the MASTER sheet. Keep the header row exactly as it is.'], ['2. Dates: DD-MM-YYYY (e.g. 31-03-2027). Yes/No columns and list columns have drop-downs.'], ['3. Sun Code is 11 digits. All cells are formatted as text so leading zeros and long account numbers are kept.'], ['4. Email, mobile and WhatsApp numbers are confirmed with the doctor after upload (Contact Verification).'], ['5. Upload the saved .xlsx in Templates & Upload. Nothing is written until the Finance Controller approves.']];
  if (kind === 'new') {
    if (csv) downloadCsv('doctor_master_NEW_JOINING_template.csv', [hdr]);
    else downloadBlob('doctor_master_NEW_JOINING_template.xlsx', writeXlsx([{ name: 'MASTER', rows: [hdr], opts: { header: 1, widths, lists: masterLists() } }, { name: 'How to fill', rows: how, opts: { widths: [110] } }, { name: 'Field guide', rows: guideRows(), opts: { header: 1, widths: [40, 14, 50, 22, 18, 40] } }]));
    toast('Template downloaded — fill one row per doctor and upload it here');
  }
  if (kind === 'update') {
    const rows = [hdr, ...L().filter(d => d.rec === 'Active').map(d => COLS.map(c => rawVal(d, c, true)))];
    if (csv) downloadCsv(`doctor_master_UPDATE_${TODAY}.csv`, rows);
    else downloadBlob(`doctor_master_UPDATE_${TODAY}.xlsx`, writeXlsx([{ name: 'MASTER', rows, opts: { header: 1, widths, lists: masterLists() } }, { name: 'How to fill', rows: [['Correct cells and upload. Keep Dr. Code. A blank cell means no change. PAN and account numbers are left blank for security.']], opts: { widths: [110] } }]));
    toast('Current master downloaded — edit cells, keep Dr. Code, upload');
  }
  if (kind === 'guide') {
    if (csv) downloadCsv('doctor_master_FIELD_GUIDE.csv', guideRows());
    else downloadBlob('doctor_master_FIELD_GUIDE.xlsx', writeXlsx([{ name: 'Field guide', rows: guideRows(), opts: { header: 1, widths: [40, 14, 50, 22, 18, 40] } }]));
    toast('Field guide downloaded');
  }
  log('TEMPLATE-DOWNLOAD', '', kind === 'new' ? 'New joining template' : kind === 'update' ? 'Current master' : 'Field guide', '', csv ? 'CSV' : 'Excel .xlsx', ''); save();
}
function parseCSV(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; } else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; } else if (c !== '\r') f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim() !== ''));
}
function parseDateIn(s) {
  s = s.trim(); let y, m, d, mm;
  if ((mm = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) [, y, m, d] = mm;
  else if ((mm = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/))) [, d, m, y] = mm;
  else if ((mm = s.match(/^(\d{1,2})[-\s]([A-Za-z]{3})[A-Za-z]*[-\s,]+(\d{4})$/))) { [, d, , y] = mm; m = MON.findIndex(x => x.toLowerCase() === mm[2].toLowerCase()) + 1; if (!m) return null; }
  else if (/^\d{5}(\.\d+)?$/.test(s)) { const dt = new Date(Date.UTC(1899, 11, 30) + Math.floor(+s) * 864e5); return dt.toISOString().slice(0, 10); }
  else return null;
  const dt = new Date(+y, +m - 1, +d);
  if (dt.getFullYear() !== +y || dt.getMonth() !== +m - 1 || dt.getDate() !== +d) return null;
  return isoLocal(dt);
}
function convertCell(c, raw) {
  if (raw === '') return { v: undefined };
  const pickFrom = (list, what) => { const x = list.find(o => o.toLowerCase() === raw.toLowerCase()); return x ? { v: x } : { err: `${what} must be one of: ${list.join(', ')}` }; };
  switch (c.type) {
    case 'yn': { const l = raw.toLowerCase(); if (['yes', 'y', 'true', '1', 'attached'].includes(l)) return { v: true }; if (['no', 'n', 'false', '0', 'not attached', 'na', 'n/a'].includes(l)) return { v: false }; return { err: 'Use Yes or No' }; }
    case 'date': { const v = parseDateIn(raw); return v ? { v } : { err: 'Not a real date — use DD-MM-YYYY, e.g. 31-03-2027' }; }
    case 'num': return isNaN(+raw) ? { err: 'Must be a number' } : { v: +raw };
    case 'loa': return pickFrom(LOA_LIST, 'LOA Status');
    case 'pay': return pickFrom(MONTHLY_ST, 'Status Of Payout');
    case 'emp': return pickFrom(EMP_TYPES, 'Employment type');
    case 'indem': return pickFrom(INDEM, 'Indemnity');
    case 'pan': return { v: raw.toUpperCase(), raw: raw.toUpperCase() };
    case 'aadhaar': { const dg = raw.replace(/[\s-]/g, ''); return RE.aadhaar.test(dg) && aadhaarOk(dg) ? { v: dg } : { err: 'Aadhaar must be 12 valid digits' }; }
    case 'masked': { const dg = raw.replace(/[\s-]/g, ''); return RE.bank.test(dg) ? { v: dg } : { err: 'Account number must be 9–18 digits' }; }
  }
  if (c.key === 'ifsc') return { v: raw.toUpperCase() };
  if (c.key === 'email') return { v: raw.toLowerCase() };
  if (c.key === 'mobile' || c.key === 'whatsapp') return { v: normPhone(raw) };
  if (c.key === 'gl') return { v: raw.replace(/\.0+$/, '') };
  return { v: raw };
}
async function readImport(file) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (file.size > MAX_MB * 1048576) { IMP = { file: file.name, fatal: `The file is larger than ${MAX_MB} MB.` }; return VIEWS.bulk(); }
  let rowsL, sheet = '';
  try {
    if (ext === 'xlsx' || ext === 'xlsm') { const r = await readXlsx(file); rowsL = r.rows; sheet = r.sheet; }
    else if (ext === 'csv' || ext === 'txt') rowsL = parseCSV((await file.text()).replace(/^\uFEFF/, '')).map((cells, i) => ({ line: i + 1, cells }));
    else { IMP = { file: file.name, fatal: ext === 'xls' ? 'Old Excel 97-2003 (.xls) files cannot be read. Open it in Excel and choose File → Save As → Excel Workbook (.xlsx).' : 'Upload an Excel workbook (.xlsx) or a CSV file.' }; return VIEWS.bulk(); }
  } catch (e) { IMP = { file: file.name, fatal: 'The file could not be opened — ' + e.message + '. If it is password-protected, remove the password and save again.' }; return VIEWS.bulk(); }
  // find the header row (first row that has a Dr. Code / Doctor Name header) — allows title rows above it
  const normH = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  const hi = rowsL.findIndex(r => r.cells.some(h => ['drcode', normH(COL.name.src)].includes(normH(h))));
  if (hi > 0) rowsL = rowsL.slice(hi);
  const lines = rowsL.map(r => r.line), rows = rowsL.map(r => r.cells);
  if (rows.length < 2) { IMP = { file: file.name, fatal: 'The file has no data rows under the header row.' }; return VIEWS.bulk(); }
  const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  const hdr = rows[0], map = hdr.map(h => COLS.find(c => norm(c.src) === norm(h) || norm(c.label) === norm(h)) || null);
  const unknown = hdr.filter((h, i) => !map[i] && h.trim());
  const present = new Set(map.filter(Boolean).map(c => c.key));
  const needCols = impMode === 'new' ? REQUIRED_NEW : ['drCode'];
  const missingCols = needCols.filter(k => !present.has(k));
  if (missingCols.length) { IMP = { file: file.name, fatal: `Required column${missingCols.length > 1 ? 's' : ''} missing from the header row: ${missingCols.map(k => '"' + COL[k].src.trim() + '"').join(', ')}. Download the template to get the exact headers.` }; return VIEWS.bulk(); }
  const out = [], errors = [], seenCode = new Map(), seenGl = new Map();
  rows.slice(1).forEach((r, ri) => {
    const line = lines[ri + 1], data = {}, raws = {}, rowErr = [];
    map.forEach((c, ci) => { if (!c) return; const raw = String(r[ci] ?? '').trim(); const res = convertCell(c, raw); if (res.err) rowErr.push({ line, col: c.src.trim(), val: raw, msg: res.err }); else if (res.v !== undefined) { data[c.key] = res.v; raws[c.key] = res.raw ?? res.v; } });
    const code = data.drCode, ex = code ? S.doctors.find(x => x.drCode === code) : null;
    if (!code) rowErr.push({ line, col: 'Dr. Code', val: '', msg: 'Dr. Code is required on every row' });
    else if (seenCode.has(code)) rowErr.push({ line, col: 'Dr. Code', val: code, msg: `Same Dr. Code is also on row ${seenCode.get(code)}` });
    else seenCode.set(code, line);
    if (data.gl) { if (seenGl.has(data.gl)) rowErr.push({ line, col: 'Sun Code', val: data.gl, msg: `Same Sun Code is also on row ${seenGl.get(data.gl)}` }); else seenGl.set(data.gl, line); }
    if (impMode === 'new') {
      if (ex) rowErr.push({ line, col: 'Dr. Code', val: code, msg: `Already in master (${ex.name}) — upload it as a correction instead` });
      REQUIRED_NEW.filter(k => k !== 'drCode' && (data[k] == null || data[k] === '') && !rowErr.some(e => e.col === COL[k].src.trim())).forEach(k => rowErr.push({ line, col: COL[k].src.trim(), val: '', msg: 'Required for a new joining' }));
    } else if (code && !ex) rowErr.push({ line, col: 'Dr. Code', val: code, msg: 'Not found in master — upload it as a new joining instead' });
    const ctx = { ...(ex || {}), ...data };
    Object.keys(data).forEach(k => { if (['drCode', 'pay', 'bank'].includes(k) || k.startsWith('doc:')) return; const m = validate(k, raws[k], ex, ctx, impMode === 'new'); if (m) rowErr.push({ line, col: COL[k].src.trim(), val: String(raws[k]), msg: m }); });
    const changes = [];
    if (impMode === 'update' && ex) Object.entries(data).forEach(([k, v]) => { if (k === 'drCode') return; const old = colVal(ex, COL[k]); if (String(old ?? '') !== String(v ?? '')) changes.push({ key: k, old: k.startsWith('doc:') ? !!old : old, neu: v }); });
    out.push({ line, code, name: data.name || (ex && ex.name) || '', data, changes, ok: !rowErr.length });
    errors.push(...rowErr);
  });
  IMP = { file: file.name, sheet, mode: impMode, rows: out, errors, unknown };
  log('IMPORT-CHECK', '', file.name + (sheet ? ' [sheet ' + sheet + ']' : ''), '', `${out.length} rows · ${out.filter(r => r.ok).length} valid · ${errors.length} errors`, impMode === 'new' ? 'New joinings' : 'Corrections'); save();
  VIEWS.bulk();
}
function importReport() {
  if (IMP.fatal) return `<div class="note warn mb"><b>${esc(IMP.file)}</b> could not be read: ${esc(IMP.fatal)}</div><button class="btn" onclick="IMP=null;VIEWS.bulk()">Choose another file</button>`;
  const ok = IMP.rows.filter(r => r.ok), bad = IMP.rows.length - ok.length, nCh = ok.reduce((s, r) => s + r.changes.length, 0), nSens = ok.reduce((s, r) => s + r.changes.filter(c => SENSITIVE.includes(c.key)).length, 0);
  return `<div class="row mb"><b>${esc(IMP.file)}</b>${IMP.sheet ? `<span class="badge b-info" title="Worksheet read">sheet: ${esc(IMP.sheet)}</span>` : ''}<span class="badge b-grey">${IMP.mode === 'new' ? 'New joinings' : 'Corrections'}</span>${IMP.sent ? `<span class="badge b-warn">sent for approval as ${IMP.sent}</span>` : '<span class="hint">dry run — nothing written yet</span>'}<span class="sp"></span><button class="btn" onclick="IMP=null;VIEWS.bulk()">Upload another file</button></div>
  <div class="grid g4 mb">${kpi('Rows read', IMP.rows.length, '')}${kpi('Ready', ok.length, IMP.mode === 'new' ? 'new doctors' : nCh + ' field changes', 'ok')}${kpi('Rows with errors', bad, 'fix in the file and re-upload', bad ? 'bad' : '')}${kpi(IMP.mode === 'new' ? 'Unknown columns' : 'Controlled changes', IMP.mode === 'new' ? IMP.unknown.length : nSens, IMP.mode === 'new' ? (IMP.unknown.slice(0, 3).join(', ') || 'none') : 'bank / PAN / Sun Code / LOA', 'warn')}</div>
  ${IMP.errors.length ? `<div class="sec">What to fix (${IMP.errors.length})</div><div class="tbl-wrap" style="max-height:300px"><table><thead><tr><th>Row</th><th>Column</th><th>Value in file</th><th>What to fix</th></tr></thead><tbody>${IMP.errors.slice(0, 300).map(e => `<tr><td><b>Row ${e.line}</b></td><td>${esc(e.col)}</td><td class="mono">${esc(e.val) || '<span class="mute">(blank)</span>'}</td><td class="wrap"><span class="badge b-bad">error</span> ${esc(e.msg)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="note mb">✓ No errors found.</div>'}
  ${IMP.mode === 'update' && nCh ? `<div class="sec">Changes that will be applied (${nCh})</div><div class="tbl-wrap" style="max-height:300px"><table><thead><tr><th>Row</th><th>Doctor</th><th>Field</th><th>Now</th><th>New</th><th></th></tr></thead><tbody>${ok.flatMap(r => r.changes.map(c => `<tr><td>Row ${r.line}</td><td>${esc(r.name)} <span class="mono mute">${esc(r.code)}</span></td><td>${COL[c.key].label}</td><td class="mute">${esc(showVal(c.key, c.old))}</td><td><b>${esc(showVal(c.key, c.neu))}</b></td><td>${SENSITIVE.includes(c.key) ? '<span class="tag sens">controlled</span>' : ''}</td></tr>`)).slice(0, 400).join('')}</tbody></table></div>` : ''}
  ${IMP.mode === 'new' && ok.length ? `<div class="sec">New doctors (${ok.length})</div><table><tbody>${ok.slice(0, 50).map(r => `<tr><td>Row ${r.line}</td><td class="mono">${esc(r.code)}</td><td><b>${esc(r.name)}</b></td><td>${esc(r.data.spec || '')}</td><td>${esc(r.data.tl || '')}</td></tr>`).join('')}</tbody></table>` : ''}
  <div class="row mt">${IMP.errors.length ? `<button class="btn" onclick="downloadCsv('import_errors.csv',[['Row','Column','Value','What to fix'],...IMP.errors.map(e=>[e.line,e.col,e.val,e.msg])])">⭳ Error report</button>` : ''}<span class="sp"></span>
    ${IMP.sent ? '' : `<button class="btn pri" ${ok.length && can('edit_master') && (IMP.mode === 'new' ? ok.length : nCh) ? 'onclick="submitImport()"' : 'disabled'}>Send ${ok.length} valid row${ok.length === 1 ? '' : 's'} for approval</button>`}</div>`;
}
function submitImport() {
  const ok = IMP.rows.filter(r => r.ok && (IMP.mode === 'new' || r.changes.length));
  const id = nextImp();
  S.approvals.unshift({ id, kind: 'import', title: IMP.mode === 'new' ? 'New joinings import' : 'Master corrections import', mode: IMP.mode, file: IMP.file, rows: ok, by: me().username, at: stamp(), reason: `${ok.length} rows from ${IMP.file}`, status: 'Pending' });
  S.imports.unshift({ id, file: IMP.file, mode: IMP.mode, by: me().username, at: stamp(), total: IMP.rows.length, valid: ok.length, errors: IMP.errors.length, status: 'Awaiting approval' });
  log('REQUEST', '', IMP.file, '', id + ' — ' + ok.length + ' rows sent for approval', ''); IMP.sent = id; save(); rerender(); toast(id + ' sent to Finance Controller for approval');
}
function applyImport(a) {
  a.rows.forEach(r => {
    if (a.mode === 'new') {
      if (S.doctors.some(x => x.drCode === r.code)) return;
      const d = blankDoctor(); Object.entries(r.data).forEach(([k, v]) => { if (k.startsWith('doc:')) d.docs[k.slice(4)] = v; else if (k !== 'pay') d[k] = v; });
      d.pay = r.data.pay || 'LOA PENDING'; d.type = d.empType === 'Permanent' ? 'Fixed' : 'Visiting';
      S.monthly[d.id] = { [CUR_YM]: { s: d.pay, r: 'New joining import ' + a.id, by: a.by, at: stamp() } };
      S.doctors.push(d); log('CREATE', d.drCode, 'New joining (import)', '', d.name, 'Approved ' + a.id);
    } else {
      const d = S.doctors.find(x => x.drCode === r.code); if (!d) return;
      r.changes.forEach(c => { setVal(d, c.key, c.neu); log('UPDATE', d.drCode, COL[c.key].label, showVal(c.key, c.old), showVal(c.key, c.neu), 'Import ' + a.id + ' (approved)'); });
    }
  });
  const im = S.imports.find(x => x.id === a.id); if (im) im.status = 'Applied';
}

/* ---------- Change log ---------- */
let au = { q: '', act: '', user: '', from: '', to: '' };
VIEWS.audit = () => {
  const acts = [...new Set(S.audit.map(a => a.act))].sort(), users = [...new Set(S.audit.map(a => a.user))].sort();
  $('#view').innerHTML = `<div class="card"><div class="filters">
    <input id="aq" placeholder="Search doctor, field, value, reason…" value="${esc(au.q)}" style="width:250px">
    <select id="aact"><option value="">All actions</option>${acts.map(a => `<option ${au.act === a ? 'selected' : ''}>${a}</option>`).join('')}</select>
    <select id="auser"><option value="">All users</option>${users.map(a => `<option ${au.user === a ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select>
    <label class="hint">From <input type="date" id="afrom" value="${au.from}"></label><label class="hint">To <input type="date" id="ato" value="${au.to}"></label>
    <span class="sp"></span><span class="badge b-grey" title="Nobody can edit or delete log entries">🔒 read-only for everyone</span><button class="btn" onclick="exportAudit()">⭳ Export CSV</button></div>
  <div class="tbl-wrap tall"><table><thead><tr><th>When</th><th>User</th><th>Role</th><th>Action</th><th>Dr Code</th><th>Field / object</th><th>Old value</th><th>New value</th><th>Reason / ref</th></tr></thead><tbody id="atb"></tbody></table></div><div class="filters" style="border-top:1px solid var(--line);border-bottom:0" id="afoot"></div></div>`;
  const draw = () => {
    const q = au.q.toLowerCase();
    const l = S.audit.filter(a => (!q || Object.values(a).join(' ').toLowerCase().includes(q)) && (!au.act || a.act === au.act) && (!au.user || a.user === au.user) && (!au.from || a.at.slice(0, 10) >= au.from) && (!au.to || a.at.slice(0, 10) <= au.to));
    $('#atb').innerHTML = l.slice(0, 500).map(a => { const d = a.doc && S.doctors.find(x => x.drCode === a.doc); return `<tr><td class="mono">${a.at}</td><td>${esc(a.user)}</td><td class="hint">${esc(a.role || '')}</td><td><span class="badge ${/APPROV|CREATE$/.test(a.act) ? 'b-ok' : /REJECT|DELETE/.test(a.act) ? 'b-bad' : /REQUEST/.test(a.act) ? 'b-warn' : 'b-grey'}">${a.act}</span></td><td class="mono">${d ? `<a href="#" onclick="openDoc('${d.id}','Log');return false">${esc(a.doc)}</a>` : esc(a.doc)}</td><td>${esc(a.field)}</td><td class="mute" style="max-width:200px;overflow:hidden;text-overflow:ellipsis">${esc(a.o)}</td><td style="max-width:220px;overflow:hidden;text-overflow:ellipsis">${esc(a.n)}</td><td class="wrap small">${esc(a.reason)}</td></tr>`; }).join('') || `<tr><td colspan="9">${emptyState('No log entries match')}</td></tr>`;
    $('#afoot').innerHTML = `<span class="hint">${l.length} entries${l.length > 500 ? ' (latest 500 shown)' : ''} · every edit, upload, status change, approval, import and user change is recorded with old and new value</span>`;
  };
  $('#aq').oninput = e => { au.q = e.target.value; draw(); };
  $('#aact').onchange = e => { au.act = e.target.value; draw(); }; $('#auser').onchange = e => { au.user = e.target.value; draw(); };
  $('#afrom').onchange = e => { au.from = e.target.value; draw(); }; $('#ato').onchange = e => { au.to = e.target.value; draw(); };
  draw();
};
function exportAudit() { downloadCsv(`change_log_${TODAY}.csv`, [['When', 'User', 'Role', 'Action', 'Dr Code', 'Field / object', 'Old value', 'New value', 'Reason / ref'], ...S.audit.map(a => [a.at, a.user, a.role, a.act, a.doc, a.field, a.o, a.n, a.reason])]); toast('Change log exported'); }

/* ---------- Users & roles ---------- */
VIEWS.users = () => {
  const admin = can('manage_users');
  $('#view').innerHTML = `${admin ? '' : '<div class="note warn mb">Only an Admin can add or change users. You are viewing read-only.</div>'}
  <div class="card mb"><div class="hd"><h3>Users</h3><span class="badge b-grey">${S.users.filter(u => u.active).length} active</span><span class="sp"></span><button class="btn pri" ${admin ? 'onclick="userDialog()"' : 'disabled'}>＋ Add user</button></div>
  <table><thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Can do</th><th>Area</th><th>Login</th><th>Status</th><th></th></tr></thead><tbody>
  ${S.users.map(u => `<tr style="${u.active ? '' : 'opacity:.55'}"><td><b>${esc(u.name)}</b>${u.id === S.session ? ' <span class="badge b-info">you</span>' : ''}</td><td class="mono">${esc(u.username)}</td><td><span class="badge ${{ 'Admin': 'b-pur', 'Finance Controller': 'b-info', 'Medical Head': 'b-pur', 'HR Head': 'b-warn', 'Viewer': 'b-grey' }[u.role] || 'b-ok'}">${u.role}</span></td>
    <td class="wrap small">${u.perms.filter(p => p !== 'view').map(p => PERMS[p]).join(' · ') || 'View only'}${u.docScope && u.docScope.length ? `<div class="hint">Documents: ${u.docScope.join(', ')}</div>` : ''}</td>
    <td>${u.scope === 'all' ? 'All fields' : OWNERS[u.scope] + ' fields'}</td><td>${u.login}</td><td>${u.active ? '<span class="badge b-ok">Active</span>' : '<span class="badge b-grey">Disabled</span>'}</td>
    <td>${admin ? `<button class="btn sm" onclick="userDialog('${u.id}')">Edit</button> <button class="btn sm ${u.active ? 'dan' : ''}" onclick="toggleUser('${u.id}')">${u.active ? 'Disable' : 'Enable'}</button>` : ''}</td></tr>`).join('')}</tbody></table></div>
  <div class="card"><div class="hd"><h3>Roles — what each can do</h3><span class="sub">defaults; an Admin can adjust per user</span></div><div class="tbl-wrap" style="max-height:none"><table><thead><tr><th>Role</th>${Object.values(PERMS).map(p => `<th style="white-space:normal;text-align:center;min-width:90px">${p}</th>`).join('')}<th>Work queue</th><th>Purpose</th></tr></thead><tbody>
  ${Object.entries(ROLES).map(([r, v]) => `<tr><td><b>${r}</b></td>${Object.keys(PERMS).map(p => `<td style="text-align:center">${v.perms.includes(p) ? '<span class="badge b-ok">✓</span>' : '<span class="mute">—</span>'}</td>`).join('')}<td>${v.queue === 'all' ? 'All' : v.queue === 'none' ? '—' : OWNERS[v.queue]}</td><td class="wrap small">${v.desc}</td></tr>`).join('')}</tbody></table></div></div>`;
};
function userDialog(id) {
  const u = id ? S.users.find(x => x.id === id) : null;
  const r0 = u ? u.role : 'Data Entry Operator', base = u || { name: '', username: '', role: r0, perms: [...ROLES[r0].perms], scope: ROLES[r0].scope, queue: ROLES[r0].queue, docScope: [], login: 'AD', active: true };
  modal(u ? 'Edit user — ' + esc(u.name) : 'Add user', `
    <div class="grid g2" style="gap:0 14px"><div class="field"><label>Full name *</label><input name="name" value="${esc(base.name)}"></div><div class="field"><label>Username *</label><input name="username" value="${esc(base.username)}" placeholder="e.g. priya.shah" ${u ? 'disabled' : ''}></div>
    <div class="field"><label>Role *</label><select name="role">${Object.keys(ROLES).map(r => `<option ${r === base.role ? 'selected' : ''}>${r}</option>`).join('')}</select><div class="hint" id="roleDesc">${ROLES[base.role].desc}</div></div>
    <div class="field"><label>Sign-in</label><select name="login"><option ${base.login === 'AD' ? 'selected' : ''}>AD</option><option ${base.login === 'Local' ? 'selected' : ''}>Local</option></select><div class="hint">AD = Windows login. Local = temporary password set on first sign-in.</div></div></div>
    <div class="sec">Permissions</div><div class="checks" id="permBox">${Object.entries(PERMS).map(([k, l]) => `<label><input type="checkbox" name="p_${k}" ${base.perms.includes(k) ? 'checked' : ''} ${k === 'view' ? 'disabled' : ''}> ${l}</label>`).join('')}</div>
    <div class="sec">Area</div><div class="grid g2" style="gap:0 14px"><div class="field"><label>May correct fields of</label><select name="scope">${[['all', 'All areas'], ['med', 'Medical Head area (MMC, qualification, indemnity)'], ['hr', 'HR area (contact, DOB, address, empanelment)']].map(([k, l]) => `<option value="${k}" ${base.scope === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="field"><label>Work queue (My Work)</label><select name="queue">${[['all', 'All owners'], ['fin', 'Finance'], ['med', 'Medical Head'], ['hr', 'HR Head'], ['none', 'None']].map(([k, l]) => `<option value="${k}" ${base.queue === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
    <div class="field"><label>Limit uploads to these documents (leave all unticked = every document in the area)</label><div class="checks">${DOC_TYPES.map((t, i) => `<label><input type="checkbox" name="d_${i}" ${base.docScope.includes(t) ? 'checked' : ''}> ${t}</label>`).join('')}</div></div>
    <div class="hint">Approving (checker) and managing users should stay with Finance Controller / Admin. Every change here is logged.</div>`,
    [{ t: 'Cancel' }, { t: u ? 'Save user' : 'Add user', pri: 1, fn: box => {
      const g = n => box.querySelector(`[name="${n}"]`);
      const name = g('name').value.trim(), username = (u ? u.username : g('username').value.trim().toLowerCase());
      let bad = false;
      if (name.length < 3) { fieldErr(box, 'name', 'Enter the full name'); bad = true; }
      if (!u) { if (!/^[a-z][a-z0-9._-]{2,30}$/.test(username)) { fieldErr(box, 'username', 'Use lowercase letters, digits, dot — e.g. priya.shah'); bad = true; } else if (S.users.some(x => x.username === username)) { fieldErr(box, 'username', 'This username already exists'); bad = true; } }
      if (bad) return false;
      const perms = Object.keys(PERMS).filter(k => k === 'view' || g('p_' + k).checked);
      const next = { name, username, role: g('role').value, perms, scope: g('scope').value, queue: g('queue').value, docScope: DOC_TYPES.filter((t, i) => g('d_' + i).checked), login: g('login').value };
      if (u && u.id === S.session && u.perms.includes('manage_users') && !perms.includes('manage_users')) { toast('You cannot remove your own user-management permission'); return false; }
      if (u) {
        const diff = Object.keys(next).filter(k => JSON.stringify(next[k]) !== JSON.stringify(u[k]));
        if (!diff.length) { toast('No changes'); return; }
        diff.forEach(k => log('USER-UPDATE', '', u.username + ' · ' + k, Array.isArray(u[k]) ? u[k].join(', ') : u[k], Array.isArray(next[k]) ? next[k].join(', ') : next[k], ''));
        Object.assign(u, next);
      } else {
        const nu = { id: 'u' + (Date.now() % 1e8), ...next, active: true, created: TODAY };
        S.users.push(nu); log('USER-CREATE', '', username, '', `${next.role} · ${perms.join(', ')}`, '');
      }
      save(); renderTop(); rerender(); toast(u ? 'User updated — logged' : `${name} added — logged`);
    } }], { wide: true });
  const roleSel = $('#mbox [name=role]');
  roleSel.onchange = () => { const r = ROLES[roleSel.value]; $('#roleDesc').textContent = r.desc; Object.keys(PERMS).forEach(k => { const cb = $(`#mbox [name="p_${k}"]`); cb.checked = r.perms.includes(k); }); $('#mbox [name=scope]').value = r.scope; $('#mbox [name=queue]').value = r.queue; };
}
function toggleUser(id) {
  const u = S.users.find(x => x.id === id);
  if (u.id === S.session) return toast('You cannot disable yourself');
  if (u.active && u.perms.includes('manage_users') && S.users.filter(x => x.active && x.perms.includes('manage_users')).length < 2) return toast('At least one active Admin is needed');
  u.active = !u.active; log('USER-' + (u.active ? 'ENABLE' : 'DISABLE'), '', u.username, u.active ? 'disabled' : 'active', u.active ? 'active' : 'disabled', ''); save(); renderTop(); rerender(); toast(u.username + (u.active ? ' enabled' : ' disabled'));
}

/* ---------- Debug agent ---------- */
VIEWS.agent = () => {
  const dupCode = L().filter(d => L().filter(x => x.drCode === d.drCode).length > 1);
  const dupGl = L().filter(d => d.gl && L().filter(x => x.gl === d.gl).length > 1);
  const glFmt = L().filter(d => d.gl && !RE.gl.test(d.gl));
  const flagNoFile = L().reduce((s, d) => s + DOC_TYPES.filter(t => d.docs[t] && !hasFile(d, t)).length, 0);
  const liveNoLoa = L().filter(d => { const r = rec(d, PERIOD); return r && r.s === 'LIVE' && !loaAsOf(d, PERIOD).ok; });
  const notRec = L().filter(d => d.rec === 'Active' && !rec(d, CUR_YM));
  const checks = [
    ['Duplicate Dr Code', dupCode.length ? 'bad' : 'ok', dupCode.length ? dupCode.map(d => d.drCode + ' · ' + d.name).join(', ') : 'none', dupCode.length ? 'Keep the older record; give the other a new code after checking HIS' : ''],
    ['Duplicate Sun Code', dupGl.length ? 'bad' : 'ok', dupGl.length ? dupGl.map(d => d.gl + ' · ' + d.name).join(', ') : 'none', dupGl.length ? 'Flag both for Finance to confirm the correct Sun Code' : ''],
    ['Sun Code format', glFmt.length ? 'bad' : 'ok', glFmt.length ? glFmt.map(d => d.drCode + ': "' + d.gl + '"').join(', ') : 'all 11 digits', glFmt.length ? 'Confirm against SUN chart of accounts' : ''],
    ['Master flag vs stored file', flagNoFile ? 'warn' : 'ok', flagNoFile + ' documents marked Yes but no file stored', flagNoFile ? 'Run the shared-folder scan, then upload what remains' : ''],
    [`LIVE without valid LOA (${ymLabel(PERIOD)})`, liveNoLoa.length ? 'bad' : 'ok', liveNoLoa.length + ' doctors', liveNoLoa.length ? 'Review on Monthly Status → Needs check' : ''],
    [`Status not recorded (${ymLabel(CUR_YM)})`, notRec.length ? 'warn' : 'ok', notRec.length + ' doctors', notRec.length ? 'Use "Fill missing" on Monthly Status' : ''],
    ['Change log integrity', 'ok', S.audit.length + ' entries, append-only', ''],
    ['Schema version', 'ok', 'Data model v2', '']
  ];
  $('#view').innerHTML = `<div class="row mb"><span class="hint">The agent only proposes. A person reviews and approves every fix, and its actions are logged.</span><span class="sp"></span><button class="btn pri" onclick="log('HEALTH-CHECK','','Debug agent','','run','');save();VIEWS.agent();toast('Health check complete')">▶ Run health check</button></div>
  <div class="card"><table><thead><tr><th>Check</th><th>Result</th><th>Finding</th><th>Proposed fix</th></tr></thead><tbody>
  ${checks.map(([c, s, f, fix]) => `<tr><td><b>${c}</b></td><td><span class="badge ${{ ok: 'b-ok', warn: 'b-warn', bad: 'b-bad' }[s]}">${{ ok: 'pass', warn: 'warning', bad: 'fail' }[s]}</span></td><td class="wrap small">${esc(f)}</td><td class="wrap small mute">${fix || '—'}</td></tr>`).join('')}</tbody></table></div>`;
};

/* ---------- AI assistant ---------- */
const chatLog = [{ a: 1, t: 'Hello. I can answer questions on the doctor master and month-wise status, summarise non-compliances and draft reminders.\nI cannot approve anything, change bank details or release payments.\nProvider: local model — no data leaves the hospital network.' }];
VIEWS.ai = () => {
  $('#view').innerHTML = `<div class="grid" style="grid-template-columns:1fr 290px"><div class="card chat"><div class="msgs" id="msgs"></div>
    <div class="compose"><input id="ask" placeholder="Ask about the data…"><button class="btn pri" id="send">Ask</button></div></div>
    <div class="card"><div class="hd"><h3>Try</h3></div><div class="bd" style="display:flex;flex-direction:column;gap:6px">
      ${[`Status summary for ${ymLabel(PERIOD)}`, 'Which LOAs expire in the next 30 days?', 'What is pending with the Medical Head?', 'What is pending with HR?', 'Approve CR-0142'].map(q => `<button class="btn" style="text-align:left;white-space:normal" onclick="ask(this.textContent)">${q}</button>`).join('')}
      <div class="note small mt">Guardrails: read-only access. Approvals, bank changes and payments are blocked.</div></div></div></div>`;
  drawChat(); $('#send').onclick = () => ask($('#ask').value); $('#ask').onkeydown = e => { if (e.key === 'Enter') ask($('#ask').value); };
};
function drawChat() { const m = $('#msgs'); if (!m) return; m.innerHTML = chatLog.map(x => `<div class="msg ${x.a ? 'a' : 'u'}">${esc(x.t)}</div>`).join(''); m.scrollTop = 1e6; }
function ask(q) {
  if (!q.trim()) return; chatLog.push({ t: q }); const l = q.toLowerCase(); let a;
  const pend = o => { const it = openIssues().filter(i => i.owner === o); const by = {}; it.forEach(i => by[i.text.replace(/ (not available|missing).*/, '')] = (by[i.text.replace(/ (not available|missing).*/, '')] || 0) + 1); return `${it.length} open items for ${OWNERS[o]}:\n` + Object.entries(by).sort((x, y) => y[1] - x[1]).slice(0, 8).map(([k, n]) => `• ${k}: ${n}`).join('\n'); };
  if (/approve|bank|pay out|release|transfer/.test(l)) a = 'I can\'t do that. Approvals and bank changes go through the maker-checker workflow by an authorised person. Open the Approvals page to review.';
  else if (/status|summary|live|hold/.test(l)) { const c = {}; L().forEach(d => { const r = rec(d, PERIOD); const s = r ? r.s : 'Not recorded'; c[s] = (c[s] || 0) + 1; }); a = `Month-wise status for ${ymLong(PERIOD)}:\n` + Object.entries(c).map(([k, n]) => `• ${k}: ${n}`).join('\n'); }
  else if (/30|expir/.test(l)) { const r = L().filter(d => loaFlag(d).k === 'd30'); a = `${r.length} LOAs end in the next 30 days (worked out from end dates):\n` + r.map(d => `• ${d.name} (${d.drCode}) — ${fmt(d.end)}`).join('\n'); }
  else if (/medical/.test(l)) a = pend('med');
  else if (/hr/.test(l)) a = pend('hr');
  else a = 'I could not answer that confidently. Try asking about month-wise status, LOA expiry, or what is pending with Medical Head / HR.';
  chatLog.push({ a: 1, t: a }); if ($('#ask')) $('#ask').value = ''; drawChat();
}

/* ---------- Settings ---------- */
VIEWS.settings = () => {
  const dis = can('manage_users') ? '' : 'disabled';
  $('#view').innerHTML = `<div class="grid g2"><div class="card"><div class="hd"><h3>Storage & server</h3>${dis ? '<span class="badge b-grey">Admin only</span>' : ''}</div><div class="bd">
    <div class="field"><label>Document root (shared folder)</label><input ${dis} value="\\\\cdkd-fs01\\DoctorDocs"></div>
    <div class="field"><label>Source folders to ingest (read-only)</label><textarea ${dis} rows="2">FIXED COSULTANTS CONTRACT\nVISITING CONSULTANTS</textarea></div>
    <div class="grid g2" style="gap:0 14px"><div class="field"><label>Port</label><input ${dis} value="8443"></div><div class="field"><label>Database</label><select ${dis}><option>SQLite (single office)</option><option>PostgreSQL</option></select></div></div>
    <div class="field"><label>Max upload size (MB)</label><input ${dis} value="${MAX_MB}"></div>
    <div class="field"><label>AI provider</label><select ${dis}><option>Local model (on-prem)</option><option>Microsoft Copilot (if IT approves)</option><option>Disabled</option></select></div></div></div>
    <div class="card"><div class="hd"><h3>Data in this browser (prototype)</h3></div><div class="bd">
      <div class="note mb">This prototype keeps its data in this browser only: ${S.doctors.length} doctors, ${S.audit.length} log entries, ${S.users.length} users. Uploaded files stay on this computer.</div>
      <div class="row"><button class="btn" onclick="downloadBackup()">⭳ Download backup (JSON)</button><button class="btn dan" ${dis} onclick="resetData()">Reset to sample data</button></div>
      <div class="sec">Integrations</div><div class="row"><span class="badge b-grey">One Fortis HIS — not connected</span><span class="badge b-grey">Oracle Fusion — not connected</span></div></div></div></div>
    <div class="card mt"><div class="hd"><h3>Messaging for contact verification</h3><span class="badge b-warn">Demo mode — nothing is sent</span></div><div class="bd">
      <div class="note warn mb">Live sending sends doctors' email addresses and phone numbers to outside providers. Switch it on only after hospital IT / DPO approval (DPDP Act 2023) and with the hospital's own accounts. OTPs are stored only as one-way hashes, and every send, reply and code attempt is written to the change log.</div>
      <div class="grid g3">
        <div><div class="sec" style="margin-top:0">Email — confirmation reply</div><div class="field"><label>Mail server</label><select ${dis}><option>Hospital Exchange / Microsoft 365 (SMTP relay)</option><option>Hospital SMTP server</option></select></div><div class="field"><label>From address</label><input ${dis} placeholder="finance.cdkd@hospital.in"></div><div class="field"><label>Reply mailbox read for YES / NO replies</label><input ${dis} placeholder="doctor-verify@hospital.in"></div><div class="hint">Link valid 72 hours.</div></div>
        <div><div class="sec" style="margin-top:0">Mobile — SMS auto-confirm</div><div class="field"><label>SMS gateway (DLT-registered)</label><select ${dis}><option>Not configured</option><option>Hospital's existing SMS provider</option></select></div><div class="field"><label>DLT sender ID / template ID</label><input ${dis} placeholder="CDKDFN / 1107…"></div><div class="hint">Doctor taps the link, which confirms the number automatically. The OTP in the same SMS is the fallback. Valid 30 minutes.</div></div>
        <div><div class="sec" style="margin-top:0">WhatsApp — OTP</div><div class="field"><label>WhatsApp Business API provider</label><select ${dis}><option>Not configured</option><option>Meta Cloud API (hospital account)</option><option>Hospital's BSP</option></select></div><div class="field"><label>Approved authentication template</label><input ${dis} placeholder="cdkd_verify_otp"></div><div class="hint">6-digit code, valid 10 minutes, 5 attempts, resend after 60 seconds.</div></div>
      </div>
      <div class="field mt"><label>Public confirmation link address (reachable from doctors' phones)</label><input ${dis} id="pubUrl" value="${esc(S.msg.publicUrl)}" placeholder="https://verify.hospital.in"></div>
      <div class="row"><span class="badge b-grey">Mode: Demo (Outbox only)</span><span class="hint">Live mode is available only in the full server application, after IT approval.</span><span class="sp"></span><button class="btn sm" ${dis} onclick="S.msg.publicUrl=$('#pubUrl').value.trim();save();toast('Saved')">Save</button></div></div></div>`;
};
function downloadBackup() { const b = new Blob([JSON.stringify(S, null, 1)], { type: 'application/json' }); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `dms_backup_${TODAY}.json`; a.click(); toast('Backup downloaded'); }
function resetData() {
  modal('Reset to sample data?', '<div class="note warn">This removes every change, upload, user and log entry made in this browser and reloads the sample data. It cannot be undone. Download a backup first if you need it.</div>', [{ t: 'Cancel' }, { t: 'Reset', dan: 1, fn: async () => { localStorage.removeItem(KEY); await idb.clear().catch(() => {}); location.reload(); } }]);
}

/* =====================================================================
   BOOT
   ===================================================================== */
function renderBanner() {
  const b = $('#banner');
  if (!REAL) { b.className = 'banner sample'; b.textContent = '⚠ SAMPLE DATA — generated test doctors only. Run tools\\build_database.py to load the Doctors Master folder.'; return; }
  const files = L().reduce((n, d) => n + Object.values(S.files[d.id] || {}).flat().filter(v => v.folder).length, 0);
  b.className = 'banner live';
  b.innerHTML = `<b>● Live data</b><span>from the <b>Doctors Master</b> folder</span><span class="pill">${L().length} doctors</span><span class="pill">${files.toLocaleString('en-IN')} attachments</span><span>built ${esc(fmt(MD.builtAt.slice(0, 10)))} ${esc(MD.builtAt.slice(11, 16))}</span><span class="sp"></span><span class="hint" style="color:inherit">Codes, PAN, LOA and bank from the MASTER sheet · grey tags show where each value came from.</span>`;
}
function boot() {
  renderTop(); renderBanner();
  $('#pm').onchange = () => setPeriod($('#py').value + '-' + $('#pm').value);
  $('#py').onchange = () => setPeriod($('#py').value + '-' + $('#pm').value);
  $('#pprev').onclick = () => setPeriod(shiftYm(PERIOD, -1));
  $('#pnext').onclick = () => setPeriod(shiftYm(PERIOD, 1));
  if ($('#user')) $('#user').onchange = e => { S.session = e.target.value; localStorage.setItem('dms-session', S.session); save(); renderTop(); closeDoc(); const u = me(); go(['Medical Head', 'HR Head', 'Data Entry Operator'].includes(u.role) ? 'work' : cur); toast(`Now signed in as ${u.name} (${u.role})`); };
  $('#scrim').onclick = () => { if (!DR.edit || confirmLeave()) closeDoc(); };
  $('#modal').onclick = e => { if (e.target.id === 'modal') closeModal(); };
  $('#gsearch').onkeydown = e => { if (e.key === 'Enter') go('master', { q: e.target.value }); };
  document.addEventListener('keydown', e => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    if (e.key === 'Escape') { if ($('#modal').classList.contains('open')) closeModal(); else if ($('#viewer').classList.contains('open')) closeViewer(); else if (DR.id && (!DR.edit || confirmLeave())) closeDoc(); }
    if ($('#viewer').classList.contains('open') && !$('#modal').classList.contains('open') && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      const t = vwTypes(docById(VW.id)), i = t.indexOf(VW.t); VW.t = t[(i + (e.key === 'ArrowDown' ? 1 : t.length - 1)) % t.length]; VW.v = null; renderViewer(); e.preventDefault();
    }
    if (e.key === '/' && !typing) { e.preventDefault(); $('#gsearch').focus(); }
  });
  go(['Medical Head', 'HR Head', 'Data Entry Operator'].includes(me().role) ? 'work' : 'home');
}
window.addEventListener('DOMContentLoaded', boot);   // after dups.js has loaded
