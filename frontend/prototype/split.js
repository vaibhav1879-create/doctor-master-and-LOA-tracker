/* ---------- Split a combined PDF: one new PDF per certificate, filed under its document type ----------
   - The viewer offers it for any PDF of 2+ pages (prominently from 4 pages).
   - Each page is read (Windows OCR, on this computer) and given a suggested document type; a second copy of the
     same certificate is marked "skip". The user can change every choice, or join a page to the one before it.
   - tools/serve.py writes the new PDFs into the doctor's "Uploaded" folder; the original is not changed.
   - Each new document is then auto-verified against the master fields it proves (DOC_FIELDS). */

/* [document type, test on the page's upper-case text, reason shown to the user] — first match wins */
const SPLIT_RULES = [
  ['Declarations & forms', /CHECK\s*-?LIST|FOR\s*OFFICE\s*USE|APPLICATION\s*FOR\s*(ADDITIONAL|REGISTRATION|RENEWAL|THE\s*POST|EMPANEL)|APPLICATION\s*FORM/, 'application form / checklist'],
  ['LOA / Agreement', /M[OA0]\w?TE?\s*TO\s*L\s*I\s*FE|\bNABH\b|GLENEAGLES|\bGLOBA[A-Z]{0,2}\b|POLICY\s*NO\.?\s*:?\s*GH\/|PRIVILEGES?\s*CRITERIA|CONFIDENTIAL\s*INFORMATION|SUSPECTED\s*FRAUD|DATE\s*OF\s*JOINING|\bYOU\s*SHALL\b|HEREINAFTER|\bWHEREAS\b|IN\s*WITNESS\s*WHEREOF|THE\s*COMPANY\s*SHALL/, 'hospital letterhead / agreement clauses (not a certificate)'],
  ['Resume', /CURRICULUM\s*VITAE|\bRESUME\b|BIO-?\s?DATA/, 'CV / resume'],
  ['PAN card', /INCOME\s*TAX\s*DEPARTMENT|PERMANENT\s*ACCOUNT\s*NUMBER/, 'says "Income Tax Department / Permanent Account Number"'],
  ['Aadhaar / ID proof', /UNIQUE\s*IDENTIFICATION|ENROL+MENT\s*NO|\bVID\b|AADHAAR[\s\S]{0,200}\b\d{4}\s\d{4}\s\d{4}\b|\b\d{4}\s\d{4}\s\d{4}\b[\s\S]{0,200}AADHAAR|REPUBLIC\s*OF\s*INDIA[\s\S]*PASSPORT|ELECTION\s*COMMISSION|DRIVING\s*LICEN/, 'identity document wording'],
  ['Cancel cheque', /\bIFSC\b|CHEQUE|OR\s*BEARER|\bA\/C\s*NO/, 'cheque / bank wording (IFSC, A/c No.)'],
  ['Professional indemnity', /INDEMNITY|SUM\s*INSURED|POLICY\s*(NO|NUMBER|PERIOD)|INSURANCE/, 'insurance policy wording'],
  ['MMC renewal', /(MEDICAL\s*COUNCIL|\bMMC\b)[\s\S]*(RENEW|VALID\s*(UP\s*TO|TILL|UPTO))/, 'Medical Council + renewal / valid up to'],
  ['MMC reg. PG', /(MEDICAL\s*COUNCIL|\bMMC\b)[\s\S]*(ADDITIONAL\s*QUALIFICATION|POST\s*-?GRADUATE|\bM\.?\s?D\b|\bDNB\b)/, 'Medical Council + additional / PG qualification'],
  ['MMC reg. UG', /MEDICAL\s*COUNCIL/, 'Medical Council registration'],
  ['Additional qualification', /FELLOWSHIP|FELLOW\s*OF|\bD\.\s?M\.|\bM\.\s?CH\b|DOCTORATE\s*OF\s*MEDICINE|MAGISTER\s*CHIRURGIAE/, 'fellowship / super-speciality (DM, MCh)'],
  ['PG degree', /NATIONAL\s*BOARD|\bNBE\b|DIPLOMATE|DOCTOR\s*OF\s*MEDICINE|MASTER\s*OF\s*SURGERY|\bM\.\s?D\.|\bM\.\s?S\.\s|POST\s*-?GRADUATE\s*(DEGREE|DIPLOMA)|DIPLOMA\s*IN\s*[A-Z]/, 'PG degree / DNB / diploma wording'],
  ['MBBS', /M\.?\s?B\.?\s?,?\s?B\.?\s?S\b|BACHELOR\s*OF\s*MEDICINE/, 'MBBS / Bachelor of Medicine'],
  ['Experience certificate', /EXPERIENCE\s*CERTIFICATE|TO\s*WHOM\s*IT\s*MAY\s*CONCERN|RELIEVING|WORKED\s*(WITH|AS|AT)/, 'experience / relieving letter wording'],
  ['Resume', /CURRICULUM\s*VITAE|\bRESUME\b|BIO-?\s?DATA/, 'CV / resume'],
  ['Empanelment / Offer letter', /EMPANEL|OFFER\s*LETTER|LETTER\s*OF\s*APPOINTMENT|APPOINTMENT\s*LETTER/, 'offer / empanelment letter'],
  ['LOA / Agreement', /AGREEMENT|LETTER\s*OF\s*ARRANGEMENT|\bLOA\b|PROFESSIONAL\s*FEE/, 'agreement / LOA wording'],
  ['Declarations & forms', /DECLARATION|UNDERTAKING/, 'declaration / undertaking']
];
const PASSING_WORDS = /INTERNSHIP|PASSING|PASSED|PROVISIONAL|STATEMENT\s*OF\s*MARKS|MARKS\s*(OBTAINED|SHEET)|RESULT/;
const CONFER_WORDS = /CONFERRED|ADMITTED\s*(HER|HIM|TO)|DEGREE\s*OF\s*(BACHELOR|DOCTOR|MASTER)/;

function classifyPage(raw, readable) {
  const U = (readable + '\n' + raw).toUpperCase();
  const lines = readable.split('\n').filter(Boolean).length;
  const cv = new Set(U.match(/WORK\s*EXPERIENCE|PROFESSIONAL\s*EXPERIENCE|PUBLICATIONS?|MEMBERSHIPS?|CONFERENCES?|PRESENTATIONS?|EDUCATIONAL\s*QUALIFICATIONS?|ACHIEVEMENTS|PERSONAL\s*(DETAILS|PROFILE)|DATE\s*OF\s*BIRTH|E-?MAIL\s*:|CAREER|AREAS?\s*OF\s*INTEREST/g) || []).size;
  if (cv >= 3 && !/CERTIFY|CONFERRED|AWARDED|INCOME\s*TAX|POLICY\s*(NO|NUMBER)/.test(U)) return { t: 'Resume', why: `CV sections (${cv}) without certificate wording`, conf: lines >= 3 ? 'high' : 'medium' };
  for (const [t, re, why] of SPLIT_RULES) {
    if (!re.test(U)) continue;
    if (t === 'MBBS') return PASSING_WORDS.test(U) && !CONFER_WORDS.test(U) ? { t: 'MBBS passing', why: why + ' + passing / internship', conf: 'high' } : { t: 'MBBS degree', why, conf: 'high' };
    if (t === 'PG degree' && PASSING_WORDS.test(U) && !CONFER_WORDS.test(U) && !/DIPLOMATE|CONVOCATION/.test(U)) return { t: 'PG passing', why: why + ' + passing / marks', conf: 'medium' };
    return { t, why, conf: lines >= 3 ? 'high' : 'medium' };
  }
  if (lines < 2) return { t: 'Unlabelled image / scan', why: 'almost no readable text — choose the type by looking at the page', conf: 'low' };
  return { t: 'Other', why: 'no known certificate wording found — choose the type', conf: 'low' };
}
/* certificate number such as "No. NBE/CONV/2012/17/2253" — two pages with the same number are copies */
function certNo(text) { const m = String(text).toUpperCase().match(/\bNO\.?\s*:?\s*([A-Z0-9][A-Z0-9\/\-_ ]{3,30}\d)/); return m ? m[1].replace(/[^A-Z0-9]/g, '') : ''; }
function wordSet(text) { return new Set((String(text).toLowerCase().match(/[a-z0-9]{3,}/g) || [])); }
function similar(a, b) { if (!a.size || !b.size) return 0; let n = 0; a.forEach(x => { if (b.has(x)) n++; }); return n / (a.size + b.size - n); }

/* ---------- page count (cheap) and the banner in the viewer ---------- */
const PAGECOUNT = {};
async function pdfPageCount(v) {
  if (!v || !v.path || !/\.pdf$/i.test(v.path) || !REAL || location.protocol === 'file:') return null;
  if (v.path in PAGECOUNT) return PAGECOUNT[v.path];
  try { const r = await fetch('/api/pagecount', { method: 'POST', headers: { 'X-Path': encodeURIComponent(v.path) } }); const j = await r.json(); PAGECOUNT[v.path] = r.ok ? j.pages : null; }
  catch (e) { PAGECOUNT[v.path] = null; }
  return PAGECOUNT[v.path];
}
const _renderViewerBase = renderViewer;
renderViewer = function () {
  _renderViewerBase();
  const d = docById(VW.id); if (!d) return;
  const vs = vers(d, VW.t), v = VW.v != null ? vs.find(x => x.v === VW.v) : vs[vs.length - 1];
  if (!v || !can('upload_docs')) return;
  const at = { id: VW.id, t: VW.t, v: v.v };
  pdfPageCount(v).then(n => {
    if (!n || n < 2 || VW.id !== at.id || VW.t !== at.t) return;
    const meta = document.querySelector('#viewer .vmeta'); if (!meta || meta.querySelector('.splitnote')) return;
    const div = document.createElement('div');
    div.className = 'note splitnote mt ' + (n >= 4 ? 'warn' : '');
    div.innerHTML = `<b>This PDF has ${n} pages</b> — it may hold several certificates. Split it into one document per certificate, each filed under its own type and checked against the master.<div class="mt"><button class="btn sm pri" onclick="splitDialog('${d.id}','${esc(VW.t).replace(/'/g, '&#39;')}',${v.v})">✂ Split &amp; sort pages</button></div>`;
    const first = meta.querySelector('.row'); first ? first.after(div) : meta.prepend(div);
  });
};

/* ---------- the dialog ---------- */
let SPL = null;
async function splitDialog(id, t, vNo) {
  const d = docById(id), v = vers(d, t).find(x => x.v === vNo);
  if (!v || !v.path) return toast('Only files saved in the doctor\'s folder can be split');
  modal(`Split & sort — ${esc(v.name)}`, `<div class="empty" style="padding:30px"><b>Reading every page…</b>The first time this can take a few seconds per page.</div>`, [{ t: 'Cancel' }], { wide: true });
  let pg, tx;
  try {
    [pg, tx] = await Promise.all([
      fetch('/api/pages', { method: 'POST', headers: { 'X-Path': encodeURIComponent(v.path) } }).then(async r => { const j = await r.json(); if (!r.ok) throw new Error(j.error || 'could not open the PDF'); return j; }),
      docText(v).catch(() => ({ text: '' }))
    ]);
  } catch (e) { closeModal(); return toast('Split: ' + e.message); }
  const rawPages = String(tx.text || '').split(/\n-{4}\n/);
  const pages = [];
  for (let i = 0; i < pg.total; i++) {
    const raw = rawPages[i] || '', R = ocrReadable(raw)[0] || { good: [], poor: false }, readable = R.good.join('\n');
    const c = classifyPage(raw, readable), no = certNo(readable || raw), ws = wordSet(readable || raw);
    let dup = null;
    pages.forEach((p, j) => { if (dup == null && ((no && no === p.no) || similar(ws, p.ws) >= 0.6)) dup = j + 1; });
    pages.push({ n: i + 1, thumb: pg.thumbs[i], raw, readable, poor: R.poor, c, no, ws, dup, pick: dup ? 'skip' : c.t });
  }
  SPL = { id, t, v, pages };
  const opts = p => `<option value="skip" ${p.pick === 'skip' ? 'selected' : ''}>— Skip this page —</option>${p.n > 1 ? `<option value="join" ${p.pick === 'join' ? 'selected' : ''}>＋ Same document as page ${p.n - 1}</option>` : ''}${DOC_TYPES.filter(x => canUploadType(x)).map(x => `<option ${x === p.pick ? 'selected' : ''}>${esc(x)}</option>`).join('')}`;
  const body = `<div class="hint mb">${esc(d.name)} · ${pg.total} pages · the original file is kept as it is. Check the type suggested for each page, then split.</div>
    <div style="display:flex;flex-direction:column;gap:10px;max-height:62vh;overflow:auto;padding-right:4px">${pages.map(p => `
      <div class="card" style="display:grid;grid-template-columns:150px 1fr;gap:12px;padding:10px">
        <a href="${p.thumb}" target="_blank" title="Open a larger view"><img src="${p.thumb}" alt="Page ${p.n}" style="width:150px;border:1px solid var(--line);border-radius:6px;background:#fff"></a>
        <div style="min-width:0"><div class="row" style="gap:8px"><b>Page ${p.n}</b>${p.dup ? `<span class="badge b-warn">same certificate as page ${p.dup}</span>` : `<span class="badge ${p.c.conf === 'high' ? 'b-ok' : p.c.conf === 'medium' ? 'b-info' : 'b-warn'}">${p.c.conf === 'low' ? 'please choose' : 'suggested'}</span>`}${p.poor ? '<span class="badge b-grey" title="Decorative / Gothic / handwritten script — the reader could not read most of it">hard to read</span>' : ''}</div>
          <div class="field" style="margin:6px 0"><select data-page="${p.n}" onchange="SPL.pages[${p.n - 1}].pick=this.value;splitCount()">${opts(p)}</select></div>
          <div class="hint">${p.dup ? `Looks like a second copy of page ${p.dup}${p.no ? ' (same certificate no.)' : ''} — skipped unless you choose a type.` : esc(p.c.why)}</div>
          <div class="hint mono" style="margin-top:4px;white-space:pre-wrap;max-height:58px;overflow:hidden;font-size:11px">${esc(p.readable.split('\n').slice(0, 4).join('\n') || '(no readable text)')}</div></div>
      </div>`).join('')}</div>
    <div class="hint mt" id="splitCount"></div>`;
  modal(`Split & sort — ${esc(v.name)}`, body, [{ t: 'Cancel' }, { t: 'Split', pri: 1, fn: () => doSplit() }], { wide: true });
  splitCount();
}
function splitParts() {
  const parts = [];
  SPL.pages.forEach(p => {
    if (p.pick === 'skip') return;
    if (p.pick === 'join') { const last = parts[parts.length - 1]; if (last && last.pages[last.pages.length - 1] === p.n - 1) last.pages.push(p.n); return; }
    parts.push({ type: p.pick, pages: [p.n] });
  });
  return parts;
}
function splitCount() {
  const el = $('#splitCount'); if (!el || !SPL) return;
  const parts = splitParts(), skipped = SPL.pages.filter(p => p.pick === 'skip').length;
  el.innerHTML = parts.length ? `Will create <b>${parts.length}</b> document${parts.length === 1 ? '' : 's'}: ${parts.map(p => `${esc(p.type)} (p.${p.pages.join(', ')})`).join(' · ')}${skipped ? ` · ${skipped} page${skipped === 1 ? '' : 's'} skipped` : ''}` : '<span style="color:var(--bad)">Every page is skipped — nothing to split.</span>';
  const b = [...document.querySelectorAll('#mbox button')].find(x => x.textContent.startsWith('Split')); if (b) { b.disabled = !parts.length; b.textContent = parts.length ? `Split into ${parts.length} document${parts.length === 1 ? '' : 's'}` : 'Split'; }
}
async function doSplit() {
  const { id, t, v } = SPL, d = docById(id), parts = splitParts();
  if (!parts.length) return false;
  const bad = parts.find(p => !canUploadType(p.type)); if (bad) { toast('You cannot file documents as ' + bad.type); return false; }
  const btn = [...document.querySelectorAll('#mbox .ft button')].pop(); if (btn) btn.textContent = 'Splitting… (a few seconds per page)';
  let j;
  try {
    const r = await fetch('/api/split', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: v.path, folder: d.folder, doctorId: d.id, user: me().username, parts }) });
    j = await r.json(); if (!r.ok || !j.ok) throw new Error(j.error || 'split failed');
  } catch (e) { toast('Split: ' + e.message); splitCount(); return false; }
  const made = [];
  j.files.forEach(f => {
    const m = S.files[d.id] || (S.files[d.id] = {}), arr = m[f.type] || (m[f.type] = []);
    const nv = (arr.length ? Math.max(...arr.map(x => x.v)) : 0) + 1;
    const ver = { v: nv, name: f.name, size: f.size, mime: 'application/pdf', sha: f.sha, by: me().username, at: f.at, key: null, path: f.path, sample: false, expiry: null, remark: `Split from ${v.name}, page ${f.pages.join(', ')}`, split: { from: v.path, pages: f.pages } };
    arr.push(ver);
    const was = d.docs[f.type]; d.docs[f.type] = true;
    log('SPLIT', d.drCode || d.id, f.type, was ? 'v' + (nv - 1) : 'not attached', `v${nv} · page ${f.pages.join(', ')} of ${v.name}`, 'Split & sort from ' + t);
    made.push({ type: f.type, ver });
  });
  const skipped = SPL.pages.filter(p => p.pick === 'skip').map(p => p.n);
  log('SPLIT-SOURCE', d.drCode || d.id, t, '', `${v.name} split into ${made.length} document${made.length === 1 ? '' : 's'}${skipped.length ? ' · skipped page ' + skipped.join(', ') : ''}`, 'Original file kept unchanged');
  save(); rerender();
  if (btn) btn.textContent = `${made.length} created — checking them against the master…`;
  // check every new document against the master fields it proves
  const res = [];
  for (const m of made) {
    if (!DOC_FIELDS[m.type]) { res.push({ ...m, s: null }); continue; }
    try { res.push({ ...m, s: await autoVerify(d.id, m.type, m.ver, true) }); } catch (e) { res.push({ ...m, err: e.message }); }
  }
  rerender(); if ($('#viewer').classList.contains('open')) renderViewer();
  splitResult(d, res, skipped);
  return false;   // keep the result dialog open
}
function splitResult(d, res, skipped) {
  const row = r => {
    const s = r.s, fs = (DOC_FIELDS[r.type] || []).filter(k => COL[k]), empty = fs.filter(k => d[k] == null || d[k] === '');
    const st = r.err ? `<span class="badge b-bad">could not read: ${esc(r.err)}</span>`
      : !s ? '<span class="hint">no master fields to check for this type</span>'
      : s.unreadable ? '<span class="badge b-warn">no text could be read — check by eye</span>'
      : `${s.match ? `<span class="badge b-ok">${s.match} match</span>` : ''}${s.mismatch ? `<span class="badge b-bad">${s.mismatch} differ</span>` : ''}${s.notfound ? `<span class="badge b-warn">${s.notfound} not found</span>` : ''}${s.nameOnDoc === false ? '<span class="badge b-bad">name not on document</span>' : s.nameOnDoc === null ? '<span class="badge b-grey">name not checked</span>' : ''}`;
    return `<tr><td><b>${esc(r.type)}</b><div class="hint">v${r.ver.v} · page ${r.ver.split.pages.join(', ')}</div></td><td>${st}${empty.length ? `<div class="hint">Not yet in the master: ${empty.map(k => esc(COL[k].label)).join(', ')}</div>` : ''}</td>
      <td style="white-space:nowrap"><button class="btn sm pri" onclick="closeModal();openViewer('${d.id}',DOC_TYPES[${DOC_TYPES.indexOf(r.type)}])">Open</button></td></tr>`;
  };
  modal('Split done — documents filed and checked', `<div class="hint mb">${esc(d.name)} · each new document is filed as the latest version of its type; the original file is unchanged${skipped.length ? ` · skipped page ${skipped.join(', ')}` : ''}.</div>
    <table><thead><tr><th>Document</th><th>Checked against the master</th><th></th></tr></thead><tbody>${res.map(row).join('')}</tbody></table>
    <div class="hint mt">Auto-check results never mark a value verified on their own — open each document to confirm (✓ Matches) or to enter values that are not yet in the master.</div>`, [{ t: 'Close', pri: 1 }], { wide: true });
}
