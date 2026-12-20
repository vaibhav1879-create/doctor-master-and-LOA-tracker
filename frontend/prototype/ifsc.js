/* ---------- Bank name and branch address from the IFSC code ----------
   window.IFSC_DATA (ifsc_data.js) is built by tools/ifsc_lookup.py from the RBI IFSC list (ifsc.razorpay.com; only the
   bank codes were sent). Bank fields are controlled: every change is raised as an approval request with the
   "IFSC directory" as maker, and applies only when a Finance Controller / Admin approves it (maker-checker). */
const IFSC_MAKER = 'IFSC directory';
const ifscRec = c => (window.IFSC_DATA || {})[String(c || '').toUpperCase().replace(/\s/g, '')];
const bankKey = s => String(s || '').toUpperCase().replace(/\b(THE|LTD|LIMITED|CO|OPERATIVE|CO-OPERATIVE)\b/g, '').replace(/[^A-Z]/g, '');
/* same bank written differently? (SBI = State Bank of India, BOB = Bank of Baroda, AXIX BANK = Axis Bank) */
function sameBank(a, b) {
  const words = s => String(s || '').toUpperCase().replace(/&/g, ' ').replace(/[^A-Z ]/g, ' ').split(/\s+/).filter(w => w && !['THE', 'LTD', 'LIMITED'].includes(w));
  const core = s => words(s).filter(w => w !== 'BANK').join('');
  const inits = s => { const w = words(s); return [w, w.filter(x => x !== 'OF'), w.filter(x => x !== 'BANK'), w.filter(x => x !== 'OF' && x !== 'BANK')].map(x => x.map(y => y[0]).join('')); };
  const lev = (x, y) => { const m = Array.from({ length: x.length + 1 }, (_, i) => [i]); for (let j = 1; j <= y.length; j++) m[0][j] = j; for (let i = 1; i <= x.length; i++) for (let j = 1; j <= y.length; j++) m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1)); return m[x.length][y.length]; };
  const ca = core(a), cb = core(b); if (!ca || !cb) return true;
  if (ca === cb || ca.includes(cb.slice(0, 4)) || cb.includes(ca.slice(0, 4))) return true;
  if (inits(a).includes(cb) || inits(b).includes(ca)) return true;
  return 1 - lev(ca, cb) / Math.max(ca.length, cb.length) >= 0.6;
}
const MERGED = { ORBC: 'Oriental Bank of Commerce, merged into Punjab National Bank', UTBI: 'United Bank of India, merged into Punjab National Bank', CORP: 'Corporation Bank, merged into Union Bank of India', ANDB: 'Andhra Bank, merged into Union Bank of India', BKDN: 'Dena Bank, merged into Bank of Baroda', VIJB: 'Vijaya Bank, merged into Bank of Baroda', SYNB: 'Syndicate Bank, merged into Canara Bank', ALLA: 'Allahabad Bank, merged into Indian Bank' };
function ifscAddr(r) {
  const tc = s => String(s || '').trim().replace(/\s+/g, ' ');
  let a = tc(r.ADDRESS), b = tc(r.BRANCH);
  if (b && !a.toUpperCase().startsWith(b.toUpperCase())) a = b + ' — ' + a;
  [r.CITY, r.STATE].map(tc).filter(Boolean).forEach(x => { if (!a.toUpperCase().includes(x.toUpperCase())) a += ', ' + x; });
  return a.replace(/,\s*,/g, ',');
}
function ifscProposal(d) {
  if (!d.ifsc) return null;
  const r = ifscRec(d.ifsc); if (!r) return { d, missing: 'not looked up yet' };
  if (!r.found) { const m = MERGED[String(d.ifsc).toUpperCase().slice(0, 4)]; return { d, missing: m ? 'old code of ' + m + ' — ask the doctor for the new IFSC (cancelled cheque)' : 'not in the RBI IFSC list (closed branch or mistyped code) — check the cancelled cheque' }; }
  const changes = [], addr = ifscAddr(r);
  if (bankKey(r.BANK) !== bankKey(d.bankName)) changes.push({ key: 'bankName', old: d.bankName ?? null, neu: r.BANK });
  if (String(d.bankAddr || '') !== addr) changes.push({ key: 'bankAddr', old: d.bankAddr ?? null, neu: addr });
  const pend = S.approvals.some(a => a.status === 'Pending' && a.docId === d.id && (a.changes || []).some(c => ['bankName', 'bankAddr'].includes(c.key)));
  const otherBank = !!d.bankName && !sameBank(d.bankName, r.BANK);
  return { d, r, changes, pend, otherBank };
}

/* step 1: preview, step 2: raise the requests */
function ifscFillAll() {
  if (!window.IFSC_DATA) return toast('IFSC directory not loaded — run tools\\ifsc_lookup.py');
  if (!can('edit_master')) return toast('Your role cannot change the master');
  const all = S.doctors.map(ifscProposal).filter(Boolean);
  const todo = all.filter(p => p.changes && p.changes.length && !p.pend), pend = all.filter(p => p.pend), same = all.filter(p => p.changes && !p.changes.length), miss = all.filter(p => p.missing);
  const row = p => `<tr><td>${esc(p.d.name)} <span class="mono mute">${esc(p.d.drCode || '')}</span></td><td class="mono">${esc(p.d.ifsc)}</td>
    <td>${p.changes.map(c => `<div><b>${esc(COL[c.key].label)}</b>: <span class="mute">${esc(c.old || '—')}</span> → ${esc(c.neu)}</div>`).join('')}${p.otherBank ? '<span class="badge b-warn">different bank from the one recorded — check the cancelled cheque</span>' : ''}</td></tr>`;
  modal('Bank name & branch address from IFSC', `<div class="note mb">From the RBI IFSC list (looked up by bank code only). Bank details are controlled fields: each change goes to <b>Approvals</b> as a request raised by "${IFSC_MAKER}" and applies only when a Finance Controller or Admin approves it.</div>
    <div class="row mb" style="gap:8px;flex-wrap:wrap"><span class="badge b-info">${todo.length} doctors to update</span><span class="badge b-ok">${same.length} already match</span>${pend.length ? `<span class="badge b-grey">${pend.length} already waiting for approval</span>` : ''}${miss.length ? `<span class="badge b-bad">${miss.length} IFSC not found</span>` : ''}<span class="badge b-warn">${todo.filter(p => p.otherBank).length} with a different bank</span></div>
    ${todo.length ? `<div class="tbl-wrap" style="max-height:44vh"><table><thead><tr><th>Doctor</th><th>IFSC</th><th>Proposed change</th></tr></thead><tbody>${todo.map(row).join('')}</tbody></table></div>` : ''}
    ${miss.length ? `<div class="sec">IFSC not found — correct the code from the cancelled cheque</div><div class="small">${miss.map(p => `${esc(p.d.name)} <span class="mono">${esc(p.d.ifsc)}</span> — ${esc(p.missing)}`).join('<br>')}</div>` : ''}`,
    [{ t: 'Cancel' }, ...(todo.length ? [{ t: `Send ${todo.length} for approval`, pri: 1, fn: () => { ifscRaise(todo, miss); } }] : [])], { wide: true });
}
function ifscRaise(todo, miss) {
  todo.forEach(p => {
    const d = p.d, r = p.r;
    const reason = `From the RBI IFSC list for ${d.ifsc}: ${r.BANK}, ${r.BRANCH} (ifsc.razorpay.com, checked ${r.checked}) · run by ${me().username}${p.otherBank ? ' · ⚠ recorded bank was "' + d.bankName + '" — check the cancelled cheque before approving' : ''}`;
    const a = { id: nextCr(), kind: 'edit', title: 'Bank name / branch address from IFSC', docId: d.id, by: IFSC_MAKER, at: stamp(), reason, status: 'Pending', changes: p.changes, src: 'ifsc' };
    S.approvals.unshift(a);
    log('REQUEST', d.drCode || d.id, p.changes.map(c => COL[c.key].label).join(', '), '', a.id + ' sent for approval', reason);
  });
  miss.forEach(p => log('IFSC-CHECK', p.d.drCode || p.d.id, COL.ifsc.label, p.d.ifsc, 'not found in the RBI IFSC list', 'Correct the code from the cancelled cheque'));
  save(); rerender();
  toast(`${todo.length} bank update${todo.length === 1 ? '' : 's'} sent to Approvals${miss.length ? ` · ${miss.length} IFSC not found (logged)` : ''}`);
}

/* checker: review the IFSC requests together - tick, one comment, each approval logged on its own */
function ifscReview() {
  const list = S.approvals.filter(a => a.status === 'Pending' && a.src === 'ifsc');
  if (!list.length) return toast('No IFSC updates waiting');
  if (!can('approve')) return toast('Your role cannot approve');
  modal(`Review ${list.length} bank updates from IFSC`, `<div class="note mb">Tick the changes that are correct. Rows marked <span class="badge b-warn">different bank</span> change the bank itself — check the cancelled cheque first. Unticked rows stay pending.</div>
    <label class="row mb" style="gap:6px"><input type="checkbox" checked onchange="document.querySelectorAll('#mbox [data-ap]').forEach(c => c.checked = this.checked)"> Select all</label>
    <div class="tbl-wrap" style="max-height:46vh"><table><thead><tr><th></th><th>Ref</th><th>Doctor</th><th>Change</th></tr></thead><tbody>${list.map(a => { const d = docById(a.docId), warn = /different|⚠/.test(a.reason);
      return `<tr><td><input type="checkbox" data-ap="${a.id}" ${warn ? '' : 'checked'}></td><td class="mono">${a.id}</td><td>${esc(d ? d.name : '')}<div class="mono mute">${esc(d ? d.ifsc : '')}</div></td><td>${a.changes.map(c => `<div><b>${esc(COL[c.key].label)}</b>: <span class="mute">${esc(c.old || '—')}</span> → ${esc(c.neu)}</div>`).join('')}${warn ? '<span class="badge b-warn">different bank — not ticked</span>' : ''}</td></tr>`; }).join('')}</tbody></table></div>
    <div class="field mt"><label>Comment * (goes to the change log of each approval)</label><input name="c" placeholder="e.g. Checked against the RBI IFSC list"></div>`,
    [{ t: 'Cancel' }, { t: 'Approve ticked', pri: 1, fn: box => {
      const c = box.querySelector('[name=c]').value.trim(); if (!c) { fieldErr(box, 'c', 'Please add a comment'); return false; }
      const ids = [...box.querySelectorAll('[data-ap]:checked')].map(x => x.dataset.ap); if (!ids.length) { toast('Nothing ticked'); return false; }
      ids.forEach(id => { const a = S.approvals.find(x => x.id === id); if (!a || a.status !== 'Pending' || a.by === me().username) return;
        a.status = 'Approved'; a.decidedBy = me().username; a.decidedAt = stamp(); a.comment = c; applyApproval(a);
        log('APPROVED', a.docId ? (docById(a.docId).drCode || a.docId) : '', a.id + ' ' + a.title, '', 'Approved', c); });
      save(); rerender(); toast(`${ids.length} bank update${ids.length === 1 ? '' : 's'} approved — logged`);
    } }], { wide: true });
}

/* buttons on the Approvals page */
const _apView = VIEWS.approvals;
VIEWS.approvals = function () {
  _apView();
  const n = S.approvals.filter(a => a.status === 'Pending' && a.src === 'ifsc').length;
  const bar = document.createElement('div'); bar.className = 'row mb'; bar.style.gap = '8px';
  bar.innerHTML = `${can('edit_master') ? '<button class="btn" onclick="ifscFillAll()">🏦 Fill bank name &amp; branch address from IFSC</button>' : ''}${n && can('approve') ? `<button class="btn pri" onclick="ifscReview()">Review ${n} IFSC update${n === 1 ? '' : 's'} together</button>` : ''}`;
  const note = document.querySelector('#view .note'); if (note && bar.innerHTML) note.after(bar);
};
