/* ---------- Excel-style column widths for every table ----------
   - drag the right edge of a column header to make it wider / narrower
   - double-click the edge to fit the column to its content (like Excel)
   - widths are remembered per user, per table, per column (this browser)
   - "↺ Reset column widths" puts a table back to automatic widths
   Text that does not fit is cut off with "…" — hover a cell to see it in full. */

const CW_KEY = () => 'gh-colw-' + (typeof me === 'function' && me() ? me().username : 'all');
const cwAll = () => { try { return JSON.parse(localStorage.getItem(CW_KEY())) || {}; } catch (e) { return {}; } };
const cwSave = all => { try { localStorage.setItem(CW_KEY(), JSON.stringify(all)); } catch (e) { /* storage full - widths are not essential */ } };
const CW_MIN = 36, CW_MAX = 900;

/* a stable name for a table: page / drawer tab + its position, or its id */
function cwTableKey(t) {
  if (t.id) return 'id:' + t.id;
  const inDrawer = t.closest('#drawer'), inModal = t.closest('#modal'), inViewer = t.closest('#viewer');
  const scope = inModal ? 'modal:' + (document.querySelector('#mbox .hd') || {}).textContent : inViewer ? 'viewer' : inDrawer ? 'drawer:' + (typeof DR !== 'undefined' && DR ? DR.tab : '') : 'page:' + (typeof cur !== 'undefined' ? cur : '') + (typeof docTab !== 'undefined' && cur === 'docs' ? ':' + docTab : '');
  const root = inModal || inViewer || inDrawer || document.querySelector('#view') || document.body;
  return scope + ':' + [...root.querySelectorAll('table')].indexOf(t);
}
const cwColKey = th => th.dataset.k || th.textContent.replace(/[▲▼↕]/g, '').trim().toLowerCase() || 'col' + th.cellIndex;

function cwHeaderRow(t) { return t.tHead && t.tHead.rows[t.tHead.rows.length - 1]; }

/* switch the table to fixed widths (measured from what is on screen now) */
function cwFreeze(t, stored) {
  const row = cwHeaderRow(t); if (!row) return;
  const ths = [...row.cells];
  const widths = ths.map(th => stored && stored[cwColKey(th)] || Math.max(CW_MIN, Math.ceil(th.getBoundingClientRect().width)));
  let cg = t.querySelector('colgroup.cw');
  if (!cg) { cg = document.createElement('colgroup'); cg.className = 'cw'; t.insertBefore(cg, t.firstChild); }
  cg.innerHTML = widths.map(w => `<col style="width:${w}px">`).join('');
  t.classList.add('cw-fixed');
  t.style.width = widths.reduce((a, b) => a + b, 0) + 'px';
}
function cwSetWidth(t, idx, w) {
  const cols = t.querySelectorAll('colgroup.cw col'); if (!cols[idx]) return;
  cols[idx].style.width = w + 'px';
  t.style.width = [...cols].reduce((a, c) => a + parseFloat(c.style.width), 0) + 'px';
}
function cwRemember(t) {
  const row = cwHeaderRow(t), cols = t.querySelectorAll('colgroup.cw col'); if (!row) return;
  const all = cwAll(), k = cwTableKey(t);
  all[k] = {}; [...row.cells].forEach((th, i) => { if (cols[i]) all[k][cwColKey(th)] = Math.round(parseFloat(cols[i].style.width)); });
  cwSave(all);
}
/* double-click: width that shows the longest value in the column (first 400 rows) */
function cwAutoFit(t, idx) {
  t.classList.add('cw-measure');
  let w = 0;
  [...t.rows].slice(0, 400).forEach(r => { const c = r.cells[idx]; if (c && !c.colSpan || (c && c.colSpan === 1)) w = Math.max(w, c.scrollWidth); });
  t.classList.remove('cw-measure');
  return Math.min(CW_MAX, Math.max(CW_MIN, w + 4));
}

function cwSetup(t) {
  if (t.dataset.cw || t.closest('.no-cw')) return;
  const row = cwHeaderRow(t); if (!row || row.cells.length < 2) return;
  t.dataset.cw = '1';
  const stored = cwAll()[cwTableKey(t)];
  if (stored) cwFreeze(t, stored);
  [...row.cells].forEach((th, idx) => {
    const h = document.createElement('span'); h.className = 'cw-h'; h.title = 'Drag to resize · double-click to fit';
    th.appendChild(h);
    h.addEventListener('click', e => e.stopPropagation());
    h.addEventListener('dblclick', e => {
      e.stopPropagation(); e.preventDefault();
      if (!t.classList.contains('cw-fixed')) cwFreeze(t);
      cwSetWidth(t, idx, cwAutoFit(t, idx)); cwRemember(t);
    });
    h.addEventListener('pointerdown', e => {
      e.stopPropagation(); e.preventDefault();
      if (!t.classList.contains('cw-fixed')) cwFreeze(t);
      const col = t.querySelectorAll('colgroup.cw col')[idx], x0 = e.clientX, w0 = parseFloat(col.style.width);
      document.body.classList.add('cw-dragging'); h.setPointerCapture(e.pointerId);
      const tip = document.createElement('div'); tip.className = 'cw-tip'; document.body.appendChild(tip);
      const move = ev => { const w = Math.min(CW_MAX, Math.max(CW_MIN, Math.round(w0 + ev.clientX - x0))); cwSetWidth(t, idx, w); tip.textContent = w + ' px'; tip.style.left = ev.clientX + 12 + 'px'; tip.style.top = ev.clientY + 12 + 'px'; };
      const up = () => { h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); document.body.classList.remove('cw-dragging'); tip.remove(); cwRemember(t); };
      h.addEventListener('pointermove', move); h.addEventListener('pointerup', up);
    });
  });
  // full text on hover for cells that are cut off
  t.addEventListener('mouseover', e => { const td = e.target.closest('td'); if (td && t.classList.contains('cw-fixed') && td.scrollWidth > td.clientWidth && !td.title) td.title = td.textContent.trim(); });
}
function cwScan(root) { (root || document).querySelectorAll('table').forEach(cwSetup); }
function resetColWidths(scope) {
  const all = cwAll();
  Object.keys(all).forEach(k => { if (!scope || k.startsWith(scope)) delete all[k]; });
  cwSave(all);
  document.querySelectorAll('table.cw-fixed').forEach(t => { if (!scope || cwTableKey(t).startsWith(scope)) { t.classList.remove('cw-fixed'); t.style.width = ''; const cg = t.querySelector('colgroup.cw'); if (cg) cg.remove(); } });
  toast('Column widths reset');
}

/* tables are re-drawn often: set up new ones as they appear */
let cwPending = false;
new MutationObserver(() => { if (cwPending) return; cwPending = true; requestAnimationFrame(() => { cwPending = false; cwScan(); }); })
  .observe(document.body, { childList: true, subtree: true });
window.addEventListener('DOMContentLoaded', () => cwScan());
