/* ---------- Doctor Payout Portal — integration layer (prepared for future connection) ----------
   Contract: docs/payout_portal_integration.md · integration/payout_portal_contract.json
   Today ("File exchange" mode) changes are queued and can be exported / imported as JSON files by Admin / Finance Controller.
   Later ("API" mode) the same queue is sent to the portal's API by the server (tools/serve.py -> portal), never from the browser.
   Rules that do not change when the API is connected:
   - OUTBOUND: only fields in PORTAL.fields go to the portal; the key is the Doctor ID (DM-xxxxx) + Dr Code.
   - INBOUND: nothing from the portal overwrites the master directly. Every received change becomes an approval request
     (maker = "payout-portal"), approved by Finance Controller, and is written to the change log.
   - PAN rule: a doctor is "payable" on the portal only if PAN is present (own PAN, or payee PAN for team members). */

const PORTAL = {
  system: 'payout_portal', name: 'Doctor Payout Portal', version: '1.0',
  /* app field -> portal field. dir: out = we send, in = portal may send changes, both = both ways */
  fields: {
    drCode: ['doctor_code', 'out'], name: ['doctor_name', 'out'], type: ['doctor_type', 'out'], spec: ['speciality', 'out'],
    gl: ['sun_code', 'out'], tl: ['team_leader', 'out'], payeeType: ['payment_made_to', 'out'], payeeName: ['payee_name', 'out'], payeePan: ['payee_pan', 'out'],
    pan: ['pan', 'both'], aadhaar: ['aadhaar', 'in'], bank: ['bank_account_no', 'both'], ifsc: ['ifsc', 'both'], bankName: ['bank_name', 'both'], branch: ['bank_branch', 'both'], acctName: ['account_holder_name', 'both'],
    email: ['email', 'both'], mobile: ['mobile', 'both'], whatsapp: ['whatsapp', 'both'], address: ['address', 'both'],
    affil: ['affiliation', 'out'], loa: ['loa_status', 'out'], start: ['loa_start', 'out'], end: ['loa_end', 'out'], pay: ['payout_status_current_month', 'out'],
    mmcNo: ['mmc_no', 'both'], mmcValid: ['mmc_valid_till', 'both'], indemDate: ['indemnity_valid_till', 'both']
  }
};
const portalCfg = () => (S.sync = S.sync || { mode: 'off', outbox: [], inbox: [], lastExport: null, lastImport: null, extIds: {} });
const portalOut = k => PORTAL.fields[k] && PORTAL.fields[k][1] !== 'in';
const portalIn = k => PORTAL.fields[k] && PORTAL.fields[k][1] !== 'out';

/* queue: every change the app logs for a mapped field is added to the outbox (only the field name — the value is read at send time) */
const _logBase = log;
log = function (act, doc, field, o, n, reason) {
  _logBase(act, doc, field, o, n, reason);
  try {
    const cfg = portalCfg(); if (cfg.mode === 'off' && !cfg.queueWhenOff) return;
    if (!/^(UPDATE|MERGE-FILL|MERGE|CREATE|MONTHLY-STATUS|DOC-VERIFIED|APPROVED)$/.test(act)) return;
    const d = S.doctors.find(x => x.drCode === doc || x.id === doc); if (!d) return;
    const key = Object.keys(COL).find(k => COL[k].label === field) || (act === 'MONTHLY-STATUS' ? 'pay' : null);
    if (act !== 'MERGE' && act !== 'CREATE' && !(key && portalOut(key))) return;
    cfg.outbox.push({ at: stamp(), id: d.id, field: key || act, act, by: me().username });
  } catch (e) { console.warn('portal queue', e); }
};

function portalPayload(d) {
  const o = { doctor_id: d.id, external_id: (portalCfg().extIds || {})[d.id] || null, status: d.rec, payable: !panBlock(d),
    pan_note: d.panNote || null, old_codes: d.oldCodes || [], merged_into: d.mergedInto || null, updated_at: stamp() };
  Object.entries(PORTAL.fields).forEach(([k, [pf, dir]]) => { if (dir !== 'in') o[pf] = d[k] ?? null; });
  if (String(o.bank_account_no || '').includes('•')) o.bank_account_no = null;
  return o;
}

function portalExport() {
  if (!can('approve') && !can('manage_users')) return toast('Only Finance Controller / Admin can export to the portal');
  const cfg = portalCfg(), ids = [...new Set(cfg.outbox.map(x => x.id))];
  modal('Export changes for the payout portal', `<div class="note warn mb">The file contains <b>full PAN and bank account numbers</b> — it is for the payout portal only. Send it only through the hospital's secure channel; do not e-mail it.</div>
    <dl class="kv"><dt>Doctors changed</dt><dd><b>${ids.length}</b> (${cfg.outbox.length} queued changes since ${esc(cfg.lastExport || 'the start')})</dd><dt>Not payable (no PAN)</dt><dd>${ids.filter(id => panBlock(docById(id))).length}</dd></dl>
    <label class="mt" style="display:block"><input type="checkbox" name="all"> Export <b>all ${L().length} active doctors</b> instead (full refresh)</label>`,
    [{ t: 'Cancel' }, { t: 'Export JSON', pri: 1, fn: box => {
      const all = box.querySelector('[name=all]').checked, list = all ? L() : ids.map(docById).filter(Boolean);
      const file = { system: PORTAL.system, contract_version: PORTAL.version, source: 'Doctor Contract Management & Compliance — Gleneagles Hospital, Parel', generated_at: stamp(), generated_by: me().username, type: all ? 'full' : 'delta', doctors: list.map(portalPayload) };
      const blob = new Blob([JSON.stringify(file, null, 1)], { type: 'application/json' }), a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = `payout_portal_${all ? 'full' : 'delta'}_${TODAY}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      _logBase('PORTAL-EXPORT', '', PORTAL.name, cfg.outbox.length + ' queued', list.length + ' doctor(s) exported', all ? 'Full refresh' : 'Changes only');
      cfg.outbox = []; cfg.lastExport = stamp(); save(); VIEWS.settings(); toast(`${list.length} doctor(s) exported — queue cleared`);
    } }]);
}

/* inbound file: { system, doctors: [ { doctor_id | doctor_code, external_id?, <portal fields>..., portal_ref? } ], payments?: [...] } */
function portalImport() {
  if (!can('approve') && !can('manage_users')) return toast('Only Finance Controller / Admin can import from the portal');
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json';
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    let j; try { j = JSON.parse(await f.text()); } catch (e) { return toast('Not a valid JSON file'); }
    if (j.system && j.system !== PORTAL.system) return toast('This file is not from the payout portal');
    const cfg = portalCfg(), rev = Object.fromEntries(Object.entries(PORTAL.fields).map(([k, [pf]]) => [pf, k]));
    let req = 0, same = 0, unknown = 0, refused = 0, linked = 0;
    (j.doctors || []).forEach(r => {
      const d = docById(r.doctor_id) || L().find(x => x.drCode && x.drCode === String(r.doctor_code || ''));
      if (!d) { unknown++; return; }
      if (r.external_id && cfg.extIds[d.id] !== r.external_id) { cfg.extIds[d.id] = r.external_id; linked++; }
      const changes = [];
      Object.entries(r).forEach(([pf, v]) => {
        const k = rev[pf]; if (!k) return;
        if (!portalIn(k)) { if (String(d[k] ?? '') !== String(v ?? '')) refused++; return; }   // portal may not change this field
        const val = v === '' ? null : v;
        if (val == null || String(d[k] ?? '') === String(val)) { same++; return; }
        const err = validate(k, k === 'pan' ? String(val).toUpperCase() : val, d, d);
        if (err) { refused++; return; }
        changes.push({ key: k, old: d[k] ?? null, neu: k === 'pan' ? String(val).toUpperCase() : val });
      });
      if (!changes.length) return;
      const a = { id: nextCr(), kind: 'edit', title: `Payout portal update — ${changes.map(c => COL[c.key].label).join(', ')}`, docId: d.id, by: 'payout-portal', at: stamp(), reason: 'Received from ' + PORTAL.name + (r.portal_ref ? ' · ref ' + r.portal_ref : ''), changes, status: 'Pending' };
      S.approvals.unshift(a); req++;
    });
    cfg.inbox.unshift({ at: stamp(), file: f.name, by: me().username, doctors: (j.doctors || []).length, requests: req, unchanged: same, unknown, refused, linked, payments: (j.payments || []).length });
    cfg.inbox = cfg.inbox.slice(0, 50); cfg.lastImport = stamp();
    if (j.payments && j.payments.length) cfg.payments = [...j.payments.slice(0, 5000), ...(cfg.payments || [])].slice(0, 20000);
    _logBase('PORTAL-IMPORT', '', PORTAL.name, f.name, `${req} approval request(s)`, `${same} unchanged · ${unknown} unknown doctor(s) · ${refused} refused · ${linked} portal IDs linked`);
    save(); rerender(); toast(`${req} change request(s) sent to Approvals — nothing changed until approved`);
  };
  inp.click();
}

function portalCard() {
  const cfg = portalCfg(), adm = can('approve') || can('manage_users');
  const linked = Object.keys(cfg.extIds || {}).length, notPay = L().filter(d => panBlock(d)).length;
  return `<div class="card mt"><div class="hd"><h3>🔗 ${PORTAL.name}</h3><span class="badge ${cfg.mode === 'api' ? 'b-ok' : cfg.mode === 'file' ? 'b-info' : 'b-grey'}">${cfg.mode === 'api' ? 'Connected (API)' : cfg.mode === 'file' ? 'File exchange' : 'Not connected'}</span></div><div class="bd">
    <div class="note mb">Prepared for linking to the web-based doctor payout portal. <b>Outbound</b>: codes, payee / team leader, PAN, bank, LOA, month-wise status. <b>Inbound</b>: doctors' updated PAN, bank, contacts, MMC, indemnity — every inbound change goes to <b>Approvals</b>, never straight into the master. A doctor is marked <b>payable</b> only when PAN is present. Contract: <span class="mono">docs/payout_portal_integration.md</span></div>
    <div class="grid g4 mb">${kpi('Changes queued', cfg.outbox.length, cfg.lastExport ? 'last export ' + cfg.lastExport : 'never exported', cfg.outbox.length ? 'warn' : '')}${kpi('Doctors linked to portal', linked, 'portal IDs received', '')}${kpi('Not payable — PAN missing', notPay, 'own PAN or payee PAN', notPay ? 'bad' : 'ok')}${kpi('Last import', cfg.lastImport ? cfg.lastImport.slice(0, 10) : '—', (cfg.inbox[0] ? cfg.inbox[0].requests + ' request(s)' : 'nothing received'), '')}</div>
    <div class="grid g3"><div class="field"><label>Connection mode</label><select ${adm ? '' : 'disabled'} onchange="portalCfg().mode=this.value;_logBase('SETTING','', 'Payout portal mode','', this.value,'');save();VIEWS.settings()">
      <option value="off" ${cfg.mode === 'off' ? 'selected' : ''}>Off — not linked</option><option value="file" ${cfg.mode === 'file' ? 'selected' : ''}>File exchange (JSON export / import)</option><option value="api" disabled>API — live sync (future: needs portal API + server)</option></select></div>
      <div class="field"><label>Portal URL (future)</label><input disabled placeholder="https://payout.hospital.in/api/v1"></div><div class="field"><label>Authentication (future)</label><input disabled placeholder="OAuth2 client / mutual TLS — set on the server"></div></div>
    <div class="row">${adm ? `<button class="btn pri" onclick="portalExport()">⭳ Export changes for portal</button><button class="btn" onclick="portalImport()">⇪ Import updates from portal</button>` : '<span class="hint">Finance Controller / Admin only</span>'}</div>
    ${cfg.inbox.length ? `<div class="sec">Received from the portal</div><table><thead><tr><th>When</th><th>File</th><th>Doctors</th><th>Sent to approval</th><th>Refused</th><th>Payments</th></tr></thead><tbody>${cfg.inbox.slice(0, 10).map(x => `<tr><td class="mono">${esc(x.at)}</td><td class="small">${esc(x.file)}</td><td>${x.doctors}</td><td>${x.requests}</td><td>${x.refused}</td><td>${x.payments}</td></tr>`).join('')}</tbody></table>` : ''}
  </div></div>`;
}
/* add the card to Settings */
const _settingsBase = VIEWS.settings;
VIEWS.settings = (o) => { _settingsBase(o); $('#view').insertAdjacentHTML('beforeend', portalCard()); };
