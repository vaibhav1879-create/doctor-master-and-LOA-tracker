/* ---------- Sign-in (production mode): sign out, change own password, Admin sets passwords ---------- */
async function signOut() {
  if (SYNC.flush) await SYNC.flush();
  await fetch('/api/logout', { method: 'POST' }).catch(() => {});
  location.href = '/login.html';
}
const PW_RULE = 'At least 10 characters, with a capital letter and a digit.';
function changePassword(forced) {
  modal(forced ? 'Choose your own password' : 'Change password', `${forced ? '<div class="note warn mb">Your password was set by an Admin. Choose your own before you continue.</div>' : ''}
    <div class="field"><label>Current password *</label><input type="password" name="old" autocomplete="current-password"></div>
    <div class="field"><label>New password *</label><input type="password" name="n1" autocomplete="new-password"><div class="hint">${PW_RULE}</div></div>
    <div class="field"><label>New password again *</label><input type="password" name="n2" autocomplete="new-password"></div>`,
    [...(forced ? [] : [{ t: 'Cancel' }]), { t: 'Save password', pri: 1, fn: async box => {
      const v = n => box.querySelector(`[name=${n}]`).value;
      if (v('n1') !== v('n2')) { fieldErr(box, 'n2', 'The two new passwords differ'); return false; }
      const r = await fetch('/api/password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ old: v('old'), new: v('n1') }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { fieldErr(box, r.status === 403 ? 'old' : 'n1', j.error || 'Not changed'); return false; }
      log('PASSWORD', '', 'Own password', '', 'changed', ''); save();
      toast('Password changed — please sign in again'); setTimeout(() => { location.href = '/login.html'; }, 1200);
    } }]);
}
function setPasswordDialog(id) {
  const u = S.users.find(x => x.id === id);
  if (!can('manage_users')) return toast('Only an Admin can set passwords');
  modal('Set password — ' + esc(u.name), `<div class="note mb">User name <b class="mono">${esc(u.username)}</b>. Give the password to the person directly (not by e-mail); they must choose their own at first sign-in.</div>
    <div class="field"><label>Temporary password *</label><input type="password" name="p" autocomplete="new-password"><div class="hint">${PW_RULE}</div></div>`,
    [{ t: 'Cancel' }, { t: 'Set password', pri: 1, fn: async box => {
      const p = box.querySelector('[name=p]').value;
      const r = await fetch('/api/admin/password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u.username, password: p }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { fieldErr(box, 'p', j.error || 'Not set'); return false; }
      log('PASSWORD', '', 'Password of ' + u.username, '', 'set by Admin (must change at first sign-in)', ''); save(); toast('Password set for ' + u.name);
    } }]);
}
/* Users & Roles: "Set password" next to each user (production mode) */
const _usersView = VIEWS.users;
VIEWS.users = function () {
  _usersView();
  if (SYNC.mode !== 'production' || !can('manage_users')) return;
  document.querySelectorAll('#view button[onclick^="userDialog(\'"]').forEach(b => {
    const id = b.getAttribute('onclick').match(/userDialog\('([^']+)'\)/)[1];
    const x = document.createElement('button'); x.className = 'btn sm'; x.textContent = 'Set password'; x.onclick = () => setPasswordDialog(id);
    b.after(' ', x);
  });
};
window.addEventListener('DOMContentLoaded', () => {
  if (SYNC.mode === 'production' && SYNC.mustChange) setTimeout(() => changePassword(true), 300);
  if (SYNC.error && REAL && location.protocol.startsWith('http')) setTimeout(() => toast('Server data not available — changes are kept in this browser only'), 800);
});
