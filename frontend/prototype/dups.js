/* ---------- Duplicate doctors: find, compare, merge (maker-checker), undo ----------
   A merge keeps ONE record (the "retained" code) and retires the other:
   - every field that is empty in the retained record but filled in the duplicate is copied across;
   - where both have different values the user picks which to keep (default: the retained one);
   - uploads, folder files, month-wise status, verifications and codes move to the retained record;
   - the duplicate is not deleted: it is marked "Merged" (hidden from all lists) and can be restored with Undo.
   Every merge needs a second person's approval and every copied value is written to the change log. */

const isEmpty = v => v == null || v === '' || (typeof v === 'string' && v.includes('•'));   // a masked account no. counts as missing
const nameKey = n => String(n || '').toLowerCase().replace(/^dr\.?\s*/, '').replace(/[^a-z ]/g, ' ').split(/\s+/).filter(w => w.length > 1);
const MERGE_FIELDS = () => COLS.filter(c => !c.key.startsWith('doc:') && c.key !== 'pay' && c.key !== 'name' && c.key !== 'remarks');
const pairKey = (a, b) => [a, b].sort().join('|');
const filledCount = d => MERGE_FIELDS().filter(c => !isEmpty(d[c.key])).length;
const fileCount = d => Object.values(S.files[d.id] || {}).reduce((s, vs) => s + vs.filter(v => !v.deleted && !v.sample).length, 0);

/* reasons, strongest first */
const DUP_WHY = {
  drCode: ['Same Dr Code', 'b-bad', 3], pan: ['Same PAN', 'b-bad', 3], bank: ['Same bank account', 'b-bad', 3], aadhaar: ['Same Aadhaar', 'b-bad', 3],
  gl: ['Same Sun Code', 'b-warn', 2], mmcNo: ['Same MMC no.', 'b-warn', 2], folder: ['Folder marked as possible duplicate', 'b-warn', 2],
  name: ['Same name', 'b-info', 1], firstlast: ['Same first + last name', 'b-grey', 1]
};
function findDupPairs() {
  const docs = L(), pairs = {}, not = new Set(S.notDup || []);
  const add = (a, b, why) => { if (a.id === b.id) return; const k = pairKey(a.id, b.id); if (not.has(k)) return; (pairs[k] = pairs[k] || { a: a.id < b.id ? a : b, b: a.id < b.id ? b : a, why: new Set() }).why.add(why); };
  const group = (keyFn, why) => { const m = {}; docs.forEach(d => { const k = keyFn(d); if (k) (m[k] = m[k] || []).push(d); }); Object.values(m).forEach(g => { if (g.length > 1 && g.length < 6) for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) add(g[i], g[j], why); }); };
  const norm = x => String(x || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  group(d => norm(d.drCode), 'drCode');
  // PAN / bank / Aadhaar arrive masked: the server sends a keyed fingerprint (_mh) so equal numbers still match
  const fp = (d, k) => (d._mh || {})[k] || (!isMaskedVal(d[k]) ? norm(d[k]) : '');
  group(d => (d._mh || {}).pan || (RE.pan.test(d.pan || '') ? d.pan : ''), 'pan');
  group(d => !isEmpty(d.bank) && ((d._mh || {}).bank || String(d.bank).length >= 9) ? fp(d, 'bank') : '', 'bank');
  group(d => (d._mh || {}).aadhaar || (norm(d.aadhaar).length === 12 ? norm(d.aadhaar) : ''), 'aadhaar');
  group(d => norm(d.gl), 'gl');
  group(d => norm(d.mmcNo).length >= 4 ? norm(d.mmcNo) : '', 'mmcNo');
  group(d => nameKey(d.name).join(' '), 'name');
  group(d => { const w = nameKey(d.name); return w.length >= 2 ? w[0] + ' ' + w[w.length - 1] : ''; }, 'firstlast');
  const byFolder = {}; docs.forEach(d => { if (d.folder) byFolder[d.folder.toLowerCase()] = d; });
  docs.forEach(d => { if (d.dup) String(d.dup).split(/;\s*/).forEach(f => { const o = byFolder[f.toLowerCase().trim()] || docs.find(x => x.id === f.trim()); if (o) add(d, o, 'folder'); }); });
  return Object.values(pairs).map(p => {
    const why = [...p.why].sort((x, y) => DUP_WHY[y][2] - DUP_WHY[x][2]);
    if (why.includes('name') && why.includes('firstlast')) why.splice(why.indexOf('firstlast'), 1);
    // a shared first+last name alone, with different codes / PAN, is usually two different doctors: list it as "weak"
    const strength = Math.max(...why.map(w => DUP_WHY[w][2]));
    const conflict = ['drCode', 'pan'].some(k => !isEmpty(p.a[k]) && !isEmpty(p.b[k]) && norm(p.a[k]) !== norm(p.b[k]));
    return { ...p, why, strength, conflict };
  }).sort((x, y) => y.strength - x.strength || x.a.name.localeCompare(y.a.name));
}
/* which record to keep: the one with a Dr Code, then more filled fields, then more files */
function suggestKeep(a, b) {
  const sc = d => (d.drCode ? 1000 : 0) + (d.folder ? 100 : 0) + filledCount(d) * 2 + Math.min(fileCount(d), 50);
  return sc(a) >= sc(b) ? [a, b] : [b, a];
}

let dupQ = '', dupLvl = 'strong';
VIEWS.dups = () => {
  const all = findDupPairs(), merges = (S.merges || []).filter(m => !m.undone), pend = pendingApprovals().filter(a => a.kind === 'merge');
  const pendKeys = new Set(pend.map(a => pairKey(a.keep, a.dup)));
  const lv = { strong: p => p.strength >= 3, medium: p => p.strength === 2, weak: p => p.strength === 1, all: () => true };
  const q = dupQ.toLowerCase();
  const list = all.filter(lv[dupLvl]).filter(p => !q || (p.a.name + ' ' + p.b.name + ' ' + (p.a.drCode || '') + ' ' + (p.b.drCode || '')).toLowerCase().includes(q));
  const cnt = k => all.filter(lv[k]).length;
  $('#view').innerHTML = `<div class="grid g4 mb">
    ${kpi('Likely duplicates', cnt('strong'), 'same Dr Code, PAN, Aadhaar or bank account', cnt('strong') ? 'bad' : 'ok', "dupLvl='strong';VIEWS.dups()")}
    ${kpi('Possible duplicates', cnt('medium'), 'same Sun Code / MMC no. / similar folder', cnt('medium') ? 'warn' : '', "dupLvl='medium';VIEWS.dups()")}
    ${kpi('Same name only', cnt('weak'), 'often two different doctors — check', '', "dupLvl='weak';VIEWS.dups()")}
    ${kpi('Merged', merges.length, pend.length + ' waiting for approval', '', "document.getElementById('mhist').scrollIntoView()")}</div>
  <div class="card"><div class="hd"><h3>Duplicate doctors</h3><span class="sub">compare, choose the code to keep, merge — the duplicate's missing information is carried into the retained code</span></div>
  <div class="note mb">How it works: open <b>Compare & merge</b>, choose which record to <b>retain</b>. Any field that is empty in the retained record but filled in the duplicate is copied across automatically; where both are filled but different you choose. Documents, folder files, month-wise status and verifications move to the retained record. The duplicate is then hidden (not deleted) and the merge can be undone. A second person approves every merge.</div>
  <div class="row mb"><div class="chips">${[['strong', 'Likely'], ['medium', 'Possible'], ['weak', 'Same name only'], ['all', 'All']].map(([k, l]) => `<span class="chip ${dupLvl === k ? 'on' : ''}" onclick="dupLvl='${k}';VIEWS.dups()">${l} (${cnt(k)})</span>`).join('')}</div>
    <input placeholder="Search name or Dr Code…" value="${esc(dupQ)}" onchange="dupQ=this.value;VIEWS.dups()" style="width:240px;padding:6px 9px;border:1px solid var(--line-2);border-radius:7px"></div>
  ${list.length ? `<div class="tbl-wrap"><table class="dup-t"><thead><tr><th>Doctor A</th><th>Doctor B</th><th>Why they look the same</th><th>Filled fields A / B</th><th>Files A / B</th><th></th></tr></thead><tbody>
  ${list.slice(0, 300).map(p => { const pk = pairKey(p.a.id, p.b.id);
    const cell = d => `<a href="#" onclick="openDoc('${d.id}');return false"><b>${esc(d.name)}</b></a><div class="mono mute">${esc(d.drCode || 'no Dr Code')} · ${d.id}</div><div class="hint">${esc(d.spec || '')}${d.folder ? '' : ' · no folder'}</div>`;
    return `<tr><td>${cell(p.a)}</td><td>${cell(p.b)}</td><td>${p.why.map(w => `<span class="badge ${DUP_WHY[w][1]}">${DUP_WHY[w][0]}</span>`).join(' ')}${p.conflict ? '<div class="hint" style="color:var(--bad)">Different Dr Code or PAN — make sure it is the same person</div>' : ''}</td>
      <td>${filledCount(p.a)} / ${filledCount(p.b)}</td><td>${fileCount(p.a)} / ${fileCount(p.b)}</td>
      <td class="dup-act">${pendKeys.has(pk) ? '<span class="badge b-info">waiting for approval</span>' : can('edit_master') ? `<button class="btn sm pri" onclick="mergeDialog('${p.a.id}','${p.b.id}')">⇆ Compare & merge</button> <button class="btn sm ghost" onclick="notDuplicate('${p.a.id}','${p.b.id}')">Not a duplicate</button>` : '<span class="hint">view only</span>'}</td></tr>`; }).join('')}</tbody></table></div>${list.length > 300 ? `<div class="hint mt">Showing 300 of ${list.length} — search to narrow down.</div>` : ''}` : emptyState('No duplicates in this list', 'Pick another level above.')}</div>
  <div class="card mt" id="mhist"><div class="hd"><h3>Merge history</h3><span class="sub">retained ← removed duplicate</span></div>
  ${(S.merges || []).length ? `<table class="dup-t"><thead><tr><th>When</th><th>Retained</th><th>Removed duplicate</th><th>Fields filled</th><th>Moved</th><th>By / approved by</th><th></th></tr></thead><tbody>
  ${[...S.merges].reverse().map(m => { const k = docById(m.keep), d = docById(m.dup); return `<tr style="${m.undone ? 'opacity:.5' : ''}"><td class="mono">${esc(m.at)}</td>
    <td>${k ? `<a href="#" onclick="openDoc('${k.id}');return false">${esc(k.name)}</a>` : m.keep} <span class="mono mute">${esc(m.keepCode || '')}</span></td>
    <td>${esc(m.dupName)} <span class="mono mute">${esc(m.dupCode || '')} · ${m.dup}</span></td>
    <td class="wrap small">${m.fills.length ? m.fills.map(f => esc((COL[f.key] || {}).label || f.key)).join(', ') : '—'}</td>
    <td class="small">${m.moved.length} upload(s)${m.monthly.length ? ', ' + m.monthly.length + ' month(s)' : ''}${d && d.folder ? ', folder files' : ''}</td>
    <td class="small">${esc(m.by)} / ${esc(m.approvedBy || '')}</td>
    <td>${m.undone ? `<span class="badge b-grey">undone ${esc(m.undoneAt || '')}</span>` : can('approve') ? `<button class="btn sm ghost" onclick="undoMerge('${m.id}')">↶ Undo</button>` : ''}</td></tr>`; }).join('')}</tbody></table>` : emptyState('No merges yet', 'Merged duplicates are listed here and can be undone.')}</div>`;
};

function notDuplicate(a, b) {
  const A = docById(a), B = docById(b);
  modal('Not a duplicate?', `<div class="note mb"><b>${esc(A.name)}</b> (${esc(A.drCode || A.id)}) and <b>${esc(B.name)}</b> (${esc(B.drCode || B.id)}) will no longer be suggested as duplicates.</div><div class="field"><label>Reason *</label><input name="r" placeholder="e.g. different doctors — different PAN and MMC"></div>`,
    [{ t: 'Cancel' }, { t: 'Confirm', pri: 1, fn: box => { const r = box.querySelector('[name=r]').value.trim(); if (!r) { fieldErr(box, 'r', 'Please give a reason'); return false; }
      (S.notDup = S.notDup || []).push(pairKey(a, b)); log('NOT-DUPLICATE', A.drCode || A.id, 'Duplicate check', B.drCode || B.id, 'Not the same doctor', r); save(); VIEWS.dups(); toast('Marked as different doctors'); } }]);
}

/* compare dialog */
let MG = null;
function mergeDialog(a, b) {
  const [keep, dup] = suggestKeep(docById(a), docById(b));
  MG = { keep: keep.id, dup: dup.id, pick: {} };
  drawMerge();
}
function mergePlan() {
  const keep = docById(MG.keep), dup = docById(MG.dup), rows = [];
  MERGE_FIELDS().forEach(c => {
    const kv = keep[c.key], dv = dup[c.key], ke = isEmpty(kv), de = isEmpty(dv);
    if (de && ke) return;
    const same = !ke && !de && String(kv).trim().toLowerCase() === String(dv).trim().toLowerCase();
    const state = de ? 'keep-only' : ke ? 'fill' : same ? 'same' : 'differ';
    const take = state === 'fill' ? MG.pick[c.key] !== 'keep' : state === 'differ' ? MG.pick[c.key] === 'dup' : false;
    rows.push({ c, kv, dv, state, take });
  });
  return { keep, dup, rows };
}
function drawMerge() {
  const { keep, dup, rows } = mergePlan(), fills = rows.filter(r => r.take), diff = rows.filter(r => r.state === 'differ');
  const show = (k, v) => isEmpty(v) ? '<span class="mute">—</span>' : esc(showVal(k, v, true));
  const head = (d, role) => `<div class="card" style="padding:10px 12px;${role === 'keep' ? 'border-color:var(--ok);background:#f0fdf4' : 'border-color:#fecaca;background:#fef2f2'}"><div class="hint">${role === 'keep' ? 'RETAIN (this code stays)' : 'REMOVE (merged into the retained record)'}</div>
    <b>${esc(d.name)}</b><div class="mono">${esc(d.drCode || 'no Dr Code')} · ${d.id}</div><div class="hint">${esc(d.spec || '')} · ${filledCount(d)} fields · ${fileCount(d)} files${d.folder ? '' : ' · no folder'}</div></div>`;
  const ups = Object.values(S.files[dup.id] || {}).flat().filter(v => !v.folder && !v.sample && !v.deleted).length;
  const ff = Object.values(S.files[dup.id] || {}).flat().filter(v => v.folder).length;
  const nm = x => String(x || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const clash = [['drCode', 'Dr Codes'], ['pan', 'PANs'], ['mmcNo', 'MMC numbers'], ['dob', 'dates of birth']].filter(([k]) => !isEmpty(keep[k]) && !isEmpty(dup[k]) && nm(keep[k]) !== nm(dup[k])).map(x => x[1]).join(', ');
  const mon = Object.keys(S.monthly[dup.id] || {}).filter(ym => !(S.monthly[keep.id] || {})[ym]).length;
  modal('Compare & merge duplicate doctors', `
    <div class="grid g2 mb" style="gap:10px;align-items:stretch">${head(keep, 'keep')}${head(dup, 'dup')}</div>
    <div class="row mb"><button class="btn sm" onclick="MG={keep:MG.dup,dup:MG.keep,pick:{}};drawMerge()">⇄ Swap — retain the other record</button><span class="sp"></span>
      <span class="badge b-ok">${fills.length} field(s) will be filled from the duplicate</span>${diff.length ? ` <span class="badge b-warn">${diff.length} different — choose</span>` : ''}</div>
    <div class="tbl-wrap" style="max-height:46vh"><table><thead><tr><th>Field</th><th>Retained</th><th>Duplicate</th><th>Result in retained record</th></tr></thead><tbody>
    ${rows.map(r => `<tr style="${r.state === 'same' || r.state === 'keep-only' ? 'opacity:.6' : ''}"><td>${r.c.label}${SENSITIVE.includes(r.c.key) ? ' <span class="tag sens">controlled</span>' : ''}</td>
      <td class="mono wrap small">${show(r.c.key, r.kv)}</td><td class="mono wrap small">${show(r.c.key, r.dv)}</td>
      <td>${r.state === 'fill' ? `<label class="small"><input type="checkbox" ${r.take ? 'checked' : ''} onchange="MG.pick['${r.c.key}']=this.checked?'dup':'keep';drawMerge()"> <b style="color:var(--ok)">fill from duplicate</b></label>`
        : r.state === 'differ' ? `<select onchange="MG.pick['${r.c.key}']=this.value;drawMerge()" style="padding:3px 6px;border:1px solid var(--line-2);border-radius:6px"><option value="keep" ${r.take ? '' : 'selected'}>keep retained value</option><option value="dup" ${r.take ? 'selected' : ''}>use duplicate's value</option></select>`
        : r.state === 'same' ? '<span class="hint">same</span>' : '<span class="hint">keep</span>'}</td></tr>`).join('')}</tbody></table></div>
    <div class="note mt">Also moves to the retained record: <b>${ups}</b> uploaded document(s), <b>${ff}</b> file(s) from the duplicate's folder, <b>${mon}</b> month(s) of status, and verifications of the copied values.
    ${dup.drCode && keep.drCode && dup.drCode !== keep.drCode ? `<br>The duplicate's Dr Code <b>${esc(dup.drCode)}</b> is kept in the retained record as an <b>old code</b> for HIS look-ups.` : ''}</div>
    ${clash ? `<div class="note warn mt"><b>⚠ These records have different ${esc(clash)}.</b> Records that share a PAN / bank account / Sun Code can be <b>different doctors paid through one account</b> (a group or company). Merging them would copy one doctor's DOB, MMC and contacts into the other.
      <label style="display:block;margin-top:6px"><input type="checkbox" name="same"> I have checked the documents — this is the same doctor</label></div>` : ''}
    <div class="field mt"><label>Reason *</label><input name="mr" placeholder="e.g. same PAN and MMC — created twice"></div>`,
    [{ t: 'Cancel' }, { t: 'Send merge for approval', pri: 1, fn: box => {
      const r = box.querySelector('[name=mr]').value.trim(); if (!r) { fieldErr(box, 'mr', 'Please give a reason'); return false; }
      if (clash && !box.querySelector('[name=same]').checked) { toast('Tick the confirmation that this is the same doctor — or use "Not a duplicate"'); return false; }
      const plan = mergePlan();
      const a = { id: nextCr(), kind: 'merge', title: `Merge duplicate ${dup.name} (${dup.drCode || dup.id}) into ${keep.drCode || keep.id}`, docId: keep.id, keep: keep.id, dup: dup.id,
        take: plan.rows.filter(x => x.take).map(x => x.c.key), reason: r, by: me().username, at: stamp(), status: 'Pending' };
      S.approvals.unshift(a);
      log('MERGE-REQUEST', keep.drCode || keep.id, 'Merge duplicate', dup.drCode || dup.id, keep.drCode || keep.id, a.id + ' · ' + r);
      save(); rerender(); toast(`${a.id} sent to the checker — merge happens after approval`);
    } }], { wide: true });
}

/* applied on approval */
function applyMerge(a) {
  const keep = docById(a.keep), dup = docById(a.dup);
  if (!keep || !dup || dup.rec === 'Merged') return toast('Merge skipped — one of the records is no longer active');
  const kc = keep.drCode || keep.id, m = { id: 'MG-' + Date.now().toString(36), keep: keep.id, dup: dup.id, keepCode: keep.drCode, dupCode: dup.drCode, dupName: dup.name, approval: a.id,
    by: a.by, approvedBy: me().username, at: stamp(), fills: [], moved: [], monthly: [], dupRec: dup.rec };
  keep.src = keep.src || {};
  a.take.forEach(k => {
    const old = keep[k], neu = dup[k];
    if (isEmpty(neu)) return;
    setVal(keep, k, neu);
    m.fills.push({ key: k, old: old ?? null, neu, src: keep.src[k] || null });
    keep.src[k] = 'duplicate ' + (dup.drCode || dup.id);
    if (dup.dv && dup.dv[k] && String(dup.dv[k].val) === String(neu)) { keep.dv = keep.dv || {}; keep.dv[k] = { ...dup.dv[k], note: (dup.dv[k].note || '') + ' (verified on ' + dup.id + ')' }; }
    if (dup.verify && dup.verify[k] && dup.verify[k].value === neu) { keep.verify = keep.verify || {}; keep.verify[k] = dup.verify[k]; }
    log('MERGE-FILL', kc, (COL[k] || {}).label || k, showVal(k, old), showVal(k, neu), `From duplicate ${dup.drCode || dup.id} · ${a.id}`);
  });
  // uploads made in the app
  Object.entries(S.files[dup.id] || {}).forEach(([t, vs]) => vs.filter(v => !v.folder).forEach(v => {
    const arr = ((S.files[keep.id] = S.files[keep.id] || {})[t] = (S.files[keep.id][t] || []));
    arr.push({ ...v, v: (arr.length ? Math.max(...arr.map(x => x.v)) : 0) + 1, remark: [v.remark, 'from duplicate ' + (dup.drCode || dup.id)].filter(Boolean).join(' · ') });
    m.moved.push({ t, key: v.key || null, path: v.path || null, name: v.name });
  }));
  Object.keys(S.files[dup.id] || {}).forEach(t => S.files[dup.id][t] = S.files[dup.id][t].filter(v => v.folder));
  // month-wise status
  Object.entries(S.monthly[dup.id] || {}).forEach(([ym, r]) => { const mk = S.monthly[keep.id] = S.monthly[keep.id] || {}; if (!mk[ym]) { mk[ym] = { ...r, r: (r.r || '') + ' (from duplicate)' }; m.monthly.push(ym); } });
  if (dup.drCode && dup.drCode !== keep.drCode) { keep.oldCodes = [...new Set([...(keep.oldCodes || []), dup.drCode])]; }
  keep.remarks = [keep.remarks, `Merged duplicate ${dup.name} (${dup.drCode || dup.id}) on ${TODAY}`].filter(Boolean).join(' · ');
  dup.rec = 'Merged'; dup.mergedInto = keep.id;
  (S.merges = S.merges || []).push(m);
  attachFolderFiles();
  log('MERGE', kc, 'Duplicate removed', `${dup.name} (${dup.drCode || dup.id})`, `merged into ${keep.drCode || keep.id} · ${m.fills.length} field(s) filled, ${m.moved.length} upload(s) moved`, 'Approved ' + a.id);
}

function undoMerge(id) {
  const m = S.merges.find(x => x.id === id), keep = docById(m.keep), dup = docById(m.dup);
  modal('Undo merge', `<div class="note mb">Restores <b>${esc(m.dupName)}</b> (${esc(m.dupCode || m.dup)}) as a separate doctor, moves its documents back and clears the ${m.fills.length} field(s) that were filled from it (only where the value has not been changed since).</div><div class="field"><label>Reason *</label><input name="r"></div>`,
    [{ t: 'Cancel' }, { t: 'Undo merge', dan: 1, fn: box => { const r = box.querySelector('[name=r]').value.trim(); if (!r) { fieldErr(box, 'r', 'Please give a reason'); return false; }
      const kc = keep.drCode || keep.id;
      m.fills.forEach(f => { if (String(keep[f.key]) === String(f.neu)) { setVal(keep, f.key, f.old); if (f.src) keep.src[f.key] = f.src; else delete keep.src[f.key]; log('MERGE-UNDO', kc, (COL[f.key] || {}).label || f.key, showVal(f.key, f.neu), showVal(f.key, f.old), r); } });
      m.moved.forEach(mv => { const arr = (S.files[keep.id] || {})[mv.t] || []; const i = arr.findIndex(v => !v.folder && (v.key || null) === mv.key && (v.path || null) === mv.path); if (i >= 0) { const [v] = arr.splice(i, 1); ((S.files[dup.id] = S.files[dup.id] || {})[mv.t] = S.files[dup.id][mv.t] || []).push(v); } });
      m.monthly.forEach(ym => { if (S.monthly[keep.id]) delete S.monthly[keep.id][ym]; });
      if (m.dupCode && keep.oldCodes) keep.oldCodes = keep.oldCodes.filter(c => c !== m.dupCode);
      dup.rec = m.dupRec || 'Active'; delete dup.mergedInto; m.undone = true; m.undoneAt = stamp(); m.undoneBy = me().username;
      attachFolderFiles();
      log('MERGE-UNDONE', kc, 'Duplicate restored', 'merged', `${m.dupName} (${m.dupCode || m.dup}) restored`, r);
      save(); rerender(); toast('Merge undone'); } }]);
}
