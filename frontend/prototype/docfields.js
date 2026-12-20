/* ---------- New master columns filled from documents (suggestions from tools/extract_doc_fields.py) ----------
   Every value is DERIVED by reading a document on this PC. It is raised as an approval request that names the
   document and the text read; nothing changes in the master until a checker approves it. */
const DOCREAD_MAKER = 'Document reader';
const DOCREAD_KEYS = ['mmcWebCheck', 'mmcValid', 'aadhaar', 'indemInsurer', 'indemPolicy', 'indemFrom', 'indemTo', 'indemSum', 'regCouncil', 'regDate', 'pgRegNo', 'ugUniversity', 'pgUniversity'];

function docReadTodo() {
  // documents read on this PC + the MMC website check (tools/mmc_check.py); website values may replace older ones
  const items = ((window.DOC_SUGGEST && DOC_SUGGEST.items) || []).concat((window.MMC_WEB && MMC_WEB.items) || []);
  const busy = new Set(S.approvals.filter(a => a.status === 'Pending').flatMap(a => (a.changes || []).map(c => a.docId + '|' + c.key)));
  const by = {};
  items.forEach(s => {
    const d = docById(s.id);
    if (!d || d.rec === 'Rejected' || !COL[s.key]) return;
    const cur = d[s.key];
    if (!s.override && cur != null && cur !== '') return;       // documents fill only empty columns
    if (s.override && String(cur == null ? '' : cur) === String(s.val)) return;
    if (busy.has(d.id + '|' + s.key)) return;
    const g = d.id + '|' + (s.doc === 'MMC website' ? 'web' : 'doc');
    (by[g] = by[g] || { d, web: s.doc === 'MMC website', list: [] }).list.push(s);
  });
  return Object.values(by);
}

function docReadFill() {
  if (!can('edit_master') && !can('approve')) return toast('Your role cannot raise changes');
  const todo = docReadTodo(), n = todo.reduce((t, x) => t + x.list.length, 0);
  if (!n) return toast('Nothing new to fill from documents');
  modal(`Fill new columns from documents — ${n} value${n === 1 ? '' : 's'} for ${todo.length} doctor${todo.length === 1 ? '' : 's'}`,
    `<div class="note mb">Values were <b>read from the doctors' documents on this PC</b> (OCR) and are marked <b>derived</b>. Each doctor gets one approval request naming the document and the text read. Only empty columns are filled. Check against the document before approving.</div>
    <div class="tbl-wrap" style="max-height:46vh"><table><thead><tr><th>Doctor</th><th>Column</th><th>Value read</th><th>From document</th></tr></thead><tbody>
    ${todo.flatMap(x => x.list.map(s => `<tr><td>${esc(x.d.name)}</td><td>${esc(COL[s.key].label)}</td><td class="mono">${esc(showVal(s.key, s.val, true))}</td><td class="small">${esc(s.doc)}<div class="hint">${esc(s.file)}</div></td></tr>`)).join('')}
    </tbody></table></div>`,
    [{ t: 'Cancel' }, { t: 'Send for approval', pri: 1, fn: () => {
      todo.forEach(({ d, list, web }) => {
        const changes = list.map(s => ({ key: s.key, old: d[s.key] == null || d[s.key] === '' ? null : d[s.key], neu: COL[s.key].type === 'num' ? Number(s.val) : s.val }));
        const reason = (web ? 'Derived from the Maharashtra Medical Council public Doctor Search (only the registration number was sent) — check before approving:\n'
          : 'Derived by reading documents (not typed by a person) — check before approving:\n') +
          list.map(s => `• ${COL[s.key].label}: ${s.key === 'aadhaar' ? maskId('aadhaar', s.val) : s.val} — ${s.doc} "${s.file}": "${s.ev}"`).join('\n') + `\n· run by ${me().username}`;
        const a = { id: nextCr(), kind: 'edit', title: web ? 'MMC website check (derived)' : 'New columns filled from documents (derived)', docId: d.id, by: DOCREAD_MAKER, at: stamp(), reason, status: 'Pending', changes, src: 'docread' };
        S.approvals.unshift(a);
        log('REQUEST', d.drCode || d.id, changes.map(c => COL[c.key].label).join(', '), '', a.id + ' sent for approval', 'Derived from documents');
      });
      save(); rerender(); toast(`${todo.length} request${todo.length === 1 ? '' : 's'} sent to Approvals`);
    } }], { wide: true });
}

/* checker: review the document-derived requests together; each approval is logged on its own */
function docReadReview() {
  const list = S.approvals.filter(a => a.status === 'Pending' && a.src === 'docread');
  if (!list.length) return toast('No document-derived updates waiting');
  if (!can('approve')) return toast('Your role cannot approve');
  modal(`Review ${list.length} updates read from documents`, `<div class="note mb">Tick the values that match the document (🗎 opens it). Unticked rows stay pending. Values are derived by OCR — check dates and amounts carefully.</div>
    <label class="row mb" style="gap:6px"><input type="checkbox" onchange="document.querySelectorAll('#mbox [data-ap]').forEach(c => c.checked = this.checked)"> Select all</label>
    <div class="tbl-wrap" style="max-height:46vh"><table><thead><tr><th></th><th>Ref</th><th>Doctor</th><th>Change</th><th></th></tr></thead><tbody>${list.map(a => { const d = docById(a.docId);
      return `<tr><td><input type="checkbox" data-ap="${a.id}"></td><td class="mono">${a.id}</td><td>${esc(d ? d.name : '')}</td><td>${a.changes.map(c => `<div><b>${esc(COL[c.key].label)}</b>: ${esc(showVal(c.key, c.neu, true))}</div>`).join('')}<div class="hint">${esc(a.reason.split('\n').slice(1, -1).map(l => l.replace(/^• [^:]+: [^—]+— /, '')).join(' · ')).slice(0, 220)}</div></td>
        <td>${d ? `<button class="btn sm" onclick="openViewer('${d.id}','${esc(DOC_FOR_KEY(a.changes[0].key))}')">🗎</button>` : ''}</td></tr>`; }).join('')}</tbody></table></div>
    <div class="field mt"><label>Comment * (goes to the change log of each approval)</label><input name="c" placeholder="e.g. Checked against the indemnity policy / certificate"></div>`,
    [{ t: 'Cancel' }, { t: 'Approve ticked', pri: 1, fn: box => {
      const c = box.querySelector('[name=c]').value.trim(); if (!c) { fieldErr(box, 'c', 'Please add a comment'); return false; }
      const ids = [...box.querySelectorAll('[data-ap]:checked')].map(x => x.dataset.ap); if (!ids.length) { toast('Nothing ticked'); return false; }
      let n = 0;
      ids.forEach(id => { const a = S.approvals.find(x => x.id === id); if (!a || a.status !== 'Pending' || a.by === me().username) return;
        a.status = 'Approved'; a.decidedBy = me().username; a.decidedAt = stamp(); a.comment = c; applyApproval(a);
        const d = docById(a.docId); if (d) { d.src = d.src || {}; a.changes.forEach(ch => d.src[ch.key] = (/MMC website/.test(a.title) ? 'derived from MMC website' : 'derived from document') + ' (approved ' + a.id + ')'); }
        log('APPROVED', a.docId ? (docById(a.docId).drCode || a.docId) : '', a.id + ' ' + a.title, '', 'Approved', c); n++; });
      save(); rerender(); toast(`${n} update${n === 1 ? '' : 's'} approved — logged`);
    } }], { wide: true });
}
const DOC_FOR_KEY = k => (Object.entries(DOC_FIELDS).find(([t, fs]) => fs.includes(k) && t !== 'Education certificates (combined)') || ['Other'])[0];

const _apViewDR = VIEWS.approvals;
VIEWS.approvals = function () {
  _apViewDR.apply(this, arguments);
  const pend = S.approvals.filter(a => a.status === 'Pending' && a.src === 'docread').length, n = docReadTodo().reduce((t, x) => t + x.list.length, 0);
  if (!n && !pend) return;
  const bar = document.createElement('div'); bar.className = 'row mb'; bar.style.gap = '8px';
  bar.innerHTML = `${n && can('edit_master') ? `<button class="btn" onclick="docReadFill()">📄 Fill new columns from documents (${n})</button>` : ''}${pend && can('approve') ? `<button class="btn pri" onclick="docReadReview()">☑ Review updates read from documents (${pend})</button>` : ''}`;
  const note = document.querySelector('#view .note'); if (note && bar.innerHTML) note.after(bar);
};
