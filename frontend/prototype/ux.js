/* ===================================================================================
   User-experience upgrade (loaded after compliance.js; extends the screens without
   changing the rules). What it adds:
   1. Search by a FULL PAN / bank account / Aadhaar (the server compares keyed fingerprints)
      and an Overview card for PAN, bank and Aadhaar with one-click, logged full view.
   2. Home: "Your to-do" panel per role (count tiles, top items, animated numbers).
   3. Welcome tour per role (once per user; ▶ Tour button any time), plain-language help.
   4. Bulk approve / reject in Approvals (edit and monthly requests; checker rules still apply),
      Undo for a direct save (60 seconds; logged, never deletes the log), ← → to move between doctors.
   5. Look and feel: gradient header, lifting cards, focus rings, smooth page change, labels for icon buttons.
   Nothing here changes who may approve, what is masked, or what is logged.
   =================================================================================== */

/* ---------- 5. look and feel (CSS is added here so all of it lives in one file) ---------- */
(function uxStyles() {
  const css = `
  .hello{background:linear-gradient(120deg,#0b3c5d 0%,#00799e 60%,#00a3a6 100%);color:#fff;border-radius:16px;padding:18px 22px;box-shadow:0 12px 30px rgba(0,80,110,.22);position:relative;overflow:hidden}
  .hello:after{content:"";position:absolute;right:-40px;top:-40px;width:180px;height:180px;border-radius:50%;background:rgba(255,255,255,.08)}
  .hello h2{color:#fff;font-size:22px}
  .hello .sub{color:#d6f1f7}
  .hello .btn.pri{background:#fff;color:#0b3c5d;border-color:#fff;font-weight:650}
  .kpis .card,.grid > .card{transition:transform .18s ease,box-shadow .18s ease}
  .kpis .card:hover,.grid > .card:hover{transform:translateY(-2px);box-shadow:0 12px 26px rgba(11,60,93,.12)}
  button:focus-visible,a:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible,[tabindex]:focus-visible{outline:3px solid #7dd3fc;outline-offset:2px;border-radius:6px}
  .btn{transition:transform .08s ease,box-shadow .15s ease}
  .btn:hover{box-shadow:0 4px 12px rgba(11,60,93,.15)}
  .btn:active{transform:scale(.98)}
  .ux-fade{animation:uxFade .28s ease both}
  @keyframes uxFade{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
  .ux-todo .hd h3{font-size:16px}
  .ux-tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:12px}
  .ux-tile{border-radius:14px;padding:12px 14px;color:#fff;transition:transform .15s ease;box-shadow:0 6px 16px rgba(0,0,0,.12)}
  .ux-tile:hover{transform:translateY(-2px)}
  .ux-tile{cursor:pointer}
  .ux-hi{background:linear-gradient(135deg,#991b1b,#dc2626)}
  .ux-med{background:linear-gradient(135deg,#fde68a,#fbbf24);color:#422006}
  .ux-low{background:linear-gradient(135deg,#334155,#475569)}
  .ux-tile .l{font-weight:600}
  .gsearch{flex:1 1 160px;min-width:140px;max-width:420px}
  .who select{max-width:150px}
  .ux-tile .n{font-size:26px;font-weight:750;line-height:1.1}
  .ux-tile .l{font-size:12px;opacity:.92}
  .ux-list{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:7px}
  .ux-list li{line-height:1.4}
  .ux-owners{display:flex;gap:10px;flex-wrap:wrap;margin:4px 0 10px}
  .dup-t{width:100%;table-layout:auto}
  .dup-t th,.dup-t td{vertical-align:top;white-space:normal}
  .dup-t th{min-width:0}
  .dup-t td.dup-act{white-space:normal;min-width:170px}
  .dup-t td.dup-act .btn{display:inline-flex;margin:2px 4px 2px 0}
  .ux-glance-row{display:grid;grid-template-columns:repeat(5,1fr);gap:10px;margin-bottom:12px}
  .ux-glance-k{text-align:left;border:1px solid var(--line-2);background:#fff;border-radius:12px;padding:10px 12px;cursor:pointer;display:flex;flex-direction:column;gap:2px}
  .ux-glance-k:hover{border-color:var(--brand);box-shadow:0 4px 12px rgba(11,60,93,.1)}
  .ux-glance-k b{font-size:22px;color:var(--navy)}
  .ux-glance-k span{font-size:12px;color:var(--mute)}
  .ux-glance-k.bad{border-color:#fca5a5;background:#fff7f7}
  .ux-glance-k.warn{border-color:#fcd34d;background:#fffbeb}
  .ux-glance-t{width:100%;border-collapse:collapse}
  .ux-glance-t th{font-size:12px;color:var(--mute);text-align:left;padding:6px 8px;border-bottom:1px solid var(--line)}
  .ux-glance-t td{padding:8px;border-bottom:1px solid var(--line)}
  @media (max-width:1100px){.ux-glance-row{grid-template-columns:repeat(2,1fr)}}
  .ux-owner{display:flex;align-items:center;gap:8px;border:1px solid var(--line-2);background:#fff;border-radius:12px;padding:8px 12px;cursor:pointer}
  .ux-owner:hover{border-color:var(--brand)}
  .ux-owner b{font-size:16px}
  .ux-owner .hint{margin:0}
  .ux-todo .sec{margin:12px 0 6px}
  .ux-idrow{margin-bottom:12px}
  .ux-idrow dt{color:var(--mute)}
  .ux-bulk{display:flex;align-items:center;gap:10px;padding:10px 12px;background:var(--teal-l);border:1px solid #bfe3ee;border-radius:12px;margin:10px 0;flex-wrap:wrap}
  .ux-bulk .btn:disabled{opacity:.45;cursor:not-allowed}
  .ux-undo{position:fixed;left:50%;bottom:26px;transform:translateX(-50%);background:#0b3c5d;color:#fff;padding:10px 12px 10px 16px;border-radius:14px;box-shadow:0 14px 34px rgba(0,0,0,.28);display:flex;gap:14px;align-items:center;z-index:300;animation:uxIn .25s ease both}
  .ux-undo button{background:#fff;color:#0b3c5d;border:0;border-radius:9px;padding:7px 12px;font-weight:650}
  @keyframes uxIn{from{opacity:0;transform:translate(-50%,12px)}to{opacity:1;transform:translate(-50%,0)}}
  .ux-step{display:flex;gap:14px;align-items:flex-start;margin-bottom:12px}
  .ux-step p{margin:0;font-size:15px;line-height:1.5}
  .ux-dot{flex:0 0 42px;height:42px;border-radius:50%;background:linear-gradient(135deg,#00799e,#00a3a6);color:#fff;display:grid;place-items:center;font-weight:750;font-size:18px;box-shadow:0 6px 14px rgba(0,121,158,.35)}
  .ux-bar{display:flex;gap:6px}
  .ux-bar i{flex:1;height:6px;border-radius:4px;background:var(--line)}
  .ux-bar i.on{background:linear-gradient(90deg,#00799e,#00a3a6)}
  @media (prefers-reduced-motion: reduce){*{animation:none!important;transition:none!important}}
  `;
  const st = document.createElement('style');
  st.id = 'ux-style';
  st.textContent = css;
  document.head.appendChild(st);
})();

/* ---------- 1a. search by a full PAN / bank account / Aadhaar ---------- */
const uxFullIdKind = q => /^[A-Za-z]{5}\d{4}[A-Za-z]$/.test(q) || /^\d{9,18}$/.test(q) || /^[2-9]\d{3}\s?\d{4}\s?\d{4}$/.test(q);
let UX_LAST = { q: null, busy: false, fps: null };   // only the last search is kept, and only its fingerprints
async function uxLookup(q) {
  const r = await fetch('/api/lookup', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-User': encodeURIComponent((me() || {}).username || '') }, body: JSON.stringify({ v: q }) });
  return r.ok ? r.json() : {};
}
const _filteredMaster = filteredMaster;
filteredMaster = function () {
  const base = _filteredMaster();
  const q = (mState.q || '').trim();
  if (!uxFullIdKind(q)) return base;
  if (UX_LAST.q !== q) {
    UX_LAST = { q, busy: true, fps: null };
    uxLookup(q).then(fps => { if (UX_LAST.q === q) { UX_LAST = { q, busy: false, fps }; if (cur === 'master') rerender(); } })
      .catch(() => { if (UX_LAST.q === q) UX_LAST = { q, busy: false, fps: {} }; });
  }
  if (!UX_LAST.fps) return base;
  const hit = d => d._mh && Object.entries(UX_LAST.fps).some(([f, fp]) => d._mh[f] === fp || (f === 'pan' && d._mh.payeePan === fp));
  const seen = new Set(base.map(d => d.id));
  return [...base, ...L().filter(d => !seen.has(d.id) && hit(d))];   // text matches first, then full-number matches
};

/* ---------- 1b. Overview: PAN, bank and Aadhaar with one-click full view ---------- */
function uxIdCard(d) {
  const row = (k, label) => {
    if (!d[k]) return `<dt>${label}</dt><dd class="mute">not recorded</dd>`;
    const full = fullFor(d, k);
    return `<dt>${label}</dt><dd class="mono">${full ? esc(full) : esc(maskId(k, d[k]))}</dd>`;
  };
  const action = sensOn()
    ? `<span class="badge b-ok">Full view open</span> <span class="hint">${Math.max(0, Math.ceil((SENS.until - Date.now()) / 60000))} min left · logged</span>`
    : canSeeSensitive() ? `<button class="btn sm" onclick="sensReveal()">👁 Show full values</button> <span class="hint">needs a reason · logged</span>`
    : `<span class="hint">Your role sees masked values only</span>`;
  return `<div class="card bd ux-idrow"><div class="row" style="margin-bottom:6px"><b>Identity &amp; payment numbers</b><span class="sp"></span>${action}</div>
    <dl class="kv" style="margin:0">${row('pan', 'PAN')}${row('bank', 'Bank account')}${row('aadhaar', 'Aadhaar')}</dl></div>`;
}
const _ovTab = DTABS.Overview;
DTABS.Overview = d => uxIdCard(d) + uxConsentCard(d) + _ovTab(d);

/* ---------- 2. home: "Your to-do" for the signed-in role ---------- */
function uxTodo() {
  const list = myIssues();
  if (!list.length) return '';
  const rank = { high: 0, med: 1, low: 2 };
  const byRank = (a, b) => rank[a.sev] - rank[b.sev];
  const n = s => list.filter(i => i.sev === s).length;
  // LOA and registration items: contracts and registrations to act on (MMC expiry / within 60 days, indemnity, LOA ending)
  const isDue = i => i.kind === 'loa' || /^M-MMC|^M-INDEXP/.test(i.code || '');
  const due = list.filter(isDue).sort(byRank);
  const dueLabel = i => i.kind === 'loa' ? 'LOA' : i.code.startsWith('M-INDEXP') ? 'Indemnity' : 'MMC';
  const top = list.filter(i => !isDue(i)).sort(byRank).slice(0, 5);
  // Breakdown by owner (only owners who have items for this user)
  const owners = Object.keys(OWNERS).map(o => ({ o, total: list.filter(i => i.owner === o).length, high: list.filter(i => i.owner === o && i.sev === 'high').length })).filter(x => x.total);
  const row = i => `<li><a href="#" onclick="openDoc('${i.d.id}','Overview');return false"><b>${esc(i.d.name)}</b></a> — ${esc(i.text)} <span class="badge ${SEV[i.sev][1]}">${SEV[i.sev][0]}</span></li>`;
  return `<div class="card ux-todo" style="margin-bottom:14px"><div class="hd"><h3>Your to-do · ${list.length.toLocaleString('en-IN')} open</h3><span class="sp"></span>
      <button class="btn sm" onclick="go('work')">Open My Work →</button></div><div class="bd">
    <div class="ux-tiles">
      <div class="ux-tile ux-hi" role="button" tabindex="0" onclick="go('nc',{sev:'high'})" onkeydown="if(event.key==='Enter')go('nc',{sev:'high'})" aria-label="${n('high')} high priority items, open list"><div class="n" data-count="${n('high')}">${n('high')}</div><div class="l">High priority</div></div>
      <div class="ux-tile ux-med" role="button" tabindex="0" onclick="go('nc',{sev:'med'})" onkeydown="if(event.key==='Enter')go('nc',{sev:'med'})" aria-label="${n('med')} medium items, open list"><div class="n" data-count="${n('med')}">${n('med')}</div><div class="l">Medium</div></div>
      <div class="ux-tile ux-low" role="button" tabindex="0" onclick="go('nc',{sev:'low'})" onkeydown="if(event.key==='Enter')go('nc',{sev:'low'})" aria-label="${n('low')} low items, open list"><div class="n" data-count="${n('low')}">${n('low')}</div><div class="l">Low</div></div>
    </div>
    <div class="ux-owners">${owners.map(x => `<button class="ux-owner" onclick="go('nc',{owner:'${x.o}'})"><span class="badge ${OWNER_BADGE[x.o]}">${OWNERS[x.o]}</span><b>${x.total.toLocaleString('en-IN')}</b><span class="hint">${x.high.toLocaleString('en-IN')} high</span></button>`).join('')}</div>
    ${due.length ? `<div class="sec">LOA and registration · ${due.length.toLocaleString('en-IN')}</div><ol class="ux-list">${due.slice(0, 5).map(i => `<li><span class="badge b-bad">${dueLabel(i)}</span> <a href="#" onclick="openDoc('${i.d.id}','Overview');return false"><b>${esc(i.d.name)}</b></a> — ${esc(i.text)}</li>`).join('')}</ol>${due.length > 5 ? `<div class="hint mt">+ ${due.length - 5} more in Legal Compliance</div>` : ''}` : ''}
    <div class="sec">Top items</div>
    <ol class="ux-list">${top.map(row).join('')}</ol>
    ${list.length > top.length ? `<div class="hint mt">+ ${(list.length - top.length).toLocaleString('en-IN')} more in My Work</div>` : ''}
  </div></div>`;
}
function uxCountUp() {
  document.querySelectorAll('[data-count]').forEach(el => {
    const to = +el.dataset.count, t0 = performance.now();
    const step = t => { const k = Math.min(1, (t - t0) / 650); el.textContent = Math.round(to * (1 - Math.pow(1 - k, 3))).toLocaleString('en-IN'); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
}
const _home = VIEWS.home;
/* At a glance: one panel with the whole picture. Each number appears once; the blocks it replaces are removed below. */
function uxGlance() {
  const docs = L(), iss = openIssues(), mine = myIssues(), appr = pendingApprovals().length;
  const hi = iss.filter(i => i.sev === 'high').length;
  const isLR = i => i.kind === 'loa' || /^M-MMC|^M-INDEXP/.test(i.code || '');
  const lr = iss.filter(isLR).length;
  const rows = Object.keys(OWNERS).map(o => ({ o, open: iss.filter(i => i.owner === o).length, high: iss.filter(i => i.owner === o && i.sev === 'high').length, mine: mine.filter(i => i.owner === o).length })).filter(r => r.open);
  const kpi = (n, l, click, tone) => `<button class="ux-glance-k ${tone || ''}" onclick="${click}"><b data-count="${n}">${Number(n).toLocaleString('en-IN')}</b><span>${l}</span></button>`;
  return `<div class="card ux-glance" style="margin-bottom:14px"><div class="hd"><h3>At a glance</h3><span class="sp"></span><span class="hint">every number here opens its list</span></div><div class="bd">
    <div class="ux-glance-row">
      ${kpi(docs.length, 'doctors', "go('master')")}
      ${kpi(iss.length, 'open items · ' + hi.toLocaleString('en-IN') + ' High', "go('nc')", hi ? 'bad' : '')}
      ${kpi(appr, 'approvals waiting', "go('approvals')", appr ? 'warn' : '')}
      ${kpi(lr, 'LOA & registration to act on', "go('nc',{owner:'med'})", lr ? 'warn' : '')}
      ${kpi(mine.length, 'waiting for you', "go('work')", '')}
    </div>
    <table class="ux-glance-t"><thead><tr><th>Area</th><th style="text-align:right">Open</th><th style="text-align:right">High</th><th style="text-align:right">Waiting for you</th><th></th></tr></thead><tbody>
      ${rows.map(r => `<tr><td><span class="badge ${OWNER_BADGE[r.o]}">${OWNERS[r.o]}</span></td><td style="text-align:right"><b>${r.open.toLocaleString('en-IN')}</b></td><td style="text-align:right">${r.high.toLocaleString('en-IN')}</td><td style="text-align:right">${r.mine.toLocaleString('en-IN')}</td><td><button class="btn sm" onclick="go('nc',{owner:'${r.o}'})">Open →</button></td></tr>`).join('')}
    </tbody></table></div></div>`;
}
VIEWS.home = function () {
  _home();
  const t = uxTodo();
  // 1) remove blocks that repeat the at-a-glance numbers
  const view = $('#view');
  view.querySelectorAll('.hello .btn.pri').forEach(b => b.remove());
  view.querySelectorAll('.card').forEach(c => {
    const h = c.querySelector('.hd h3');
    if (h && /^Open non-compliances$/.test(h.textContent.trim())) c.remove();
  });
  // the 'medical · HR items open' line in Needs attention repeats the glance table
  view.querySelectorAll('.bd > *').forEach(x => { if (/HR items open|without a CV/.test(x.textContent)) x.remove(); });
  if (t) {
    // 2) the to-do panel keeps the list (LOA items and top items); its tiles and owner buttons are in the glance table now
    view.insertAdjacentHTML('afterbegin', t);
    view.querySelectorAll('.ux-todo .ux-tiles, .ux-todo .ux-owners').forEach(x => x.remove());
  }
  // the glance panel shows for every role, including Viewer (who has no to-do items)
  view.insertAdjacentHTML('afterbegin', uxGlance());
  uxCountUp();
};

/* ---------- 3. welcome tour, once per user; ▶ Tour any time ---------- */
const UX_TOUR = {
  'Admin': ['Home shows the whole hospital. Use the ▦ Dashboard and Legal Compliance to check the rules.', 'Users & Roles: add people, set roles. Changes to users are logged.', 'Press 👁 Show full values only when you need a number, and always give a reason.'],
  'Finance Controller': ['Start with Your to-do on the home page: High priority items first.', 'Approvals: check each request, then approve or reject with a comment. You cannot approve what you raised.', 'Full PAN, Aadhaar or bank number needed? Press 👁 at the top and give a reason. It is logged.'],
  'Preparer': ['Your to-do lists what is missing for your queue. Click a name to open the doctor.', 'Fill the field, give a reason when correcting a value, then Save. Controlled values go to the Finance Controller.', 'Undo appears for 60 seconds after a save, so a slip is easy to fix.'],
  'HR Head': ['Your to-do lists HR items: contacts, resumes, certificates and DPDP notices.', 'Use ← → in a doctor\u2019s window to move to the next doctor.', 'Legal Compliance tracks DPDP notices and data-principal requests.'],
  'Medical Head': ['Your to-do lists registration items: MMC renewals and indemnity cover.', 'Open a doctor, check the Verify tab against the document, then mark it verified.', 'Expiry warnings for MMC and indemnity appear on the Legal Compliance page.'],
  'Data Entry Operator': ['Your to-do lists items you can fill in. Click a name to open the doctor.', 'Upload documents in Templates & Upload; they are checked automatically.', 'Ask the Preparer if a value looks wrong. Do not guess.'],
  'Viewer': ['Use Doctor Master to find a doctor, and the Dashboard for the overview.', 'Search by name, code or part of a number. Full numbers are masked for your role.', 'Help (❓) at the top explains each page.']
};
function uxTour(force) {
  const u = me(); if (!u) return;
  const key = 'dms-tour-' + u.username;
  if (!force && localStorage.getItem(key)) return;
  localStorage.setItem(key, '1');
  const steps = UX_TOUR[u.role] || UX_TOUR.Viewer; let i = 0;
  const draw = () => modal(`Welcome, ${esc(u.name.split(' ')[0])} · ${i + 1} of ${steps.length}`,
    `<div class="ux-step"><div class="ux-dot">${i + 1}</div><p>${esc(steps[i])}</p></div><div class="ux-bar">${steps.map((_, k) => `<i class="${k <= i ? 'on' : ''}"></i>`).join('')}</div>`,
    [{ t: 'Skip' }, i < steps.length - 1
      ? { t: 'Next →', pri: 1, fn: () => { i++; draw(); return false; } }
      : { t: 'Done', pri: 1 }]);
  draw();
}
const _sensBar = sensBar;
sensBar = function () {
  _sensBar();
  const el = document.getElementById('pagetools'); if (!el) return;
  if (!el.querySelector('.ux-tour-btn')) el.insertAdjacentHTML('afterbegin', `<button class="btn sm ux-tour-btn" onclick="uxTour(true)" title="A short tour for your role">▶ Tour</button>`);
  el.querySelectorAll('button').forEach(b => {        // labels for icon-only buttons (screen readers)
    if (/👁/.test(b.textContent)) b.setAttribute('aria-label', sensOn() ? 'Hide full values' : 'Show full values (needs a reason, logged)');
    if (/❓/.test(b.textContent)) b.setAttribute('aria-label', 'Help for this page');
    if (/▶ Tour/.test(b.textContent)) b.setAttribute('aria-label', 'Start the tour');
  });
};

/* ---------- 4a. bulk approve / reject (checker rules unchanged: not your own request; comment required) ---------- */
const UX_BULK_KINDS = ['edit', 'monthly'];   // other kinds (new joinings, imports, rules) are decided one at a time
const uxEligible = a => a && a.status === 'Pending' && a.by !== me().username && UX_BULK_KINDS.includes(a.kind) && can('approve');
const _approvals = VIEWS.approvals;
VIEWS.approvals = function () {
  _approvals();
  if (apTab !== 'Pending' || !can('approve')) return;
  const table = document.querySelector('#view table'); if (!table) return;
  table.querySelector('thead tr').insertCell(0);
  table.querySelectorAll('tbody tr').forEach(tr => {
    const ref = (tr.cells[0] || {}).textContent.trim();
    const a = S.approvals.find(x => x.id === ref);
    const td = tr.insertCell(0);
    if (!a) return;
    const ok = uxEligible(a);
    td.innerHTML = ok ? `<input type="checkbox" class="ux-pick" data-id="${a.id}" aria-label="Select ${a.id}">`
      : `<span class="hint" title="${a.by === me().username ? 'You raised this request: another approver must decide it' : 'Decide this one individually: its kind is not in bulk'}">—</span>`;
  });
  const wrap = document.querySelector('#view .tbl-wrap') || table;
  wrap.insertAdjacentHTML('beforebegin', `<div class="ux-bulk"><label><input type="checkbox" id="uxAll"> Select all you may decide</label>
    <span class="hint" id="uxCount">0 selected</span><span class="sp"></span>
    <button class="btn" id="uxRej" disabled>Reject selected</button><button class="btn pri" id="uxOk" disabled>Approve selected</button></div>`);
  const refresh = () => {
    const n = document.querySelectorAll('#view .ux-pick:checked').length;
    document.getElementById('uxCount').textContent = n + ' selected';
    document.getElementById('uxOk').disabled = document.getElementById('uxRej').disabled = !n;
  };
  document.getElementById('uxAll').onchange = e => { document.querySelectorAll('#view .ux-pick').forEach(c => c.checked = e.target.checked); refresh(); };
  document.querySelectorAll('#view .ux-pick').forEach(c => c.onchange = refresh);
  document.getElementById('uxOk').onclick = () => uxBulk('Approved');
  document.getElementById('uxRej').onclick = () => uxBulk('Rejected');
};
function uxBulk(verdict) {
  const ids = [...document.querySelectorAll('#view .ux-pick:checked')].map(c => c.dataset.id);
  const picked = ids.map(id => S.approvals.find(a => a.id === id)).filter(uxEligible);
  if (!picked.length) return toast('Nothing you may decide is selected');
  const BATCH = 50, big = picked.length > 20;
  const groups = {};
  picked.forEach(a => { const k = a.title.replace(/\b[A-Z]{2,}\d*\b/g, '').trim(); groups[k] = (groups[k] || 0) + 1; });
  const groupRows = Object.entries(groups).map(([k, n]) => `<div><b>${n.toLocaleString('en-IN')}</b> × ${esc(k)}</div>`).join('');
  const sample = picked.slice(0, 5).map(a => `<div class="mono small">${esc(a.id)} · ${esc(a.title)}</div>`).join('');
  const verb = verdict === 'Approved' ? 'Approve' : 'Reject';
  modal(`${verb} requests — review first`, `
    <div class="note mb"><b>${picked.length.toLocaleString('en-IN')} selected</b>${groupRows}<div class="hint mt">First five:</div>${sample}</div>
    ${verdict === 'Approved' ? `<div class="field"><label>How many to ${verb.toLowerCase()} now (groups of ${BATCH})</label><input name="n" type="number" min="1" max="${picked.length}" value="${Math.min(picked.length, BATCH)}"><div class="hint">The rest stay pending for the next batch.</div></div>` : ''}
    ${big ? `<div class="field"><label>Type the number to confirm (${picked.length.toLocaleString('en-IN')} requests) *</label><input name="cnt" inputmode="numeric" placeholder="${picked.length}"></div>` : ''}
    <div class="field"><label>Comment * (the same comment goes to the change log for each one)</label><textarea name="c" rows="3"></textarea></div>`,
    [{ t: 'Cancel' }, { t: 'Confirm ' + verdict.toLowerCase(), pri: verdict === 'Approved', dan: verdict !== 'Approved', fn: box => {
      const c = box.querySelector('[name=c]').value.trim(); if (!c) { fieldErr(box, 'c', 'Please add a comment'); return false; }
      if (big && box.querySelector('[name=cnt]').value.trim() !== String(picked.length)) { fieldErr(box, 'cnt', `Type ${picked.length} to confirm`); return false; }
      let n = picked.length;
      if (verdict === 'Approved') { n = Math.max(1, Math.min(picked.length, +box.querySelector('[name=n]').value || BATCH)); }
      const list = picked.slice(0, n);
      const now = list.filter(a => a.status === 'Pending');   // re-check: someone may have decided one meanwhile
      now.forEach(a => {
        a.status = verdict; a.decidedBy = me().username; a.decidedAt = stamp(); a.comment = c;
        if (verdict === 'Approved') applyApproval(a);
        log(verdict.toUpperCase(), a.docId ? docById(a.docId).drCode : '', a.id + ' ' + a.title, '', verdict, c);
      });
      save(); rerender();
      uxConfirmSaved(now.length, verdict);
    } }]);
}
/* after a bulk decision: say how many the server actually stored, or that it failed */
function uxConfirmSaved(n, verdict) {
  const t0 = Date.now();
  const check = () => {
    if (SYNC.failed) return toast(`Not saved on the server: ${SYNC.failed}. Use Retry save at the top.`);
    if (SYNC.on && (!SYNC.lastSavedAt || Date.parse(SYNC.lastSavedAt) < t0)) {
      if (Date.now() - t0 > 15000) return toast(`${n} request${n === 1 ? '' : 's'} ${verdict.toLowerCase()} on screen — the server has not confirmed yet. Check the banner.`);
      return setTimeout(check, 500);
    }
    toast(`Server confirmed ${n.toLocaleString('en-IN')} request${n === 1 ? '' : 's'} ${verdict.toLowerCase()} — logged`);
  };
  setTimeout(check, 600);
}

/* ---------- 4b. undo for a direct save (60 seconds; the undo is itself logged) ---------- */
let UX_UNDO = null, UX_UNDO_T = null;
const _applyChanges = applyChanges;
applyChanges = function (d, changes, reason, via) {
  const direct = changes.filter(c => !SENSITIVE.includes(c.key) && !c.key.startsWith('doc:') && c.key !== 'pay').map(c => ({ key: c.key, was: d[c.key] ?? null, label: (COL[c.key] || {}).label || c.key }));
  _applyChanges(d, changes, reason, via);
  direct.forEach(i => i.now = d[i.key] ?? null);
  if (direct.length) uxShowUndo(d.id, direct);
};
function uxShowUndo(docId, items) {
  uxHideUndo();
  UX_UNDO = { docId, items };
  const el = document.createElement('div');
  el.className = 'ux-undo'; el.id = 'uxUndo'; el.setAttribute('role', 'status');
  el.innerHTML = `<span>Saved: ${items.map(i => esc(i.label)).join(', ')}</span><button>Undo</button>`;
  el.querySelector('button').onclick = uxDoUndo;
  document.body.appendChild(el);
  UX_UNDO_T = setTimeout(uxHideUndo, 60000);
}
function uxHideUndo() {
  const el = document.getElementById('uxUndo'); if (el) el.remove();
  clearTimeout(UX_UNDO_T); UX_UNDO = null;
}
function uxDoUndo() {
  if (!UX_UNDO) return;
  const d = docById(UX_UNDO.docId);
  if (!d) return uxHideUndo();
  const changed = UX_UNDO.items.filter(i => (d[i.key] ?? null) === i.now);   // only if nobody changed it since
  if (!changed.length) { uxHideUndo(); return toast('Nothing to undo: the value has changed since'); }
  changed.forEach(i => { const cur2 = d[i.key]; setVal(d, i.key, i.was); log('UNDO', d.drCode, i.label, showVal(i.key, cur2), showVal(i.key, i.was), 'Undo of the last save'); });
  save(); rerender(); uxHideUndo(); toast('Undone — logged');
}

/* ---------- 4c. arrow keys move between doctors while a doctor is open ---------- */
document.addEventListener('keydown', e => {
  if (!DR.id || !document.getElementById('drawer').classList.contains('open')) return;
  if (document.getElementById('modal').classList.contains('open') || document.getElementById('viewer').classList.contains('open')) return;
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  const list = (cur === 'master' ? filteredMaster() : L()).map(d => d.id);
  const i = list.indexOf(DR.id); if (i < 0) return;
  const j = i + (e.key === 'ArrowRight' ? 1 : -1);
  if (j < 0 || j >= list.length) return;
  e.preventDefault();
  if (DR.edit && !confirmLeave()) return;
  openDoc(list[j]);
});

/* ---------- 2b. master columns: each person keeps their own choice ---------- */
let UX_COLS_FOR = null;
const _master2 = VIEWS.master;
VIEWS.master = function (o = {}) {
  const key = 'dms-cols-' + ((me() || {}).username || '');
  if (UX_COLS_FOR !== key) {
    UX_COLS_FOR = key;
    try { const sv = JSON.parse(localStorage.getItem(key) || 'null'); if (sv && Array.isArray(sv.groups) && sv.groups.length) mState.groups = sv.groups.filter(g => COL_GROUPS[g]); } catch (e) { /* ignore a damaged saved choice */ }
  }
  _master2(o);
  try { localStorage.setItem(key, JSON.stringify({ groups: mState.groups })); } catch (e) { /* storage full or blocked: choice applies for this visit only */ }
};

/* ---------- 3b. shorter help for each page (the full text stays in the Help box's first sentence) ---------- */
Object.assign(HELP, {
  home: 'Your to-do list is at the top. Start with High priority. Click a name to open the doctor.',
  work: 'Items waiting for you. Approve or fix them here; click a name to open the doctor.',
  approvals: 'Changes to bank, PAN, codes, LOA or imports need a second person. You cannot approve your own request.',
  master: 'Every doctor, search by name, code or full PAN / account. Tick "Columns" groups to show more. Numbers are masked.',
  monthly: 'Each doctor\'s status per month. Changes are logged. LIVE without a valid LOA needs approval.',
  nc: 'Open items by owner. Add a note to show progress.',
  legal: 'Live status of your legal duties: consent notices, data-principal requests, incidents and retention.',
  audit: 'Who changed what and when. The log cannot be edited or deleted.'
});

/* ---------- 2c. tiles open Non-compliance filtered by severity ---------- */
const _nc = VIEWS.nc;
VIEWS.nc = function (o = {}) {
  if (o.sev !== undefined) nc.sev = o.sev;
  return _nc(o);
};

/* print: only the consent form */
(function () { const st = document.createElement('style'); st.textContent = '@media print{body.ux-printing *{visibility:hidden}body.ux-printing #mbox,body.ux-printing #mbox *{visibility:visible}body.ux-printing #mbox{position:absolute;left:0;top:0;width:100%;box-shadow:none;border:0}body.ux-printing #mbox .ft{display:none}}'; document.head.appendChild(st); })();

/* ---------- 5b. page change animation ---------- */
const _go3 = go;
go = function (k, o) {
  _go3(k, o);
  const v = document.getElementById('view');
  if (v) { v.classList.remove('ux-fade'); void v.offsetWidth; v.classList.add('ux-fade'); }
};


/* ---------- 6. PAN field: upload the PAN card and read the PAN from it ----------
   The card is saved to the doctor's folder like any upload, its text is read on this computer
   (same reader as Auto-verify), and the PAN found is put into the box for checking. The change
   is still a controlled field: it goes to Finance Controller approval. */
const _fixField = fixField;
fixField = function (id, key) {
  _fixField(id, key);
  if (key !== 'pan' || !REAL || location.protocol === 'file:' || !canUploadType('PAN card')) return;
  const bd = document.querySelector('#mbox .bd'); if (!bd) return;
  bd.insertAdjacentHTML('afterbegin', `<div class="ux-pan-up" style="border:1px dashed #7dd3fc;border-radius:12px;padding:10px 12px;margin-bottom:12px;background:#f0f9ff">
    <div class="row" style="gap:8px;flex-wrap:wrap"><b>Read the PAN from the card</b><span class="sp"></span>
      <input type="file" id="uxPanFile" accept=".pdf,.jpg,.jpeg,.png,.jfif" aria-label="PAN card file">
      <button class="btn pri sm" id="uxPanGo">⇪ Upload &amp; read PAN</button></div>
    <div class="hint mt" id="uxPanMsg">The card is saved in the doctor's folder. The PAN found on it is filled in below, for you to check against the card before you send it for approval.</div></div>`);
  document.getElementById('uxPanGo').onclick = () => uxReadPan(id);
};
async function uxReadPan(id) {
  const d = docById(id), msg = document.getElementById('uxPanMsg');
  const f = (document.getElementById('uxPanFile').files || [])[0];
  if (!d || !f) { msg.textContent = 'Choose the PAN card file first.'; msg.style.color = 'var(--bad)'; return; }
  const ext = (f.name.split('.').pop() || '').toLowerCase();
  if (!['pdf', 'jpg', 'jpeg', 'png', 'jfif'].includes(ext)) { msg.textContent = 'Use a PDF, JPG or PNG of the card.'; msg.style.color = 'var(--bad)'; return; }
  if (f.size === 0 || f.size > MAX_MB * 1048576) { msg.textContent = 'The file is empty or larger than ' + MAX_MB + ' MB.'; msg.style.color = 'var(--bad)'; return; }
  msg.textContent = 'Saving the card and reading it…'; msg.style.color = '';
  const srv = await serverUpload(d, 'PAN card', f, null, 'Uploaded from the PAN field');
  if (!srv) { msg.textContent = 'Could not save the card: the app server is not reachable. Nothing was changed.'; msg.style.color = 'var(--bad)'; return; }
  const sha = await sha256(f);
  const m = S.files[d.id] || (S.files[d.id] = {}), arr = m['PAN card'] || (m['PAN card'] = []);
  const v = (arr.length ? Math.max(...arr.map(x => x.v)) : 0) + 1, was = d.docs['PAN card'];
  arr.push({ v, name: f.name, size: f.size, mime: f.type || (typeof mimeOf === 'function' ? mimeOf(ext) : ''), sha, by: me().username, at: stamp(), key: null, path: srv.path, sample: false, expiry: null, remark: 'Uploaded from the PAN field' });
  if (!d.folder) { d.folder = srv.folder; d.noFolder = false; }
  d.docs['PAN card'] = true;
  log('UPLOAD', d.drCode || d.id, 'PAN card', was ? 'v' + (v - 1) : 'not attached', 'v' + v + ' · ' + f.name, 'Uploaded from the PAN field');
  save();
  let pans = [];
  try {
    const r = await fetch('/api/extract', { method: 'POST', headers: { 'X-Path': encodeURIComponent(srv.path) } });
    const j = await r.json(); if (r.ok && j.ok) pans = pansIn(prepText(j.text || ''));
  } catch (e) { pans = []; }
  const input = document.querySelector('#mbox [name=pan]');
  if (pans.length === 1 && input) {
    input.value = pans[0]; input.dispatchEvent(new Event('input', { bubbles: true }));
    const rs = document.querySelector('#mbox [name=__reason]'); if (rs && !rs.value.trim()) rs.value = 'Read from the uploaded PAN card ' + f.name;
    msg.innerHTML = '✓ PAN read from the card and filled in. <b>Check it against the card</b>, then send for approval.';
    msg.style.color = 'var(--ok)';
  } else {
    msg.textContent = (pans.length ? 'The card shows ' + pans.length + ' PAN numbers' : 'No PAN could be read from this card') + '. The card is saved; type the PAN from the card.';
    msg.style.color = 'var(--warn)';
  }
  toast('PAN card v' + v + ' saved for ' + d.name + ' — logged');
}


/* ---------- 7. DPDP privacy notice & consent form, filled from the doctor's record ----------
   Fills only what the app already holds. Personal numbers are masked. The grievance officer and
   the DPO contact are NOT in the app: they are left as a marked gap for Legal to complete before the
   form is given to any doctor. Recording a date changes only that date (HR Head / Admin), and is logged. */
const UX_NOTICE_VERSION = 'DPDP-NOTICE-v1';
const UX_PURPOSES = ['Engaging you as a visiting, fixed-term or locum doctor, and keeping your contract (letter of appointment) on file',
  'Paying your fees and deducting tax at source, which needs your PAN and bank account details',
  'Meeting legal and accreditation duties: medical council registration (MMC/NMC), indemnity cover, and hospital accreditation',
  'Contacting you about your roster, contract, documents and important notices'];
const UX_LAST4 = v => v ? '•••• ' + String(v).replace(/\s/g, '').slice(-4) : '';
function uxFormData(d) {
  const has = k => d[k] != null && d[k] !== '';
  const collected = [];
  if (has('name')) collected.push('Name and doctor code');
  if (has('spec')) collected.push('Speciality');
  if (has('email') || has('mobile')) collected.push('Contact details (email and mobile)');
  if (has('pan')) collected.push('PAN (shown masked)');
  if (has('bank')) collected.push('Bank account (shown masked)');
  if (has('mmcNo')) collected.push('Medical council registration number and validity');
  if (has('start') || has('end')) collected.push('Contract (LOA) start and end dates');
  if (has('qual') || has('ugDegree') || has('pgDegree')) collected.push('Qualifications and education documents');
  if (has('indemDate')) collected.push('Professional indemnity details');
  return { collected, gaps: [
    !d.email && 'Email address', !d.mobile && 'Mobile number', !d.pan && 'PAN', !d.bank && 'Bank account',
    'Grievance officer name and contact (Legal to fill in)', 'Data protection officer contact (Legal to fill in)' ].filter(Boolean) };
}
function uxConsentCard(d) {
  const notice = d.dpdpNotice ? fmt(d.dpdpNotice) : 'not given', consent = d.dpdpConsent ? fmt(d.dpdpConsent) : 'not recorded';
  const can1 = canEditField('dpdpNotice'), fd = uxFormData(d);
  return `<div class="card bd ux-idrow"><div class="row" style="margin-bottom:6px"><b>DPDP privacy notice &amp; consent</b><span class="sp"></span>
      <button class="btn sm" onclick="uxConsentForm('${d.id}')">📄 Open auto-filled form</button></div>
    <dl class="kv" style="margin:0"><dt>Notice given</dt><dd>${notice}</dd><dt>Consent recorded</dt><dd>${consent}</dd>
      <dt>Form gaps</dt><dd>${fd.gaps.length ? `<span class="badge b-warn">${fd.gaps.length} to complete</span>` : '<span class="badge b-ok">complete</span>'}</dd></dl>
    ${can1 ? '' : '<div class="hint mt">Only HR Head or Admin can record the notice or consent date.</div>'}</div>`;
}
function uxConsentForm(id) {
  const d = docById(id); if (!d) return;
  const fd = uxFormData(d), today = fmt(isoLocal(new Date()));
  const canRec = canEditField('dpdpNotice');
  const row = (k, v) => `<tr><th style="text-align:left;width:34%;padding:4px 8px">${k}</th><td style="padding:4px 8px">${v}</td></tr>`;
  modal('DPDP privacy notice & consent — ' + esc(fullName(d)), `
    <div id="uxForm" class="ux-form">
      <h3 style="margin:0 0 4px">Privacy notice and consent for doctors</h3>
      <div class="hint">Notice version ${UX_NOTICE_VERSION} · issued ${today} · Gleneagles Hospital, Parel, Mumbai (Data Fiduciary)</div>
      <table style="width:100%;border-collapse:collapse;margin-top:8px">
        ${row('Doctor', esc(fullName(d)))}${row('Doctor code', esc(d.drCode || '—'))}${row('Speciality', esc(d.spec || '—'))}
        ${row('Email', esc(d.email || '—'))}${row('Mobile', d.mobile ? UX_LAST4(d.mobile) : '—')}${row('PAN', d.pan ? UX_LAST4(d.pan) : '—')}
      </table>
      <p><b>What we collect:</b> ${fd.collected.length ? fd.collected.map(esc).join('; ') : 'to be confirmed'}.</p>
      <p><b>Why:</b></p><ul>${UX_PURPOSES.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
      <p><b>How long:</b> as set in the hospital retention schedule (Legal Compliance). Records are not kept longer than needed.</p>
      <p><b>Your rights:</b> you may ask for a summary of your data, a correction, or erasure; you may withdraw consent at any time; and you may complain. We answer within 90 days.</p>
      <p><b>Grievance officer:</b> <span class="badge b-warn">[name and contact — Legal to fill in]</span><br><b>Data protection officer:</b> <span class="badge b-warn">[contact — Legal to fill in]</span></p>
      <div class="note warn">Before giving this form to a doctor, complete the gaps: ${fd.gaps.map(esc).join(', ')}.</div>
      <p style="margin-top:14px">Consent: I have read this notice. I agree that the hospital may use my data for the purposes above. I can withdraw consent at any time.</p>
      <div class="grid g2" style="margin-top:18px"><div>Doctor's signature: ______________________</div><div>Date: ______________</div></div>
    </div>
    ${canRec ? '' : '<div class="hint mt">View only: your role cannot record the notice or consent date.</div>'}`,
    [{ t: 'Close' }, { t: 'Print form', fn: () => { document.body.classList.add('ux-printing'); window.print(); setTimeout(() => document.body.classList.remove('ux-printing'), 300); return false; } },
     ...(canRec ? [{ t: 'Notice given today', fn: () => uxRecordDpdp(d, 'dpdpNotice') }, { t: 'Doctor signed: record consent', pri: 1, fn: () => uxRecordDpdp(d, 'dpdpConsent') }] : [])]);
}
function uxRecordDpdp(d, key) {
  if (!canEditField(key)) { toast('Your role cannot record this'); return; }
  const old = d[key] || '', today = isoLocal(new Date());
  if (old && !window.confirm(`${COL[key].label} is already ${fmt(old)}. Replace it with today?`)) return;
  setVal(d, key, today);
  log('EDIT', d.drCode || d.id, COL[key].label, old ? showVal(key, old) : '', showVal(key, today), 'DPDP notice ' + UX_NOTICE_VERSION + ' · recorded from consent form');
  save(); closeModal(); openDoc(d.id, 'Overview'); rerender(); toast(COL[key].label + ' recorded — logged');
}

/* first sign-in: the tour, once per user */
setTimeout(() => { if (document.getElementById('nav') && me()) uxTour(); }, 2500);

/* ---------- 8. save status banner: a failed save stays visible until it is saved ---------- */
function uxSaveBanner() {
  let b = document.getElementById('uxSaveBanner');
  if (!SYNC.on || !SYNC.failed) { if (b) b.remove(); return; }
  if (!b) {
    b = document.createElement('div'); b.id = 'uxSaveBanner'; b.setAttribute('role', 'alert');
    b.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:200;background:#991b1b;color:#fff;padding:10px 16px;display:flex;gap:12px;align-items:center;font-size:14px;box-shadow:0 2px 12px rgba(0,0,0,.25)';
    document.body.appendChild(b);
  }
  const n = SYNC.failedOps || 0;
  b.innerHTML = `<b>${n ? n.toLocaleString('en-IN') + ' change' + (n === 1 ? '' : 's') + ' not saved on the server. ' : ''}</b><span style="flex:1">${esc(SYNC.failed)}. Your screen still shows them; they are not in the master until saved.</span><button class="btn sm" style="background:#fff;color:#991b1b" onclick="SYNC.flush()">Retry save</button>`;
}
setInterval(uxSaveBanner, 1500);
