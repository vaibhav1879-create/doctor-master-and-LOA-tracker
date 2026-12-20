/* ---------- Legal compliance & audit readiness (see docs/COMPLIANCE_REGISTER.md) ----------
   1. PAN, Aadhaar and bank account are MASKED on every screen. Roles with "view_sensitive" can show full values for
      10 minutes after giving a reason; each time is written to the change log (DPDP s.8(5), SPDI Rules, UIDAI).
   2. Legal Compliance screen: law-by-law status with live numbers, DPDP notice & consent, data-principal requests
      (DPDP s.11-14, Rule 14), incident & breach register (CERT-In 6 h, DPDP Rule 7: 72 h), retention schedule,
      tamper-evident change-log check.
   3. Profile completeness bar on each doctor and plain-language help on every screen. */

/* ---------------- 1. masking with a logged, per-doctor reveal ----------------
   The server sends PAN / Aadhaar / bank masked. A permitted user gives a reason; the SERVER opens a 10-minute window
   (token) and then sends the full values of ONE doctor at a time - the doctor whose drawer is open. Full values are
   kept in memory only, never saved, never sent back. Every view is written to the server's access log. */
const SENS = { until: 0, reason: '', token: null, cache: {}, pending: {} };
const sensOn = () => Date.now() < SENS.until && !!SENS.token;
const canSeeSensitive = () => { const u = me(); return !!u && u.active && ((u.perms || []).includes('view_sensitive') || ((ROLES[u.role] || {}).perms || []).includes('view_sensitive')); };
const fullFor = (d, k) => (sensOn() && SENS.cache[d.id] && SENS.cache[d.id][k]) || null;

const _fmtVal = fmtVal;
fmtVal = function (d, c, fix) {
  const v = colVal(d, c);
  if (MASK_IN_REPORTS.includes(c.key) && v) {
    const full = fullFor(d, c.key);
    if (full) return `<span class="mono" title="Full value - shown because you gave a reason (logged)">${esc(full)}</span>${c.key === 'pan' && !RE.pan.test(full) ? ' <span class="badge b-bad" title="PAN must be 5 letters, 4 digits, 1 letter">!</span>' : ''}${typeof dvBadge === 'function' ? dvBadge(d, c.key) : ''}`;
    if (!String(v).includes('•')) {
      const pf = c.key === 'pan' || c.key === 'payeePan' ? panFacts(d, c.key) : null;
      const bad = pf && !pf.ok ? ' <span class="badge b-bad" title="PAN must be 5 letters, 4 digits, 1 letter">!</span>' : '';
      return `<span class="mono" title="Masked. ${canSeeSensitive() ? 'Use 👁 at the top, then open the doctor, to see full values (logged).' : 'Your role sees masked values only.'}">${esc(maskId(c.key, v))}</span>${bad}${typeof dvBadge === 'function' ? dvBadge(d, c.key) : ''}`;
    }
  }
  return _fmtVal(d, c, fix);
};
/* change requests and logs show full values only for a doctor whose full view is open */
const _showVal = showVal;
showVal = function (key, v, full) {
  if (full && sensOn() && MASK_IN_REPORTS.includes(key) && isMaskedVal(v)) {
    for (const vals of Object.values(SENS.cache)) { const hit = Object.entries(vals).find(([k, x]) => k === key && maskId(k, x) === v); if (hit) return hit[1]; }
  }
  return _showVal(key, v, full && (!MASK_IN_REPORTS.includes(key) || sensOn()));
};

/* one doctor's full values, from the server (one request, one log line) */
async function requestDoctor(id) {
  if (!sensOn() || SENS.cache[id] || SENS.pending[id]) return;
  SENS.pending[id] = true;
  try {
    const r = await fetch('/api/sensitive/doctor', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-User': encodeURIComponent((me() || {}).username || '') }, body: JSON.stringify({ id, token: SENS.token }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (r.status === 403) { sensHide(); toast('Full view ended: ' + (j.error || 'give a reason again')); rerender(); sensBar(); }
      else toast('Not shown: ' + (j.error || 'refused by the server'));
      return;
    }
    SENS.cache[id] = j.values || {};
    if (typeof DR !== 'undefined' && DR.id === id && typeof renderDrawer === 'function') renderDrawer();
    rerender();
  } catch (e) { toast('Not shown: the server could not be reached'); }
  finally { delete SENS.pending[id]; }
}
const _openDoc = openDoc;
openDoc = function (id) { _openDoc(id); if (sensOn()) requestDoctor(id); };

/* mask one record in place (after the server has saved it); returns true if anything changed */
function maskRec(coll, r) {
  let ch = false;
  if (coll === 'doctors') MASK_IN_REPORTS.forEach(k => { const v = r[k]; if (v && !isMaskedVal(v)) { if (k === 'pan' || k === 'payeePan') (r._pi = r._pi || {})[k] = { ok: RE.pan.test(v), type: String(v)[3] }; r[k] = maskId(k, v); ch = true; } });
  if (coll === 'approvals' && Array.isArray(r.changes)) r.changes.forEach(c => { if (MASK_IN_REPORTS.includes(c.key)) ['old', 'neu'].forEach(x => { if (c[x] && !isMaskedVal(c[x])) { c[x] = maskId(c.key, c[x]); ch = true; } }); });
  return ch;
}
function sensHide() { SENS.until = 0; SENS.token = null; SENS.cache = {}; SENS.pending = {}; }

function sensReveal() {
  if (sensOn()) { sensHide(); toast('Full values hidden again'); return rerender(), sensBar(); }
  if (!canSeeSensitive()) return toast('Your role sees masked values only');
  modal('Show full PAN, Aadhaar and bank account numbers', `<div class="note mb">The server opens a <b>10-minute</b> window. In it, full values are shown <b>one doctor at a time</b>, when you open that doctor. Your name, the time and each doctor you open go to the access log. Aadhaar should be seen in full only when it is really needed.</div>
    <div class="field"><label>Reason *</label><input name="r" placeholder="e.g. Preparing NEFT payment file for December / verifying PAN with Form 26AS"></div>`,
    [{ t: 'Cancel' }, { t: 'Show for 10 minutes', pri: 1, fn: box => {
      const r = box.querySelector('[name=r]').value.trim();
      if (r.length < 8) { fieldErr(box, 'r', 'Please give a clear reason'); return false; }
      fetch('/api/sensitive/grant', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-User': encodeURIComponent((me() || {}).username || '') }, body: JSON.stringify({ reason: r }) })
        .then(res => res.json().then(j => ({ ok: res.ok, j })))
        .then(({ ok, j }) => {
          if (!ok) return toast('Not shown: ' + (j.error || 'refused by the server'));
          SENS.token = j.token; SENS.reason = r; SENS.cache = {}; SENS.until = Date.now() + (j.minutes || 10) * 60 * 1000;
          log('VIEW SENSITIVE', '', 'PAN / Aadhaar / bank account (full view window, ' + (j.minutes || 10) + ' min)', '', '', r); save();
          if (typeof DR !== 'undefined' && DR.id) requestDoctor(DR.id);
          rerender(); sensBar(); setTimeout(() => { if (!sensOn()) { sensHide(); rerender(); sensBar(); } }, (j.minutes || 10) * 60 * 1000 + 500);
        })
        .catch(() => toast('Not shown: the server could not be reached'));
    } }]);
}

/* top-right tools on every page: show / hide full values, help */
function sensBar() {
  let el = document.getElementById('pagetools');
  if (!el) { el = document.createElement('div'); el.id = 'pagetools'; el.className = 'row'; el.style.cssText = 'margin-left:auto;gap:6px'; document.querySelector('.pagehead').appendChild(el); }
  const left = Math.max(0, Math.ceil((SENS.until - Date.now()) / 60000));
  el.innerHTML = (canSeeSensitive() ? `<button class="btn sm ${sensOn() ? 'dan' : ''}" onclick="sensReveal()" title="PAN, Aadhaar and bank account are masked. Showing them is logged.">${sensOn() ? `🙈 Hide full values (${left} min left)` : '👁 Show full values'}</button>` : '')
    + `<button class="btn sm" onclick="helpFor()" title="What this page is for and how to use it">❓ Help</button>`;
}
setInterval(() => { if (document.getElementById('pagetools')) sensBar(); }, 30000);

/* ---------------- 2. Legal Compliance screen ---------------- */
S.dpReq = S.dpReq || [];
S.incidents = S.incidents || [];
NAV[2][1].splice(1, 0, ['legal', '⚖', 'Legal Compliance', () => legalAlerts(), true]);
TITLES.legal = 'Legal Compliance — Indian laws, DPDP, audit readiness';
let lgTab = 'Overview';
const addHours = (s, h) => { const d = new Date(s.replace(' ', 'T')); d.setHours(d.getHours() + h); return isoLocal(d) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); };
const nowStamp = () => stamp();
const reqOverdue = r => r.status !== 'Closed' && r.due < TODAY;
const incOpen = i => i.status !== 'Closed';
const legalAlerts = () => S.dpReq.filter(reqOverdue).length + S.incidents.filter(i => incOpen(i) && ((i.personal && !i.dpbAt && addHours(i.detected, 72) < nowStamp()) || (!i.certinAt && i.cyber && addHours(i.detected, 6) < nowStamp()))).length;
let CHAIN = null;
async function chainCheck(force) {
  if (!SYNC.on) { CHAIN = { ok: null, note: 'Not connected to the server' }; return; }
  if (CHAIN && !force) return;
  try { CHAIN = await (await fetch('/api/audit/verify')).json(); } catch (e) { CHAIN = { ok: null, note: String(e) }; }
  if (cur === 'legal') VIEWS.legal();
}

function legalStats() {
  const D = L(), n = D.length, has = k => D.filter(d => d[k]).length;
  const direct = D.filter(paidDirect), team = D.filter(d => !paidDirect(d));
  const live = D.filter(d => d.loa && /active|live/i.test(String(d.loa)));
  return {
    n, notice: has('dpdpNotice'), consent: has('dpdpConsent'), withdrawn: has('dpdpWithdrawn'),
    aadhaar: has('aadhaar'), noPanDirect: direct.filter(d => !d.pan).length, direct: direct.length,
    noPanTeam: team.filter(d => !(d.payeePan || (d.payeeId && (docById(d.payeeId) || {}).pan))).length, team: team.length,
    mmcNo: has('mmcNo'), mmcExpired: D.filter(d => d.mmcValid && d.mmcValid < TODAY).length, mmcWeb: has('mmcWebCheck'),
    mmcWrong: D.filter(d => /another name|Not found|More than one/.test(d.mmcWebCheck || '')).length,
    indemExpired: D.filter(d => d.indemTo && d.indemTo < TODAY).length, indemNone: D.filter(d => !d.indemTo && !d.indemDate).length,
    mmcSoon: D.filter(d => d.mmcValid && d.mmcValid >= TODAY && d.mmcValid <= addDays(TODAY, 60)).length,
    indemSoon: D.filter(d => d.indemTo && d.indemTo >= TODAY && d.indemTo <= addDays(TODAY, 30)).length,
    panLinkUnknown: D.filter(d => d.pan && !/^linked$/i.test(d.panLink || '')).length,
    conflict: D.filter(d => issuesOf(d).some(i => i.sev === 'high' && /^(AV|VF)-/.test(i.code))).length,
    noBank: D.filter(d => !d.bank).length, noGl: D.filter(d => !d.gl).length,
    loaLive: live.length, stampMissing: live.filter(d => !d.loaStampNo).length,
    reqOpen: S.dpReq.filter(r => r.status !== 'Closed').length, reqOver: S.dpReq.filter(reqOverdue).length,
    incOpen: S.incidents.filter(incOpen).length
  };
}

VIEWS.legal = () => {
  chainCheck();
  const tabs = ['Overview', 'DPDP notice & consent', 'Data-principal requests', 'Incidents & breaches', 'Retention & audit trail'];
  const body = { Overview: legalOverview, 'DPDP notice & consent': legalNotice, 'Data-principal requests': legalRequests, 'Incidents & breaches': legalIncidents, 'Retention & audit trail': legalRetention }[lgTab]();
  $('#view').innerHTML = `<div class="note info mb">This page tracks the hospital's duties under Indian law for doctors' personal data and contracts. It <b>supports</b> the Finance Controller, Legal and IT — it does not replace their review. Full register: <span class="mono">docs\\COMPLIANCE_REGISTER.md</span>.</div>
    <div class="card"><div class="tabs">${tabs.map(t => `<button class="${lgTab === t ? 'on' : ''}" onclick="lgTab='${t}';VIEWS.legal()">${t}</button>`).join('')}</div><div style="padding:14px">${body}</div></div>`;
};

const pct = (a, b) => b ? Math.round(a * 100 / b) + '%' : '—';
const st = (ok, part) => ok ? '<span class="badge b-ok">In place</span>' : part ? '<span class="badge b-warn">Partly</span>' : '<span class="badge b-bad">Action needed</span>';
function legalOverview() {
  const s = legalStats();
  const chain = CHAIN == null ? '<span class="mute">checking…</span>' : CHAIN.ok === true ? `<span class="badge b-ok">Intact</span> <span class="hint">${CHAIN.links.toLocaleString('en-IN')} links · checked ${esc(CHAIN.checked_at.replace('T', ' '))}</span>`
    : CHAIN.ok === false ? `<span class="badge b-bad">${CHAIN.problem_count} problem(s)</span> <span class="hint">${esc((CHAIN.problems || [])[0] || '')}</span>` : `<span class="mute">${esc(CHAIN.note || '')}</span>`;
  const rows = [
    ['DPDP Act 2023 · s.5 notice', `Privacy notice given to ${s.notice} of ${s.n} doctors (${pct(s.notice, s.n)})`, st(s.notice === s.n, s.notice > 0), "lgTab='DPDP notice & consent';VIEWS.legal()"],
    ['DPDP Act 2023 · s.6 consent', `Consent recorded for ${s.consent} · withdrawn ${s.withdrawn}`, st(s.consent === s.n, s.consent > 0), "lgTab='DPDP notice & consent';VIEWS.legal()"],
    ['DPDP Rules 2025 · Rule 14 rights & grievances', `${s.reqOpen} open request(s), ${s.reqOver} overdue (90-day limit)`, st(!s.reqOver, true), "lgTab='Data-principal requests';VIEWS.legal()"],
    ['DPDP s.8(6) / Rule 7 · CERT-In 6 h', `${s.incOpen} open incident(s)`, st(!legalAlerts(), true), "lgTab='Incidents & breaches';VIEWS.legal()"],
    ['DPDP s.8(5) · SPDI Rules · security', 'PAN / Aadhaar / bank masked on screen; full view logged; encrypted at rest; sign-in with lockout', st(false, true), ''],
    ['Aadhaar Act · UIDAI', `${s.aadhaar} Aadhaar numbers stored, shown masked. Aadhaar data vault and masked card copies: planned`, st(false, true), ''],
    ['Income-tax · TDS on professional fees, PAN', `Paid directly without PAN: ${s.noPanDirect} of ${s.direct} · team payees without PAN: ${s.noPanTeam} of ${s.team} → higher TDS rate`, st(!s.noPanDirect && !s.noPanTeam, true), "go('nc')"],
    ['NMC Act 2019 · MMC Act 1965 · registration', `MMC no. for ${s.mmcNo} doctors · expired ${s.mmcExpired} · due within 60 days ${s.mmcSoon} · checked at source ${s.mmcWeb} · number not matching MMC ${s.mmcWrong}`, st(!s.mmcExpired && !s.mmcWrong, true), "go('nc')"],
    ['NABH · professional indemnity', `Expired ${s.indemExpired} · expiring within 30 days ${s.indemSoon} · no policy on record ${s.indemNone}`, st(!s.indemExpired && !s.indemNone, true), "go('nc')"],
    ['Income-tax · PAN-Aadhaar linking', `Doctors with a PAN whose link status is not 'Linked' (or unknown): ${s.panLinkUnknown}`, st(!s.panLinkUnknown, true), "go('master')"],
    ['Master data · conflicting values', `${s.conflict} doctors have a value that differs from their document (name or number mismatch)`, st(!s.conflict, s.conflict < s.n * 0.1), "go('master')"],
    ['Master data · mandatory fields', `Bank account missing for ${s.noBank} doctors · Sun Code missing for ${s.noGl}`, st(!s.noBank && !s.noGl, true), "go('master')"],
    ['Maharashtra Stamp Act 1958 · LOA', `Active LOAs without stamp-duty details: ${s.stampMissing} of ${s.loaLive}`, st(!s.stampMissing, s.stampMissing < s.loaLive), "go('loa')"],
    ['Companies Act s.128 · audit trail', `Change log append-only, approvals maker-checker, hash chain: ${chain}`, CHAIN && CHAIN.ok ? st(true) : st(false, true), "lgTab='Retention & audit trail';VIEWS.legal()"]
  ];
  return `<div class="grid g4 mb">${kpi('DPDP notice', pct(s.notice, s.n), s.notice + ' of ' + s.n + ' doctors', s.notice === s.n ? 'ok' : 'warn')}${kpi('Requests overdue', s.reqOver, s.reqOpen + ' open', s.reqOver ? 'bad' : 'ok')}${kpi('No PAN (higher TDS)', s.noPanDirect + s.noPanTeam, 'direct + team payees', s.noPanDirect + s.noPanTeam ? 'bad' : 'ok')}${kpi('Change log', CHAIN && CHAIN.ok ? 'Intact' : CHAIN && CHAIN.ok === false ? 'Check' : '…', 'tamper-evident hash chain', CHAIN && CHAIN.ok ? 'ok' : CHAIN && CHAIN.ok === false ? 'bad' : '')}</div>
    <table><thead><tr><th>Law / standard</th><th>Where we stand (live)</th><th>Status</th><th></th></tr></thead><tbody>
    ${rows.map(r => `<tr><td><b>${r[0]}</b></td><td class="wrap">${r[1]}</td><td>${r[2]}</td><td>${r[3] ? `<button class="btn sm" onclick="${r[3]}">Open</button>` : ''}</td></tr>`).join('')}</tbody></table>
    <div class="hint mt">Live numbers come from the master. Section numbers: see the compliance register; confirm with Legal / Tax before go-live.</div>`;
}

/* DPDP notice & consent */
let lgNoticeFilter = 'missing';
function legalNotice() {
  const D = L(), list = D.filter(d => lgNoticeFilter === 'missing' ? !d.dpdpNotice : lgNoticeFilter === 'noconsent' ? d.dpdpNotice && !d.dpdpConsent : true);
  const editable = can('edit_master');
  return `<div class="note mb">DPDP Act s.5: tell each doctor, before or when collecting their data, what is collected, why, how to withdraw consent and how to complain. Record here when the notice was given and when consent was received. Notice text: to be approved by Legal (version below).</div>
    <div class="row mb" style="gap:8px">${[['missing', 'Notice not given'], ['noconsent', 'Notice given, no consent yet'], ['all', 'All doctors']].map(([k, l]) => `<span class="chip ${lgNoticeFilter === k ? 'on' : ''}" onclick="lgNoticeFilter='${k}';VIEWS.legal()">${l}</span>`).join('')}
      <span class="sp"></span>${editable ? `<button class="btn pri" onclick="noticeBulk()">Record notice / consent for ${list.length} shown</button>` : ''}</div>
    <div class="tbl-wrap tall"><table><thead><tr><th>Doctor</th><th>Notice given</th><th>Consent</th><th>Withdrawn</th></tr></thead><tbody>
    ${list.slice(0, 400).map(d => `<tr><td><a href="#" onclick="openDoc('${d.id}');return false">${esc(fullName(d))}</a></td><td>${d.dpdpNotice ? fmt(d.dpdpNotice) : '<span class="badge b-warn">not given</span>'}</td><td>${d.dpdpConsent ? fmt(d.dpdpConsent) : '<span class="mute">—</span>'}</td><td>${d.dpdpWithdrawn ? `<span class="badge b-bad">${fmt(d.dpdpWithdrawn)}</span>` : '<span class="mute">—</span>'}</td></tr>`).join('')}
    </tbody></table></div>${list.length > 400 ? `<div class="hint mt">Showing 400 of ${list.length}</div>` : ''}`;
}
function noticeBulk() {
  const D = L(), list = D.filter(d => lgNoticeFilter === 'missing' ? !d.dpdpNotice : lgNoticeFilter === 'noconsent' ? d.dpdpNotice && !d.dpdpConsent : true);
  if (!list.length) return toast('Nobody in this list');
  modal(`Record DPDP notice / consent — ${list.length} doctors`, `<div class="note mb">Record only what has actually happened (for example the notice e-mail was sent today to these doctors). Each doctor gets a change-log entry.</div>
    <div class="grid g2"><div class="field"><label>What happened *</label><select name="w"><option value="n">Privacy notice given</option><option value="c">Consent received</option><option value="b">Both</option></select></div>
    <div class="field"><label>Date *</label><input name="dt" type="date" value="${TODAY}" max="${TODAY}"></div>
    <div class="field"><label>How *</label><select name="m"><option>E-mail</option><option>Signed form</option><option>WhatsApp</option><option>In person</option></select></div>
    <div class="field"><label>Notice version *</label><input name="v" value="DPDP-NOTICE-v1"></div></div>`,
    [{ t: 'Cancel' }, { t: 'Record', pri: 1, fn: box => {
      const w = box.querySelector('[name=w]').value, dt = box.querySelector('[name=dt]').value, m = box.querySelector('[name=m]').value, v = box.querySelector('[name=v]').value.trim();
      if (!dt || dt > TODAY) { fieldErr(box, 'dt', 'A date up to today'); return false; }
      if (!v) { fieldErr(box, 'v', 'Required'); return false; }
      list.forEach(d => {
        if (w !== 'c' && !d.dpdpNotice) { d.dpdpNotice = dt; log('EDIT', d.drCode || d.id, COL.dpdpNotice.label, '', dt, `${m} · ${v}`); }
        if (w !== 'n' && !d.dpdpConsent) { d.dpdpConsent = dt; log('EDIT', d.drCode || d.id, COL.dpdpConsent.label, '', dt, `${m} · ${v}`); }
        d.src = d.src || {}; if (w !== 'c') d.src.dpdpNotice = m + ' · ' + v; if (w !== 'n') d.src.dpdpConsent = m + ' · ' + v;
      });
      save(); VIEWS.legal(); toast('Recorded for ' + list.length + ' doctors');
    } }]);
}

/* data-principal requests (access, correction, erasure, grievance, nomination) */
const REQ_TYPES = ['Access (summary of data)', 'Correction / completion', 'Erasure', 'Grievance', 'Nomination', 'Withdraw consent'];
function legalRequests() {
  const list = [...S.dpReq].sort((a, b) => (a.status === 'Closed') - (b.status === 'Closed') || a.due.localeCompare(b.due));
  return `<div class="note mb">DPDP Act s.11–14 and Rule 14: a doctor may ask for a summary of their data, a correction, erasure, nominate someone, withdraw consent or complain. Answer within <b>90 days</b> (due date below). Corrections to PAN, bank or LOA still go through maker-checker.</div>
    <div class="row mb"><span class="sp"></span>${can('edit_master') || can('resolve') ? '<button class="btn pri" onclick="reqNew()">+ Log a request</button>' : ''}</div>
    ${list.length ? `<table><thead><tr><th>Ref</th><th>Doctor</th><th>Request</th><th>Received</th><th>Due</th><th>Status</th><th>Response</th><th></th></tr></thead><tbody>${list.map(r => { const d = docById(r.docId);
      return `<tr><td class="mono">${r.id}</td><td>${d ? esc(fullName(d)) : esc(r.who || '')}</td><td>${esc(r.type)}<div class="hint">${esc(r.detail || '')}</div></td><td>${fmt(r.received)}</td><td>${reqOverdue(r) ? `<span class="badge b-bad">${fmt(r.due)} overdue</span>` : fmt(r.due)}</td>
        <td><span class="badge ${r.status === 'Closed' ? 'b-ok' : 'b-warn'}">${r.status}</span></td><td class="hint wrap">${esc(r.response || '')}${r.closedAt ? '<br>' + esc(r.closedBy) + ' · ' + fmt(r.closedAt) : ''}</td>
        <td>${r.status !== 'Closed' && (can('edit_master') || can('resolve')) ? `<button class="btn sm" onclick="reqClose('${r.id}')">Close</button>` : ''}</td></tr>`; }).join('')}</tbody></table>` : emptyState('No requests logged', 'Log a request when a doctor asks about their personal data.')}`;
}
function docPicker(name) {
  return `<input name="${name}" list="dl-${name}" placeholder="Start typing the doctor's name"><datalist id="dl-${name}">${L().map(d => `<option value="${esc(fullName(d))} · ${esc(d.drCode || d.id)}">`).join('')}</datalist>`;
}
const pickedDoc = v => { const code = String(v || '').split(' · ').pop(); return L().find(d => (d.drCode || d.id) === code); };
function reqNew() {
  modal('Log a data-principal request', `<div class="grid g2"><div class="field"><label>Doctor *</label>${docPicker('d')}</div>
    <div class="field"><label>Request *</label><select name="t">${REQ_TYPES.map(t => `<option>${t}</option>`).join('')}</select></div>
    <div class="field"><label>Received on *</label><input name="r" type="date" value="${TODAY}" max="${TODAY}"></div>
    <div class="field"><label>Received by</label><select name="h"><option>E-mail</option><option>Letter</option><option>In person</option><option>Phone</option></select></div></div>
    <div class="field"><label>Details *</label><input name="x" placeholder="What exactly the doctor asked for"></div>`,
    [{ t: 'Cancel' }, { t: 'Log request', pri: 1, fn: box => {
      const d = pickedDoc(box.querySelector('[name=d]').value), r = box.querySelector('[name=r]').value, x = box.querySelector('[name=x]').value.trim();
      if (!d) { fieldErr(box, 'd', 'Pick a doctor from the list'); return false; }
      if (!r || r > TODAY) { fieldErr(box, 'r', 'A date up to today'); return false; }
      if (!x) { fieldErr(box, 'x', 'Required'); return false; }
      const id = 'DPR-' + String(S.dpReq.length + 1).padStart(4, '0');
      const q = { id, docId: d.id, type: box.querySelector('[name=t]').value, received: r, due: addDays(r, 90), via: box.querySelector('[name=h]').value, detail: x, status: 'Open', by: me().username, at: stamp() };
      S.dpReq.unshift(q); log('DPDP REQUEST', d.drCode || d.id, q.type, '', id + ' due ' + q.due, x); save(); VIEWS.legal(); renderNav();
    } }]);
}
function reqClose(id) {
  const q = S.dpReq.find(x => x.id === id); if (!q) return;
  modal('Close ' + id, `<div class="field"><label>Response given to the doctor *</label><input name="x" placeholder="e.g. Data summary e-mailed on …; correction raised as CR-…"></div>`,
    [{ t: 'Cancel' }, { t: 'Close request', pri: 1, fn: box => {
      const x = box.querySelector('[name=x]').value.trim(); if (!x) { fieldErr(box, 'x', 'Required'); return false; }
      Object.assign(q, { status: 'Closed', response: x, closedAt: TODAY, closedBy: me().username });
      const d = docById(q.docId); log('DPDP REQUEST', d ? d.drCode || d.id : '', q.type, 'Open', 'Closed', id + ' · ' + x); save(); VIEWS.legal(); renderNav();
    } }]);
}

/* incidents & personal-data breaches */
function legalIncidents() {
  const list = S.incidents;
  const dl = (i, h, done) => { if (done) return `<span class="badge b-ok">${esc(done)}</span>`; const due = addHours(i.detected, h); return due < nowStamp() ? `<span class="badge b-bad">overdue · was due ${esc(due)}</span>` : `<span class="badge b-warn">due ${esc(due)}</span>`; };
  return `<div class="note mb">Log every security incident (lost laptop, wrong e-mail, unauthorised access, malware). <b>CERT-In: report within 6 hours</b> of noticing a cyber incident. <b>Personal-data breach: tell the Data Protection Board and the doctors affected without delay, detailed report within 72 hours</b> (DPDP s.8(6), Rule 7).</div>
    <div class="row mb"><span class="sp"></span>${can('edit_master') || can('approve') ? '<button class="btn pri" onclick="incNew()">+ Log an incident</button>' : ''}</div>
    ${list.length ? `<table><thead><tr><th>Ref</th><th>What happened</th><th>Noticed</th><th>CERT-In (6 h)</th><th>Data Protection Board (72 h)</th><th>Doctors told</th><th>Status</th><th></th></tr></thead><tbody>${list.map(i => `<tr><td class="mono">${i.id}</td><td class="wrap"><b>${esc(i.title)}</b><div class="hint">${esc(i.detail)}${i.personal ? ` · personal data of ${i.affected || '?'} doctor(s)` : ''}</div></td><td>${esc(i.detected)}</td>
      <td>${i.cyber ? dl(i, 6, i.certinAt) : '<span class="mute">not cyber</span>'}</td><td>${i.personal ? dl(i, 72, i.dpbAt) : '<span class="mute">no personal data</span>'}</td><td>${i.personal ? (i.toldAt ? `<span class="badge b-ok">${esc(i.toldAt)}</span>` : '<span class="badge b-warn">not yet</span>') : '—'}</td>
      <td><span class="badge ${i.status === 'Closed' ? 'b-ok' : 'b-bad'}">${i.status}</span></td><td>${i.status !== 'Closed' && (can('edit_master') || can('approve')) ? `<button class="btn sm" onclick="incUpdate('${i.id}')">Update</button>` : ''}</td></tr>`).join('')}</tbody></table>` : emptyState('No incidents logged', 'Good. Log one as soon as anything goes wrong — the deadlines start when it is noticed.')}`;
}
function incNew() {
  modal('Log an incident', `<div class="field"><label>Short title *</label><input name="t" placeholder="e.g. Master Excel e-mailed to wrong address"></div>
    <div class="field"><label>What happened *</label><input name="x"></div>
    <div class="grid g2"><div class="field"><label>Noticed at *</label><input name="n" type="datetime-local" value="${TODAY}T${pad(new Date().getHours())}:${pad(new Date().getMinutes())}"></div>
    <div class="field"><label>Doctors affected (number)</label><input name="a" type="number" min="0" value="0"></div></div>
    <label class="row" style="gap:6px"><input type="checkbox" name="p"> Personal data of doctors involved (DPDP breach)</label>
    <label class="row" style="gap:6px"><input type="checkbox" name="c"> Cyber-security incident (CERT-In)</label>`,
    [{ t: 'Cancel' }, { t: 'Log incident', pri: 1, fn: box => {
      const g = n => box.querySelector(`[name=${n}]`);
      if (!g('t').value.trim()) { fieldErr(box, 't', 'Required'); return false; }
      if (!g('x').value.trim()) { fieldErr(box, 'x', 'Required'); return false; }
      if (!g('n').value) { fieldErr(box, 'n', 'Required'); return false; }
      const id = 'INC-' + String(S.incidents.length + 1).padStart(4, '0');
      const i = { id, title: g('t').value.trim(), detail: g('x').value.trim(), detected: g('n').value.replace('T', ' '), affected: +g('a').value || 0, personal: g('p').checked, cyber: g('c').checked, status: 'Open', by: me().username, at: stamp() };
      S.incidents.unshift(i); log('INCIDENT', '', i.title, '', id + ' logged', i.detail); save(); VIEWS.legal(); renderNav();
    } }]);
}
function incUpdate(id) {
  const i = S.incidents.find(x => x.id === id); if (!i) return;
  const now = `${TODAY}T${pad(new Date().getHours())}:${pad(new Date().getMinutes())}`;
  modal('Update ' + id, `${i.cyber ? `<div class="field"><label>Reported to CERT-In at</label><input name="ci" type="datetime-local" value="${i.certinAt ? i.certinAt.replace(' ', 'T') : ''}" max="${now}"></div>` : ''}
    ${i.personal ? `<div class="field"><label>Detailed report to the Data Protection Board at</label><input name="db" type="datetime-local" value="${i.dpbAt ? i.dpbAt.replace(' ', 'T') : ''}" max="${now}"></div>
    <div class="field"><label>Affected doctors told at</label><input name="tt" type="datetime-local" value="${i.toldAt ? i.toldAt.replace(' ', 'T') : ''}" max="${now}"></div>` : ''}
    <div class="field"><label>Action taken / notes *</label><input name="x" value="${esc(i.action || '')}"></div>
    <label class="row" style="gap:6px"><input type="checkbox" name="cl"> Close the incident (cause fixed, reports made)</label>`,
    [{ t: 'Cancel' }, { t: 'Save', pri: 1, fn: box => {
      const g = n => box.querySelector(`[name=${n}]`), x = g('x').value.trim();
      if (!x) { fieldErr(box, 'x', 'Required'); return false; }
      if (g('ci') && g('ci').value) i.certinAt = g('ci').value.replace('T', ' ');
      if (g('db') && g('db').value) i.dpbAt = g('db').value.replace('T', ' ');
      if (g('tt') && g('tt').value) i.toldAt = g('tt').value.replace('T', ' ');
      if (g('cl').checked) { if ((i.cyber && !i.certinAt) || (i.personal && (!i.dpbAt || !i.toldAt))) { toast('Record the required reports before closing'); return false; } i.status = 'Closed'; i.closedAt = stamp(); i.closedBy = me().username; }
      i.action = x; log('INCIDENT', '', i.title, '', id + ' · ' + i.status, x); save(); VIEWS.legal(); renderNav();
    } }]);
}

/* retention & audit trail */
function legalRetention() {
  const c = CHAIN;
  return `<div class="grid g2 mb"><div class="card" style="padding:14px"><h3 style="margin:0 0 8px">Change log integrity</h3>
      ${c == null ? '<span class="mute">checking…</span>' : c.ok === true ? `<div><span class="badge b-ok">Intact</span> — every change-log entry and approval matches its SHA-256 link.</div><div class="hint mt">${c.links.toLocaleString('en-IN')} links · ${c.records.toLocaleString('en-IN')} records · last hash <span class="mono">${esc(c.last_hash.slice(0, 16))}…</span> · ${esc(c.checked_at.replace('T', ' '))}</div>`
        : c.ok === false ? `<div><span class="badge b-bad">${c.problem_count} problem(s) found</span></div><ul class="small">${(c.problems || []).slice(0, 8).map(p => `<li>${esc(p)}</li>`).join('')}</ul><div class="hint">Records changed outside the app. Report to IT and the Finance Controller; restore from backup if needed.</div>` : `<span class="mute">${esc(c.note || '')}</span>`}
      <div class="mt"><button class="btn sm" onclick="CHAIN=null;chainCheck(true)">Check again</button></div></div>
    <div class="card" style="padding:14px"><h3 style="margin:0 0 8px">How the audit trail is protected</h3><ul class="small" style="margin:0;padding-left:18px">
      <li>The server refuses edits or deletes of change-log entries.</li><li>Each entry and each approval is linked into a SHA-256 hash chain; any direct change to the database is detected here.</li>
      <li>Approvals: maker ≠ checker, decided once, in the approver's own name.</li><li>Daily backups (30 days) and the first backup of each month kept for 8 years.</li></ul></div></div>
    <table><thead><tr><th>Record</th><th>Kept for</th><th>Basis</th></tr></thead><tbody>
      <tr><td>Doctor master and documents</td><td>While empanelled + 8 years</td><td>Companies Act s.128(5); income-tax assessment periods</td></tr>
      <tr><td>LOA / agreements</td><td>Term + 8 years</td><td>Limitation Act + tax and audit</td></tr>
      <tr><td>Change log, approvals</td><td>8 years</td><td>Companies (Accounts) Rules 3(1)</td></tr>
      <tr><td>Server access logs</td><td>At least 1 year (CERT-In: 180 days)</td><td>DPDP Rules; CERT-In directions 2022</td></tr>
      <tr><td>Data-principal requests, incidents</td><td>8 years</td><td>Accountability (DPDP s.8)</td></tr></tbody></table>
    <div class="hint mt">After the retention period, personal data is to be erased unless another law requires it (DPDP s.8(7)). Erasure workflow: planned.</div>`;
}

/* ---------------- 3. profile completeness + help ---------------- */
const COMPLETE_KEYS = [['pan', 'PAN'], ['bank', 'Bank account'], ['ifsc', 'IFSC'], ['mmcNo', 'MMC no.'], ['mmcValid', 'MMC validity'], ['start', 'LOA start'], ['end', 'LOA end'], ['indemTo', 'Indemnity validity'], ['mobile', 'Mobile'], ['email', 'E-mail'], ['qual', 'Qualification'], ['dpdpNotice', 'DPDP notice']];
function profileComplete(d) {
  const need = COMPLETE_KEYS.filter(([k]) => !(k === 'pan' && !paidDirect(d)) && !(['bank', 'ifsc'].includes(k) && !paidDirect(d)));
  const miss = need.filter(([k]) => d[k] == null || d[k] === '').map(([, l]) => l);
  return { pct: Math.round((need.length - miss.length) * 100 / need.length), miss };
}
const _renderDrawer = renderDrawer;
renderDrawer = function () {
  _renderDrawer();
  const d = docById(DR.id); if (!d) return;
  const c = profileComplete(d), col = c.pct >= 90 ? '#16a34a' : c.pct >= 60 ? '#d97706' : '#dc2626';
  const el = document.createElement('div'); el.className = 'small'; el.style.cssText = 'margin-top:8px';
  el.innerHTML = `<div class="row" style="gap:8px"><b>Key fields ${c.pct}% complete</b><div style="flex:1;max-width:260px;height:8px;background:#e5e7eb;border-radius:4px;overflow:hidden"><div style="width:${c.pct}%;height:100%;background:${col}"></div></div>${c.miss.length ? `<span class="hint">missing: ${esc(c.miss.join(', '))}</span>` : '<span class="badge b-ok">all key fields filled</span>'}</div>`;
  const dh = document.querySelector('#drawer .dh'); if (dh) dh.appendChild(el);
};

const HELP = {
  home: 'Your starting point: totals, what needs attention this month and shortcuts. Change the month at the top to see another month.',
  work: 'Everything waiting for you: approvals you can decide and missing or wrong items in your area. Start with High severity. Click a doctor to open the full profile.',
  approvals: 'Maker-checker. Changes to bank details, PAN, Sun code, LOA and imports apply only after another authorised person approves. You cannot approve a request you raised. Add a clear comment — it goes to the change log.',
  master: 'All doctors with every column of the hospital MASTER sheet. Filter, search, click a row for the full profile. PAN, Aadhaar and bank are masked; grey tags show where each value came from.',
  monthly: 'Month-wise status of each doctor (LIVE, Hold, KMP…). Changes are logged; LIVE without a valid LOA needs approval.',
  loa: 'Letters of appointment: start / end dates, expiring soon, stamp duty. LOA terms change only through approval.',
  codes: 'Dr code ↔ Sun GL ↔ HIS ↔ Oracle mapping, with gaps highlighted.',
  dups: 'Possible duplicate doctors (same PAN, account, name). Compare side by side and merge — a merge needs approval.',
  nc: 'All open non-compliance items for all owners (Finance, Medical, HR). Filter by owner or severity; mark progress with a note.',
  legal: 'The hospital\'s legal duties for doctors\' data and contracts, with live status: DPDP notice & consent, data-principal requests (90 days), incidents (CERT-In 6 h, DPDP 72 h), TDS / PAN, MMC, indemnity, stamp duty and the tamper-evident change log.',
  verify: 'Verify each doctor\'s e-mail, mobile and WhatsApp with a one-time code.',
  docs: 'All documents with versions and SHA-256 fingerprints. Nothing is ever hard-deleted.',
  bulk: 'Download templates, fill them in Excel and upload. Every upload runs as a dry run first and needs approval.',
  audit: 'The change log: who changed what, when and why. It cannot be edited or deleted, and its integrity is checked under Legal Compliance → Retention & audit trail.',
  users: 'Users, roles and permissions (Admin only). Each role sees and changes only its own area.',
  agent: 'Checks data quality and suggests corrections — it never changes data by itself.',
  ai: 'Answers questions about the data. It cannot approve, change bank details or release payments.',
  settings: 'Application settings.'
};
function helpFor() {
  modal('Help — ' + (TITLES[cur] || ''), `<p>${esc(HELP[cur] || 'No help written for this page yet.')}</p>
    <div class="hint">Keyboard: <span class="kbd">/</span> search · <span class="kbd">Esc</span> close. PAN, Aadhaar and bank account are masked everywhere; authorised roles can show them for 10 minutes with a reason (logged).</div>`, [{ t: 'Close', pri: 1 }]);
}

const _go = go;
go = function (k, opts) { _go(k, opts); sensBar(); };
sensBar(); renderNav();
