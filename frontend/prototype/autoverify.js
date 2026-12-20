/* ---------- Auto-verify: read the document (Windows OCR on this computer, via tools/serve.py) and compare with the master ----------
   Result per field  d.ac[key] = { st: 'match' | 'mismatch' | 'notfound', seen, doc, file, at }
   - match    : the master value was found on the document
   - mismatch : the document clearly shows a DIFFERENT value (e.g. another PAN / IFSC / Aadhaar)
   - notfound : the value could not be found (bad scan, other page, or wrong) - a person must look
   The auto-check never marks a field "Verified" by itself: a person still confirms with ✓ Matches (maker-checker),
   but mismatches are raised at once as high-priority non-compliances. */

const OCRFIX = s => s.replace(/[OQD]/g, '0').replace(/[IL|]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2').replace(/G/g, '6');
const AV_MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const nameWords = s => String(s || '').toUpperCase().replace(/^DR\.?\s*/, '').replace(/[^A-Z ]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !['THE', 'AND', 'DR'].includes(w));

function prepText(raw) {
  const U = String(raw || '').toUpperCase();
  return { raw, U, A: U.replace(/[^A-Z0-9]/g, ''), words: new Set(U.replace(/[^A-Z ]/g, ' ').split(/\s+/).filter(Boolean)),
    digitRuns: (U.replace(/(?<=\d)[ \-](?=\d)/g, '').match(/\d{6,20}/g) || []) };
}
/* PAN-like 10-character tokens, with OCR fixes on the 4 digits */
function pansIn(T) {
  const out = new Set();
  (T.U.match(/[A-Z0-9]{5}\s?[0-9OISBLZQDG]{4}\s?[A-Z0-9]/g) || []).forEach(x => { x = x.replace(/\s/g, ''); const p = x.slice(0, 5) + OCRFIX(x.slice(5, 9)) + x[9]; if (/^[A-Z]{5}\d{4}[A-Z]$/.test(p)) out.add(p); });
  return [...out];
}
function datesIn(T) {
  const out = new Set(), U = T.U;
  for (const m of U.matchAll(/\b(\d{1,2})[\/\-. ](\d{1,2})[\/\-. ](\d{2,4})\b/g)) { let [, d, mo, y] = m; if (y.length === 2) y = '20' + y; if (+mo <= 12 && +d <= 31) out.add(`${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`); }
  for (const m of U.matchAll(/\b(\d{1,2})(?:ST|ND|RD|TH)?[\s\-.\/]*([A-Z]{3})[A-Z]*[\s\-.,\/]*(\d{4})\b/g)) { const mi = AV_MON.indexOf(m[2]); if (mi >= 0) out.add(`${m[3]}-${String(mi + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`); }
  for (const m of U.matchAll(/\b([A-Z]{3})[A-Z]*\s+(\d{1,2}),?\s+(\d{4})\b/g)) { const mi = AV_MON.indexOf(m[1]); if (mi >= 0) out.add(`${m[3]}-${String(mi + 1).padStart(2, '0')}-${m[2].padStart(2, '0')}`); }
  for (const m of U.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) out.add(m[0]);
  return [...out];
}
/* IFSC: whole word, 4 letters + 0 + 6 branch characters of which at least 3 are digits (avoids "BANKOFINDIA") */
// OCR often misreads an IFSC printed on a cheque ("UTlB(Xm294" for UTIB0000294). Correct the usual confusions and
// rebuild the 11-character code: 4 letters, a fixed 0, then a 6-character branch code (branch codes are mostly digits).
const ifscFromOcr = raw => {
  // two readings: letters kept as read (branch codes can be alphanumeric, e.g. BARB0AIIMSX), and unreadable marks read as digits
  const s = String(raw || '').toUpperCase().replace(/[^A-Z0-9()|]/g, '');
  if (s.length < 9 || s.length > 12) return [];
  const bank = s.slice(0, 4).replace(/0/g, 'O').replace(/[1|L]/g, 'I').replace(/5/g, 'S').replace(/8/g, 'B');
  const fix = (rest, digitsOnly) => {
    if (digitsOnly) rest = rest.replace(/[^0-9]/g, c => ({ O: '0', Q: '0', D: '0', I: '1', L: '1', Z: '2', S: '5', B: '8', '(': '0', '|': '0' }[c] || '0'));
    else rest = rest.replace(/[(|]/g, '0');
    if (rest.length === 6) rest = '0' + rest;
    return bank + rest;
  };
  // the digit reading is only offered when OCR left an unreadable mark ( ( or | ); clean codes keep their letters
  const marked = /[(|]/.test(String(raw || ''));
  const out = [fix(s.slice(4), false), ...(marked ? [fix(s.slice(4), true)] : [])];
  return [...new Set(out.filter(c => /^[A-Z]{4}0[A-Z0-9]{6}$/.test(c)))];
};
// IFSC codes written after the label "IFS CODE" (also "IFSC"), read from OCR text; these are marked as derived
const ifscOcrIn = T => { const out = []; for (const m of (T.U || '').matchAll(/IFS\s*C?\s*(?:CODE|COD)?\s*[-:.]?\s*([A-Za-z0-9()|]{8,12})/gi)) { for (const c of ifscFromOcr(m[1])) out.push(c); } return [...new Set(out)]; };
// near-miss check: an OCR code that is within 2 characters of a code already in the bank directory (same bank prefix)
const ifscLev = (a, b) => { const m = a.length, n = b.length; let prev = Array.from({ length: n + 1 }, (_, j) => j); for (let i = 1; i <= m; i++) { const cur = [i]; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; } return prev[n]; };
/* ranking helper only: never replaces an OCR reading (a 2-character difference can be a different branch) */
const ifscNear = c => { const dir = (typeof window !== 'undefined' && window.IFSC_DATA) || {}; if (dir[c]) return c; let best = null, bd = 3; for (const k of Object.keys(dir)) { if (k.slice(0, 4) !== c.slice(0, 4)) continue; const dd = ifscLev(c, k); if (dd < bd) { bd = dd; best = k; } } return best; };
const ifscIn = T => { const direct = [...new Set((T.U.match(/\b[A-Z]{4}[0O][A-Z0-9]{6}\b/g) || []).map(x => x.slice(0, 4) + '0' + x.slice(5)).filter(x => (x.slice(5).match(/\d/g) || []).length >= 3))]; return direct.length ? direct : ifscOcrIn(T).sort((x, y) => ((window.IFSC_DATA || {})[y] ? 1 : 0) - ((window.IFSC_DATA || {})[x] ? 1 : 0)); };
const DEG_WORDS = v => String(v || '').toUpperCase().split(/[,;\/]| AND /).map(x => x.replace(/[^A-Z]/g, '')).filter(x => x.length >= 2);

/* compare one field */
function acField(k, v, T) {
  if (v == null || v === '' || isMaskedVal(v)) return null;   // masked by the server: nothing to compare here
  const s = String(v).toUpperCase().trim();
  const R = (st, seen) => ({ st, seen: seen || null });
  switch (k) {
    case 'pan': case 'payeePan': {
      const ps = pansIn(T); if (ps.includes(s)) return R('match');
      return ps.length ? R('mismatch', ps[0]) : R('notfound');
    }
    case 'aadhaar': {
      const as = [...new Set((T.U.match(/\b[2-9]\d{3}\s?\d{4}\s?\d{4}\b/g) || []).map(x => x.replace(/\s/g, '')))];
      if (as.includes(s.replace(/\s/g, ''))) return R('match');
      return as.length ? R('mismatch', as[0]) : R('notfound');
    }
    case 'bank': {
      const d = s.replace(/\D/g, ''); if (T.digitRuns.some(x => x.includes(d)) || OCRFIX(T.A).includes(d)) return R('match');
      const same = T.digitRuns.filter(x => x.length === d.length && x !== d);
      return same.length ? R('mismatch', same[0]) : R('notfound');
    }
    case 'ifsc': {
      const ifs = ifscIn(T);
      if (ifs.includes(s)) return R('match');
      return ifs.length ? R('mismatch', ifs[0]) : R('notfound');
    }
    case 'mmcNo': {
      const d = s.replace(/\D/g, ''); if (d.length >= 3 && (T.digitRuns.some(x => x === d) || new RegExp('(^|\\D)' + d + '(\\D|$)').test(T.U.replace(/\s/g, '')))) return R('match');
      return R('notfound');
    }
    case 'mmcValid': case 'indemDate': case 'start': case 'end': case 'dob': case 'empDate': {
      const ds = datesIn(T); if (ds.includes(s.slice(0, 10))) return R('match');
      return R('notfound', ds.length ? ds.slice(0, 4).map(fmt).join(', ') : null);
    }
    case 'acctName': case 'payeeName': {
      const w = nameWords(s), hit = w.filter(x => T.words.has(x)).length;
      return hit >= Math.min(2, w.length) ? R('match') : R('notfound');
    }
    case 'bankName': { const w = nameWords(s).filter(x => !['BANK', 'LTD', 'LIMITED', 'INDIA', 'CO', 'OPERATIVE'].includes(x)); return w.length && w.some(x => T.words.has(x) || T.A.includes(x)) ? R('match') : R('notfound'); }
    case 'ugDegree': case 'pgDegree': case 'qual': case 'superSpec': case 'fellowships': case 'pgSubject': {
      const w = DEG_WORDS(s); return w.length && w.some(x => T.A.includes(x)) ? R('match') : R('notfound');
    }
    case 'ugYear': case 'pgYear': case 'superYear': return new RegExp('\\b' + s + '\\b').test(T.U) ? R('match') : R('notfound');
    case 'ugInstitute': case 'pgInstitute': case 'superInstitute': { const w = nameWords(s), hit = w.filter(x => T.words.has(x)).length; return hit >= Math.max(1, Math.ceil(w.length / 2)) ? R('match') : R('notfound'); }
    default: return null;
  }
}

async function docText(v) {
  if (!REAL || location.protocol === 'file:') throw new Error('Auto-verify needs the app started with "Start Doctor Master App.bat"');
  let r;
  if (v.path) r = await fetch('/api/extract', { method: 'POST', headers: { 'X-Path': encodeURIComponent(v.path) } });
  else if (v.key) { const blob = await idb.get(v.key); if (!blob) throw new Error('file not found in this browser'); r = await fetch('/api/extract', { method: 'POST', headers: { 'X-File-Name': encodeURIComponent(v.name) }, body: blob }); }
  else throw new Error('sample document — nothing to read');
  const j = await r.json(); if (!r.ok || !j.ok) throw new Error(j.error || 'could not read the document');
  return j;
}

/* auto-verify one document version against the master; returns summary */
async function autoVerify(id, t, v, quiet) {
  const d = docById(id), pick = !v;
  const cands = v ? [v] : vers(d, t).filter(x => !x.sample).slice().reverse();   // newest first
  if (!cands.length) return null;
  const fs = (DOC_FIELDS[t] || []).filter(k => COL[k]);
  // if the newest file cannot be read (blank scan, photo), fall back to the previous version of the same document
  let j = null, lastErr = null;
  for (const c of cands.slice(0, pick ? 4 : 1)) {
    try { const r = await docText(c); if (!j || (r.text || '').length > (j.text || '').length) { j = r; v = c; } if ((r.text || '').length >= 30) break; } catch (e) { lastErr = e; }
  }
  if (!j) throw lastErr || new Error('could not read the document');
  const T = prepText(j.text);
  d.ac = d.ac || {}; d.acDoc = d.acDoc || {};
  if ((j.text || '').length < 30) {   // unreadable: do not record "not found" for every field
    d.acDoc[t] = { file: v.name, at: stamp(), chars: (j.text || '').length, nameOnDoc: false, unreadable: true, sha: j.sha };
    log('AUTO-VERIFY', d.drCode || d.id, t, '', 'could not read the document (no text)', v.name); save();
    if (!quiet) toast(t + ': no text could be read from ' + v.name + ' — check it by eye');
    return { t, file: v.name, chars: 0, match: 0, mismatch: 0, notfound: 0, nameOnDoc: true, items: [], found: {}, unreadable: true };
  }
  const nw = nameWords(d.name), nameHit = nw.filter(x => T.words.has(x)).length;
  // name not found but some pages are unreadable (Gothic / handwritten script) -> unknown (null), not "not on document"
  // certificates usually have the name hand-written or in a calligraphy script in the "certify that ___" blank: if such a
  // certificate has unreadable lines, the name cannot be checked (null) - printed documents (PAN, cheque) keep the strict check
  const P = ocrReadable(j.text), cert = /CERTIF(Y|IES)\s+THAT|CONFERRED|IS\s+AWARDED|ADMITTED\s+TO/i.test(j.text);
  const nameOnDoc = nameHit > 0 ? true : P.some(p => p.poor) || (cert && (P.some(p => p.bad.length) || !certNameClean(j.text))) ? null : false;
  const sum = { t, file: v.name, chars: (j.text || '').length, match: 0, mismatch: 0, notfound: 0, nameOnDoc, items: [] };
  d.acDoc[t] = { file: v.name, at: stamp(), chars: sum.chars, nameOnDoc: sum.nameOnDoc, sha: j.sha };
  fs.forEach(k => {
    const r = acField(k, d[k], T); if (!r) return;
    // a value can be proved by several documents: keep a match from another document unless this one shows a clear conflict
    const prev = d.ac[k];
    if (prev && prev.st === 'match' && prev.doc !== t && r.st === 'notfound') return;
    d.ac[k] = { ...r, doc: t, file: v.name, at: stamp(), val: d[k] };
    sum[r.st]++; sum.items.push({ k, ...r });
    if (r.st === 'mismatch') log('AUTO-MISMATCH', d.drCode || d.id, COL[k].label, showVal(k, d[k]), 'document shows ' + showVal(k, r.seen), t + ' · ' + v.name);
  });
  // fields that are EMPTY in the master but clearly printed on the document: offer them
  sum.found = {};
  if (fs.includes('pan') && !d.pan) { const p = pansIn(T); if (p.length === 1) sum.found.pan = p[0]; }
  if (fs.includes('ifsc') && !d.ifsc) { const m = ifscIn(T); if (m.length === 1) sum.found.ifsc = m[0]; }
  if (fs.includes('aadhaar') && !d.aadhaar) { const m = T.U.match(/\b[2-9]\d{3}\s?\d{4}\s?\d{4}\b/); if (m && aadhaarOk(m[0].replace(/\s/g, ''))) sum.found.aadhaar = m[0].replace(/\s/g, ''); }
  d.acDoc[t].found = sum.found;
  log('AUTO-VERIFY', d.drCode || d.id, t, '', `${sum.match} match · ${sum.mismatch} differ · ${sum.notfound} not found${sum.nameOnDoc ? '' : sum.nameOnDoc === null ? ' · doctor name could not be checked (part of document unreadable)' : ' · doctor name NOT on document'}`, v.name);
  save();
  if (!quiet) toast(`${t}: ${sum.match} match · ${sum.mismatch ? sum.mismatch + ' DIFFER · ' : ''}${sum.notfound} not found${sum.nameOnDoc ? '' : sum.nameOnDoc === null ? ' · name could not be checked — check by eye' : ' · ⚠ doctor name not on document'}`);
  return sum;
}

const AC_BADGE = { match: ['b-ok', 'auto ✓ found on document'], mismatch: ['b-bad', 'auto ✗ document differs'], notfound: ['b-warn', 'auto ? not found on document'] };
function acBadge(d, k) {
  const r = (d.ac || {})[k]; if (!r) return '';
  if (String(r.val) !== String(d[k])) return ' <span class="badge b-grey" title="Value changed after the auto-check">auto: re-run</span>';
  return ` <span class="badge ${AC_BADGE[r.st][0]}" title="${esc(`${r.doc} · ${r.file} · ${r.at}${r.seen ? ' · document shows: ' + showVal(k, r.seen, true) : ''}`)}">${AC_BADGE[r.st][1]}${r.st === 'mismatch' && r.seen ? ': ' + esc(showVal(k, r.seen, true)) : ''}</span>`;
}

/* buttons */
async function runAutoVerify(id, t) {
  const d = docById(id), v = VW && VW.t === t && VW.v != null ? vers(d, t).find(x => x.v === VW.v) : null;
  toast('Reading the document… (a few seconds)');
  try { const s = await autoVerify(id, t, v); rerender(); if ($('#vprev')) renderViewer(); showAutoResult(d, s); }
  catch (e) { toast('Auto-verify: ' + e.message); }
}
function showAutoResult(d, s) {
  if (!s) return;
  const bad = s.items.filter(i => i.st !== 'match');
  if (!bad.length && s.nameOnDoc !== false && !Object.keys(s.found).length) return;
  const sec = (title, rows) => rows ? `<div class="sec">${title}</div>${rows}` : '';
  modal(`Auto-verify — ${esc(s.t)} · ${esc(d.name)}`, `
    ${s.chars < 30 ? '<div class="note warn mb">Very little text could be read from this file (poor scan or a photo at an angle). Please check it by eye.</div>' : ''}
    ${s.nameOnDoc !== false ? '' : `<div class="note warn mb">⚠ The doctor's name (<b>${esc(d.name)}</b>) was <b>not found</b> on this document — it may belong to someone else, or be filed under the wrong doctor.</div>`}
    <table><thead><tr><th>Field</th><th>In the master</th><th>Result</th></tr></thead><tbody>
    ${s.items.map(i => `<tr><td>${COL[i.k].label}</td><td class="mono">${esc(showVal(i.k, d[i.k], true))}</td><td><span class="badge ${AC_BADGE[i.st][0]}">${i.st === 'match' ? 'matches' : i.st === 'mismatch' ? 'DIFFERS — document shows ' + esc(showVal(i.k, i.seen, true)) : 'not found on document'}</span>${i.st === 'notfound' && i.seen ? `<div class="hint">dates on document: ${esc(i.seen)}</div>` : ''}</td></tr>`).join('')}</tbody></table>
    ${sec('Found on the document but empty in the master', Object.entries(s.found).map(([k, val]) => `<div class="row mt"><b>${COL[k].label}</b>: <span class="mono">${esc(val)}</span>${canEditField(k) ? ` <button class="btn sm pri" onclick="closeModal();fillFromDoc('${d.id}','${k}','${esc(val)}')">Use this value</button>` : ''}</div>`).join(''))}
    <div class="hint mt">Mismatches are listed under Non-compliance → "Data not verified against document". A person still confirms each value with ✓ Matches / ✗ Differs in the viewer.</div>`,
    [{ t: 'Close' }], { wide: true });
}
function fillFromDoc(id, k, val) {
  fixField(id, k);
  setTimeout(() => { const el = document.querySelector(`#mbox [name="${k}"]`), r = document.querySelector('#mbox [name="__reason"]'); if (el) el.value = val; if (r) r.value = 'Read from the uploaded document (auto-verify)'; }, 60);
}
async function autoVerifyDoctor(id) {
  const d = docById(id), types = Object.keys(DOC_FIELDS).filter(t => hasFile(d, t));
  if (!types.length) return toast('No documents to check for this doctor');
  let m = 0, x = 0, n = 0, noName = [];
  for (let i = 0; i < types.length; i++) {
    toast(`Reading ${types[i]} (${i + 1}/${types.length})…`);
    try { const s = await autoVerify(id, types[i], null, true); m += s.match; x += s.mismatch; n += s.notfound; if (s.nameOnDoc === false) noName.push(types[i]); } catch (e) { toast(types[i] + ': ' + e.message); }
  }
  rerender(); if (DR && DR.id === id) openDoc(id, 'Verify');
  toast(`${types.length} document(s) read: ${m} match · ${x} DIFFER · ${n} not found${noName.length ? ' · name not on ' + noName.join(', ') : ''}`);
}

/* bulk: documents uploaded in the app (or one document type for all doctors) */
let AVB = { busy: false, stop: false };
const SPLIT_NAME = / \(p[\d-]+\)(?: \(\d+\))?\.pdf$/i;   // documents made by Split & sort (app or tools\bulk_split.py)
async function autoVerifyBulk(scope) {
  if (AVB.busy) return toast('Already running');
  const jobs = [];
  L().forEach(d => Object.keys(DOC_FIELDS).forEach(t => { const v = vers(d, t).slice(-1)[0]; if (!v || v.sample) return; if (scope === 'uploads' && v.folder) return; if (scope === 'split' && !SPLIT_NAME.test(v.name)) return; if (scope !== 'uploads' && scope !== 'split' && scope !== t) return; if (d.acDoc && d.acDoc[t] && d.acDoc[t].file === v.name) return; jobs.push([d.id, t]); }));
  if (!jobs.length) return toast('Nothing new to check');
  AVB = { busy: true, stop: false, done: 0, total: jobs.length };
  for (const [id, t] of jobs) {
    if (AVB.stop) break;
    try { await autoVerify(id, t, null, true); } catch (e) { /* keep going */ }
    AVB.done++; if (cur === 'docs' && docTab === 'autov') VIEWS.docs();
  }
  AVB.busy = false; rerender(); toast(`Auto-verify finished: ${AVB.done} document(s) read`);
}

/* Documents → "Auto-verify results" */
let avF = 'mismatch';
DOCTAB.autov = () => {
  const rows = []; L().forEach(d => Object.entries(d.ac || {}).forEach(([k, r]) => { if (COL[k] && String(r.val) === String(d[k])) rows.push({ d, k, r }); }));
  const noName = []; L().forEach(d => Object.entries(d.acDoc || {}).forEach(([t, x]) => { if (x.nameOnDoc === false) noName.push({ d, t, x }); }));
  const cnt = st => rows.filter(x => x.r.st === st).length, list = avF === 'noname' ? [] : rows.filter(x => x.r.st === avF);
  const types = Object.keys(DOC_FIELDS);
  return `<div class="note mb">The software reads each document with the OCR built into Windows <b>on this computer</b> (nothing is sent outside) and compares it with the master. <b>Differs</b> = the document clearly shows another value. <b>Not found</b> = could not be read or found — check by eye. Results never mark a value verified on their own.</div>
  <div class="row mb">${AVB.busy ? `<span class="badge b-info">Reading ${AVB.done} / ${AVB.total}…</span><button class="btn sm" onclick="AVB.stop=true">Stop</button>` : `<button class="btn pri" onclick="autoVerifyBulk('uploads')">🔎 Auto-verify documents uploaded in the app</button><button class="btn" onclick="autoVerifyBulk('split')">✂ Auto-verify documents made by Split &amp; sort</button>
    <select id="avType" style="padding:6px 9px;border:1px solid var(--line-2);border-radius:7px">${types.map(t => `<option>${t}</option>`).join('')}</select><button class="btn" onclick="autoVerifyBulk($('#avType').value)">🔎 Auto-verify this document type for all doctors</button><span class="hint">about 2–4 seconds per document; already-read files are skipped</span>`}</div>
  <div class="chips mb">${[['mismatch', 'Differs from document', cnt('mismatch')], ['notfound', 'Not found on document', cnt('notfound')], ['match', 'Matches', cnt('match')], ['noname', 'Doctor name not on document', noName.length]].map(([k, l, n]) => `<span class="chip ${avF === k ? 'on' : ''}" onclick="avF='${k}';VIEWS.docs()">${l} (${n})</span>`).join('')}</div>
  ${avF === 'noname' ? (noName.length ? `<table><thead><tr><th>Doctor</th><th>Document</th><th>File</th><th></th></tr></thead><tbody>${noName.slice(0, 300).map(x => `<tr><td>${esc(x.d.name)} <span class="mono mute">${esc(x.d.drCode || '')}</span></td><td>${esc(x.t)}</td><td class="small">${esc(x.x.file)}</td><td><button class="btn sm" onclick="openViewer('${x.d.id}','${x.t}')">🗎 Open</button></td></tr>`).join('')}</tbody></table>` : emptyState('Nothing here', ''))
  : list.length ? `<table><thead><tr><th>Doctor</th><th>Field</th><th>In the master</th><th>On the document</th><th>Document</th><th></th></tr></thead><tbody>${list.slice(0, 400).map(x => `<tr><td><a href="#" onclick="openDoc('${x.d.id}','Verify');return false">${esc(x.d.name)}</a> <span class="mono mute">${esc(x.d.drCode || '')}</span></td><td>${COL[x.k].label}</td><td class="mono">${esc(showVal(x.k, x.d[x.k], true))}</td><td class="mono">${x.r.st === 'mismatch' ? '<b style="color:var(--bad)">' + esc(showVal(x.k, x.r.seen, true)) + '</b>' : x.r.st === 'match' ? '✓' : '<span class="hint">' + esc(x.r.seen ? 'dates seen: ' + x.r.seen : 'not found') + '</span>'}</td><td class="small">${esc(x.r.doc)}<div class="hint">${esc(x.r.file)}</div></td><td><button class="btn sm" onclick="openViewer('${x.d.id}','${x.r.doc}')">🗎 Open & confirm</button></td></tr>`).join('')}</tbody></table>`
  : emptyState('Nothing here yet', 'Run auto-verify above, or use 🔎 Auto-verify in a document viewer.')}`;
};

/* ---------- "Enter from document": read the open document (PDF / image / Word) and suggest the value for one field ---------- */
const AV_BANKS = [['STATE BANK OF INDIA', /STATE\s*BANK\s*OF\s*INDIA|\bSBI\b/], ['HDFC Bank', /\bHDFC\b/], ['ICICI Bank', /\bICICI\b/], ['Axis Bank', /\bAXIS\s*BANK/], ['Kotak Mahindra Bank', /KOTAK/],
  ['Union Bank of India', /UNION\s*BANK/], ['Bank of Baroda', /BANK\s*OF\s*BARODA/], ['Bank of India', /(?<!UNION\s)(?<!CENTRAL\s)BANK\s*OF\s*INDIA/], ['Bank of Maharashtra', /BANK\s*OF\s*MAHARASHTRA/],
  ['Canara Bank', /CANARA/], ['Punjab National Bank', /PUNJAB\s*NATIONAL/], ['IDBI Bank', /\bIDBI\b/], ['IDFC First Bank', /\bIDFC\b/], ['Yes Bank', /\bYES\s*BANK/], ['IndusInd Bank', /INDUSIND/],
  ['Saraswat Co-operative Bank', /SARASWAT/], ['Cosmos Bank', /COSMOS/], ['Abhyudaya Co-operative Bank', /ABHYUDAYA/], ['DCB Bank', /\bDCB\b/], ['RBL Bank', /\bRBL\b|RATNAKAR/], ['Federal Bank', /FEDERAL\s*BANK/],
  ['Citibank', /CITI\s*BANK|CITIBANK/], ['HSBC', /\bHSBC\b/], ['Standard Chartered', /STANDARD\s*CHARTERED/], ['Central Bank of India', /CENTRAL\s*BANK/], ['Indian Overseas Bank', /INDIAN\s*OVERSEAS/],
  ['Indian Bank', /\bINDIAN\s*BANK\b/], ['UCO Bank', /\bUCO\s*BANK/], ['SVC Co-operative Bank', /\bSVC\b|SHAMRAO/], ['TJSB Sahakari Bank', /\bTJSB\b/], ['NKGSB Co-operative Bank', /NKGSB/], ['DNS Bank', /\bDNS\s*BANK/]];
const AV_DEGREES = ['MBBS', 'MD', 'MS', 'DNB', 'DM', 'MCH', 'DCH', 'DGO', 'DA', 'DOMS', 'DLO', 'DMRD', 'DPM', 'DORTHO', 'BDS', 'MDS', 'FRCS', 'MRCP', 'MRCOG', 'FCPS', 'MRCS', 'FELLOWSHIP'];
const avLines = T => String(T.raw || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
const avNear = (T, rx, valRx) => { const L = avLines(T), out = []; L.forEach((l, i) => { if (rx.test(l.toUpperCase())) [l, L[i + 1] || ''].forEach(x => (x.toUpperCase().match(valRx) || []).forEach(v => out.push(v))); }); return out; };
const avUniq = a => [...new Set(a.filter(Boolean))];

/* candidate values for field k found in the document text, best first: [{ v, why }] */
function docCandidates(k, T, d) {
  const C = (vals, why) => avUniq(vals).map(v => ({ v, why }));
  const dates = datesIn(T);
  const datesNear = rx => { const out = []; avLines(T).forEach((l, i, L) => { if (rx.test(l.toUpperCase())) datesIn(prepText(l + ' ' + (L[i + 1] || ''))).forEach(x => out.push(x)); }); return avUniq(out); };
  switch (k) {
    case 'pan': case 'payeePan': return C(pansIn(T), 'PAN format (5 letters, 4 digits, 1 letter)');
    case 'aadhaar': return C((T.U.match(/\b[2-9]\d{3}\s?\d{4}\s?\d{4}\b/g) || []).map(x => x.replace(/\s/g, '')).filter(aadhaarOk), '12 digits, check digit valid');
    case 'ifsc': return C(ifscIn(T), 'IFSC format');
    case 'bank': {
      const keyed = avNear(T, /A\/?C|ACCOUNT|ACCT|SB\s*NO|CA\s*NO/, /\d[\d\s\-]{7,22}\d/g).map(x => x.replace(/\D/g, '')).filter(x => x.length >= 9 && x.length <= 18);
      const runs = T.digitRuns.filter(x => x.length >= 9 && x.length <= 18 && !/^(\d)\1+$/.test(x));
      return [...C(keyed, 'next to "A/c No." / "Account"'), ...C(runs.filter(x => !keyed.includes(x)), '9–18 digit number')];
    }
    case 'bankName': return C(AV_BANKS.filter(([, rx]) => rx.test(T.U)).map(([n]) => n), 'bank name printed');
    case 'branch': return C(avNear(T, /BRANCH/, /[A-Z][A-Z .,()\-]{3,40}/g).map(x => x.replace(/^BRANCH\s*[:\-]?\s*/, '').trim()).filter(x => x.length > 3), 'line with "Branch"');
    case 'acctName': case 'name': {
      const w = nameWords(d.name), L = avLines(T);
      const byName = L.filter(l => nameWords(l).some(x => w.includes(x)) && nameWords(l).length >= 2 && nameWords(l).length <= 6);
      const above = L.map((l, i) => /PLEASE SIGN|AUTHORISED SIGN|SIGNATURE/i.test(l) ? L[i - 1] : null).filter(Boolean);
      return [...C(byName, "contains the doctor's name"), ...C(above.filter(x => !byName.includes(x)), 'printed above the signature line')];
    }
    case 'mmcNo': {
      const reg = avNear(T, /REG(ISTRATION)?\.?\s*(NO|NUMBER)|REGN|REGD|MMC\s*(NO|REG)/, /\b[A-Z]?\d{3,7}\b/g).filter(x => !/^(19|20)\d\d$/.test(x));
      return C(reg, 'next to "Registration No."');
    }
    case 'mmcValid': case 'indemDate': case 'end': {
      const kd = datesNear(/VALID|UPTO|UP TO|EXPIR|TILL|PERIOD|TO\b|DUE/).sort().reverse();
      return [...C(kd, 'next to "valid up to / expiry / period"'), ...C(dates.filter(x => !kd.includes(x)).sort().reverse(), 'other date on document (latest first)')];
    }
    case 'start': case 'empDate': {
      const kd = datesNear(/FROM|COMMENC|EFFECT|START|DATED|DATE OF JOIN/).sort();
      return [...C(kd, 'next to "from / commencing / effective"'), ...C(dates.filter(x => !kd.includes(x)).sort(), 'other date on document')];
    }
    case 'dob': { const kd = datesNear(/BIRTH|D\.?O\.?B|DOB/); return [...C(kd, 'next to "Date of birth"'), ...C(dates.filter(x => !kd.includes(x)).sort(), 'other date on document')]; }
    case 'ugDegree': case 'pgDegree': case 'qual': case 'superSpec': case 'fellowships': {
      const found = AV_DEGREES.filter(g => new RegExp('\\b' + g.split('').join('\\.?\\s?') + '\\.?\\b').test(T.U));
      const pick = k === 'ugDegree' ? found.filter(g => ['MBBS', 'BDS'].includes(g)) : k === 'pgDegree' ? found.filter(g => ['MD', 'MS', 'DNB', 'DCH', 'DGO', 'DA', 'DOMS', 'DLO', 'DMRD', 'DPM', 'DORTHO', 'MDS'].includes(g)) : k === 'superSpec' ? found.filter(g => ['DM', 'MCH'].includes(g)) : k === 'fellowships' ? found.filter(g => /^F|MRC/.test(g)) : found;
      return pick.length ? C([pick.join(', '), ...pick], 'degree printed on document') : [];
    }
    case 'pgSubject': return C(avNear(T, /\b(M\.?D|M\.?S|DNB)\b/, /\b(?:IN|\()\s*([A-Z][A-Z ]{4,40})/g).map(x => x.replace(/^(IN|\()\s*/, '').trim()), 'subject after MD / MS / DNB');
    case 'ugYear': case 'pgYear': case 'superYear': {
      const ys = avNear(T, /PASS|EXAM|SESSION|YEAR|HELD|DEGREE/, /\b(19[6-9]\d|20[0-3]\d)\b/g);
      return [...C(ys, 'next to "passed / examination / year"'), ...C((T.U.match(/\b(19[6-9]\d|20[0-3]\d)\b/g) || []).filter(y => !ys.includes(y)), 'year on document')];
    }
    case 'ugInstitute': case 'pgInstitute': case 'superInstitute': return C(avLines(T).filter(l => /UNIVERSITY|COLLEGE|INSTITUTE|BOARD|ACADEMY|HOSPITAL/i.test(l) && l.length < 90), 'line with University / College / Institute');
    case 'mobile': case 'whatsapp': return C((T.U.match(/(?:\+?91[\s\-]?)?[6-9]\d{4}[\s\-]?\d{5}\b/g) || []).map(x => x.replace(/\D/g, '').slice(-10)), 'mobile number format');
    case 'email': return C((String(T.raw).match(/[\w.+\-]+@[\w\-]+\.[\w.\-]+/g) || []).map(x => x.toLowerCase()), 'e-mail format');
    case 'address': return C(avLines(T).filter(l => /ROAD|RD\.|NAGAR|MARG|LANE|FLAT|BUILDING|BLDG|MUMBAI|THANE|PUNE|\b\d{6}\b/i.test(l)), 'address-like line');
    default: return [];
  }
}

/* Split OCR output into readable lines and unreadable ones.
   Decorative / Gothic / handwritten script comes back as strings like "Nafiülläl nffxantilläfifllts":
   non-English letters, long consonant runs, or mostly f / l / i / t — those lines are set aside, not shown as text. */
const OCR_SHORT = new Set('of in on at by to is as an or be he me my no we it if us do so up dr mr ms md mch dm sr st nd rd th the and for her his has was are not but all any can had one our out who why how its may per via yes ltd pvt see own two six ten few day new old end set use get got off age due fee pay tax act law art son sri smt she him our men way did let put say too yet ago far key top sir mrs bds mbbs'.split(' '));
const OCR_F_END = new Set('of if off self half chief brief staff proof roof cliff belief leaf deaf wolf gulf golf reef stuff'.split(' '));
function ocrTokenOk(w) {
  if (/[^\x00-\x7F]/.test(w)) return false;
  const letters = w.replace(/[^A-Za-z]/g, ''), a = letters.toLowerCase();
  if (!a) return /\d/.test(w);
  if (/[^A-Za-z0-9.\-\/&']/.test(w)) return false;
  if (/[a-z][A-Z]{2,}|[A-Z]{2,}[a-z]+[A-Z]|[a-z][A-Z][a-z]/.test(w) && !/^(Mc|Mac|De|Di|La|Le)[A-Z]/.test(w)) return false;   // jumbled case: "jMPAl", "21isGas"                                              // "fl!t", "Slr.@i"
  if (/[a-z]/.test(w) && /\d[a-z]{2,}|[a-z]{3,}\d/i.test(w) && !/^\d+(st|nd|rd|th)$/i.test(w)) return false;   // "21afra", "21isGas", "pracfit2"
  if (a.length <= 3 && /^[a-z]+$/.test(letters) && a.length > 1) return OCR_SHORT.has(a);   // short lower-case words must be real words
  const code = letters === a.toUpperCase() && a.length <= 6;   // all-caps codes: NBE, MMC, DNB, CONV
  if (code) return true;
  if (/[bcdfgjklmnpqrstvwxz]{4,}|[bcdfghjklmnpqrstvwxz]{5,}/.test(a)) return false;   // 'Maharashtra' (shtr) is fine
  if (/f[bcdghjkmnpqvwxz]|ii|lll|hph/.test(a)) return false;  // letter pairs that do not occur in English
  if (/f$/.test(a) && !OCR_F_END.has(a)) return false;         // Gothic "t" is read as "f": "Vresihenf", "itf"
  const filt = (a.match(/[filt]/g) || []).length / a.length;
  if (filt > 0.6 || (a.length >= 6 && filt > 0.5)) return false;
  if (a.length >= 5 && !/[aeiouy]/.test(a)) return false;
  if (/q(?!u)/.test(a) && a.length > 3) return false;
  return true;
}
function ocrLineOk(line) {
  const s = line.trim();
  if (!s || /[^\x00-\x7F]{2,}/.test(s)) return s && !/[^\x00-\x7F]/.test(s);
  if (/\b\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4}\b|\b[A-Za-z0-9][\w.+\-]*[A-Za-z0-9]@[A-Za-z0-9\-]{2,}\.[a-z]{2,}\b/i.test(s)) return true;   // dates, e-mails
  const toks = s.split(/[\s,;:()]+/).map(t => t.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '')).filter(t => t.length >= 2);
  if (!toks.length) return false;                                   // only stray marks like ".8", "4)"
  if (toks.length === 1 && /^[a-z]+$/.test(toks[0])) return OCR_SHORT.has(toks[0]);   // lone lower-case fragment: "airti"
  const ok = toks.filter(ocrTokenOk);
  const strong = ok.some(t => t.replace(/[^A-Za-z]/g, '').length >= 4 || /\d{4,}/.test(t));
  return strong && ok.length / toks.length >= (toks.length <= 2 ? 1 : 0.7);
}
/* the text in the "certify that ___" blank of a certificate: true only if it reads as a clean printed name
   (2+ capitalised words) - then a missing doctor name really means another person's certificate */
function certNameClean(text) {
  const m = String(text).match(/certif(?:y|ies)\s+that\s*([^\n]*)\n?([^\n]*)/i); if (!m) return true;
  const seg = (m[1].trim().length >= 3 ? m[1] : m[2]).replace(/^(Dr|Mr|Ms|Mrs|Miss|Shri|Smt|Kum)\.?\s+/i, '').trim();
  return /^([A-Z][a-zA-Z.'-]+\s+){1,4}[A-Z][a-zA-Z.'-]+[\s,.]*$/.test(seg);
}
function ocrReadable(raw) {
  const pages = String(raw || '').split(/\n-{4}\n/);
  return pages.map((p, i) => {
    const lines = p.split('\n').map(l => l.replace(/\s+$/, '')).filter(l => l.trim());
    const good = lines.filter(ocrLineOk), bad = lines.filter(l => !ocrLineOk(l));
    return { page: i + 1, good, bad, poor: lines.length > 0 && bad.length > good.length };
  });
}

async function enterFromDoc(id, k) {
  const d = docById(id), t = VW && VW.t, v = t ? (VW.v != null ? vers(d, t).find(x => x.v === VW.v) : vers(d, t).slice(-1)[0]) : null;
  if (!v) return fixField(id, k);
  if (!canEditField(k)) return toast('You cannot change ' + COL[k].label);
  toast('Reading the document… (a few seconds)');
  let j; try { j = await docText(v); } catch (e) { toast('Could not read the document: ' + e.message + ' — type the value instead'); return fixField(id, k); }
  const P = ocrReadable(j.text), multi = P.length > 1;
  const clean = P.map(p => (multi ? `— Page ${p.page} —\n` : '') + (p.good.length ? p.good.join('\n') : '(no readable text on this page)')).join('\n\n');
  const nGood = P.reduce((s, p) => s + p.good.length, 0), nBad = P.reduce((s, p) => s + p.bad.length, 0), poor = P.filter(p => p.poor);
  const T = prepText(P.map(p => p.good.join('\n')).join('\n')), cands = docCandidates(k, T, d).slice(0, 8);   // never pick values out of unreadable lines
  log('DOC-READ', d.drCode || d.id, COL[k].label, '', cands.length + ' value(s) found', t + ' · ' + v.name);
  const showC = x => k === 'mmcValid' || k === 'indemDate' || COL[k].type === 'date' ? fmt(x) : x;
  const typedOk = box => { const x = box.querySelector('#docType').value.trim(); if (!x) { toast('Type the value first'); return false; } setTimeout(() => fillFromDoc(id, k, normForField(k, x)), 50); };
  modal(`${COL[k].label} — read from ${esc(t)}`, `
    <div class="hint mb">${esc(v.name)}${j.pages ? ` · ${j.totalPages > j.pages ? `first ${j.pages} of ${j.totalPages} pages read` : `${j.pages} page${j.pages === 1 ? '' : 's'} read`}` : ''} · ${(j.text || '').length < 30 ? '<b style="color:var(--bad)">very little text could be read — the scan may be poor</b>' : `${nGood} readable line${nGood === 1 ? '' : 's'}${nBad ? ` · ${nBad} unreadable line${nBad === 1 ? '' : 's'} hidden` : ''}`}${j.cached ? ' · read earlier' : ''}</div>
    ${poor.length ? `<div class="note warn mb"><b>${multi ? 'Page' + (poor.length > 1 ? 's ' : ' ') + poor.map(p => p.page).join(', ') : 'This page'} could not be read reliably.</b> The text is probably in a decorative (Gothic / calligraphy) or handwritten script, or the scan is faint — the text reader built into Windows cannot read it. Read the value from the document on the left and type it below.</div>` : ''}
    ${cands.length ? `<div class="sec" style="margin-top:0">Values found on the document — pick one</div>${cands.map((c, i) => `<label class="dvrow" style="display:flex;gap:8px;align-items:center;cursor:pointer"><input type="radio" name="cand" value="${esc(c.v)}" ${i ? '' : 'checked'}><span class="mono" style="font-size:14px"><b>${esc(showC(c.v))}</b></span><span class="sp"></span><span class="hint">${esc(c.why)}</span></label>`).join('')}`
      : `<div class="note mb">No ${esc(COL[k].label)} could be picked out automatically. Select it in the text below and click <b>Use selected text</b>, or type it.</div>`}
    <div class="sec">Readable text from the document <span class="hint">(select any part to use it)</span></div>
    <textarea id="docTxt" readonly rows="9" style="width:100%;font-family:'Segoe UI',system-ui,sans-serif;font-size:13px;line-height:1.5;border:1px solid var(--line-2);border-radius:7px;padding:8px">${esc(clean)}</textarea>
    ${nBad ? `<details class="mt"><summary class="hint" style="cursor:pointer">Show the ${nBad} unreadable line${nBad === 1 ? '' : 's'} (raw reader output)</summary><pre style="white-space:pre-wrap;max-height:140px;overflow:auto;font-size:11px;color:var(--mute);background:#fafbfc;border:1px solid var(--line);border-radius:6px;padding:6px;margin-top:6px">${esc(P.map(p => p.bad.length ? (multi ? `Page ${p.page}:\n` : '') + p.bad.join('\n') : '').filter(Boolean).join('\n\n'))}</pre></details>` : ''}
    <div class="field mt"><label>Or type the value as shown on the document</label><input id="docType" placeholder="e.g. ${esc(k === 'pgDegree' ? 'DNB (General Medicine)' : COL[k].label)}" onkeydown="if(event.key==='Enter'){event.preventDefault();this.closest('.box').querySelector('[data-typed]')?.click()}"></div>`,
    [{ t: 'Cancel' }, { t: 'Use typed value', fn: typedOk }, { t: 'Use selected text', fn: box => { const ta = box.querySelector('#docTxt'), sel = ta.value.slice(ta.selectionStart, ta.selectionEnd).replace(/^— Page \d+ —$/gm, '').trim(); if (!sel) { toast('Select some text in the box first'); return false; } setTimeout(() => fillFromDoc(id, k, normForField(k, sel)), 50); } },
     ...(cands.length ? [{ t: 'Use this value', pri: 1, fn: box => { const r = box.querySelector('[name=cand]:checked'); setTimeout(() => fillFromDoc(id, k, r.value), 50); } }] : [])], { wide: true });
  const tb = [...document.querySelectorAll('#mbox button')].find(b => b.textContent === 'Use typed value'); if (tb) tb.dataset.typed = '1';
}
/* tidy a selected piece of text for the field (dates -> yyyy-mm-dd, numbers -> digits) */
function normForField(k, s) {
  const t = COL[k] || {};
  if (t.type === 'date') { const ds = datesIn(prepText(s)); return ds[0] || s; }
  if (['bank', 'aadhaar', 'mobile', 'whatsapp'].includes(k)) return s.replace(/\D/g, '');
  if (['pan', 'payeePan', 'ifsc'].includes(k)) return s.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return s.replace(/\s+/g, ' ');
}
