'use strict';
/* =====================================================================
   data.js — reference lists, roles, column definitions, sample data.
   All doctor data here is SYNTHETIC. Dates are ISO strings (YYYY-MM-DD).
   ===================================================================== */

/* ---------- date & format helpers ---------- */
const pad = n => String(n).padStart(2, '0');
const isoLocal = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TODAY = isoLocal(new Date());
const CUR_YM = TODAY.slice(0, 7);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const toD = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = toD(s); d.setDate(d.getDate() + n); return isoLocal(d); };
const daysTo = s => s ? Math.round((toD(s) - toD(TODAY)) / 864e5) : null;
const fmt = s => s ? `${s.slice(8, 10)}-${MON[+s.slice(5, 7) - 1]}-${s.slice(0, 4)}` : '—';
const ymLabel = ym => MON[+ym.slice(5) - 1] + ' ' + ym.slice(0, 4);
const ymLong = ym => MONTH_FULL[+ym.slice(5) - 1] + ' ' + ym.slice(0, 4);
const monthEnd = ym => { const [y, m] = ym.split('-').map(Number); return isoLocal(new Date(y, m, 0)); };
const shiftYm = (ym, k) => { const [y, m] = ym.split('-').map(Number); const d = new Date(y, m - 1 + k, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const stamp = () => { const d = new Date(); return isoLocal(d) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); };
const inr = n => n == null || n === '' ? '—' : '₹ ' + Number(n).toLocaleString('en-IN');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const FIRST_YM = '2025-01';

/* ---------- reference lists ---------- */
const SPEC = ['Nephrology', 'Gastroenterology', 'Hepatology', 'Urology', 'Anaesthesiology', 'Radiology', 'General Surgery', 'Cardiology', 'Critical Care', 'Pathology', 'Endocrinology', 'Transplant Surgery'];
const TL = ['Team A — Nephro', 'Team B — Gastro', 'Team C — Surgery', 'Team D — Diagnostics', 'Team E — ICU'];
const LOA_LIST = ['Valid', 'Invalid', 'Agreement Not Available', 'CEO Off. Mail confirmation', 'KMP Invalid'];
const GROUPS = ['Nephrology Group', 'GI Group', 'Surgical Group', 'Diagnostics Group', 'Critical Care Group'];
const AFFIL = ['Gleneagles', 'Independent', 'Medical College', 'Other hospital'];
const BANKS = [['HDFC Bank', 'HDFC'], ['ICICI Bank', 'ICIC'], ['State Bank of India', 'SBIN'], ['Axis Bank', 'UTIB'], ['Kotak Mahindra Bank', 'KKBK']];
const QUALS = ['MBBS, MD', 'MBBS, MS', 'MBBS, DNB', 'MBBS, MD, DM', 'MBBS, MS, MCh', 'MBBS, DMRD', 'MBBS'];
const EMP_TYPES = ['Permanent', 'On call', 'Temporary'];
const INDEM = ['Valid', 'Expired', 'Not available'];

/* Month-wise status of payout (one value per doctor per month) */
const MONTHLY_ST = ['LIVE', 'HOLD', 'LOA PENDING', 'EXPIRED', 'Invalid Contract', 'Inactive'];
const ST_META = {
  'LIVE': { c: 'b-ok', col: '#16a34a', tip: 'Active — payout processed for the month' },
  'HOLD': { c: 'b-pur', col: '#7c3aed', tip: 'Payout on hold (documents / dispute)' },
  'LOA PENDING': { c: 'b-warn', col: '#f59e0b', tip: 'Renewal or agreement awaited' },
  'EXPIRED': { c: 'b-bad', col: '#dc2626', tip: 'LOA expired — no payout' },
  'Invalid Contract': { c: 'b-bad', col: '#7f1d1d', tip: 'Agreement not valid' },
  'Inactive': { c: 'b-grey', col: '#94a3b8', tip: 'Not empanelled / left in this month' },
  '': { c: 'b-grey', col: '#e2e8f0', tip: 'Not recorded' }
};

/* Owners of non-compliances */
const OWNERS = { fin: 'Finance', med: 'Medical Head', hr: 'HR Head' };
const OWNER_BADGE = { fin: 'b-info', med: 'b-pur', hr: 'b-warn' };

/* Document checklist = "attached" columns of the MASTER sheet, with the owner who chases each one */
const DOCS = [
  { t: 'PAN card', o: 'hr' }, { t: 'Cancel cheque', o: 'fin' }, { t: 'Empanelment / Offer letter', o: 'hr' }, { t: 'Resume', o: 'hr' },
  { t: 'MBBS passing', o: 'med' }, { t: 'MBBS degree', o: 'med' }, { t: 'PG passing', o: 'med', pg: 1 }, { t: 'PG degree', o: 'med', pg: 1 },
  { t: 'MMC reg. UG', o: 'med' }, { t: 'MMC reg. PG', o: 'med', pg: 1 }, { t: 'MMC renewal', o: 'med' },
  { t: 'Additional qualification', o: 'med', super: 1 }, { t: 'Professional indemnity', o: 'med' },
  /* not required — every file found in the Doctors Master folder lands in one of these */
  { t: 'LOA / Agreement', o: 'fin', opt: 1 }, { t: 'Experience certificate', o: 'hr', opt: 1 }, { t: 'Education certificates (combined)', o: 'med', opt: 1 },
  { t: 'Aadhaar / ID proof', o: 'hr', opt: 1 }, { t: 'Declarations & forms', o: 'hr', opt: 1 }, { t: 'Photograph', o: 'hr', opt: 1 },
  { t: 'Unlabelled image / scan', o: 'hr', opt: 1 }, { t: 'Combined documents', o: 'hr', opt: 1 }, { t: 'Other', o: 'hr', opt: 1 }
];
const DOC_TYPES = DOCS.map(x => x.t);
const DOC_OWNER = Object.fromEntries(DOCS.map(x => [x.t, x.o]));
/* Which master fields each document proves — used by "Verify against document" */
const DOC_FIELDS = {
  'PAN card': ['pan'], 'Aadhaar / ID proof': ['aadhaar', 'dob', 'address'], 'Cancel cheque': ['bank', 'ifsc', 'bankName', 'acctName'],
  'MMC reg. UG': ['mmcNo', 'ugDegree', 'regCouncil', 'regDate'], 'MMC reg. PG': ['mmcNo', 'pgDegree', 'pgRegNo'], 'MMC renewal': ['mmcNo', 'mmcValid'],
  'Professional indemnity': ['indemDate', 'indemInsurer', 'indemPolicy', 'indemFrom', 'indemTo', 'indemSum'], 'MBBS degree': ['ugDegree', 'ugInstitute', 'ugUniversity', 'ugYear'], 'MBBS passing': ['ugYear'],
  'PG degree': ['pgDegree', 'pgSubject', 'pgInstitute', 'pgUniversity', 'pgYear'], 'PG passing': ['pgYear'],
  'Additional qualification': ['superSpec', 'superInstitute', 'superYear', 'fellowships'], 'Education certificates (combined)': ['ugDegree', 'pgDegree', 'qual'],
  'Resume': ['qual', 'exp', 'dob', 'resumeSummary'], 'LOA / Agreement': ['loa', 'start', 'end'], 'Empanelment / Offer letter': ['empDate', 'empType']
};
const FIELD_DOCS = {}; Object.entries(DOC_FIELDS).forEach(([t, fs]) => fs.forEach(f => (FIELD_DOCS[f] = FIELD_DOCS[f] || []).push(t)));
/* fields whose verification is tracked as a non-compliance (identity, bank, registration, indemnity, LOA) */
const KEY_VERIFY = ['pan', 'aadhaar', 'bank', 'ifsc', 'mmcNo', 'mmcValid', 'indemDate', 'start', 'end', 'ugDegree', 'pgDegree'];
/* Aadhaar check digit (Verhoeff) — catches mistyped numbers */
const aadhaarOk = n => { const d = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]], p = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]]; let c = 0; String(n).split('').reverse().forEach((x, i) => c = d[c][p[i % 8][+x]]); return c === 0; };
/* masking — used ONLY in reports / exports / change log, never in the master screens */
const maskId = (k, v) => v == null || v === '' ? '' : k === 'aadhaar' ? 'XXXX XXXX ' + String(v).slice(-4) : (k === 'pan' || k === 'payeePan') ? 'XXXXXX' + String(v).slice(-4) : 'XXXX' + String(v).slice(-4);
const MASK_IN_REPORTS = ['pan', 'payeePan', 'aadhaar', 'bank'];
/* Phase 2: the server sends PAN / Aadhaar / bank masked ("XXXX…1234"); checks use the facts it sends with them (_pi) */
const isMaskedVal = v => /XXXX|•/.test(String(v ?? ''));
const panFacts = (d, k = 'pan') => { const v = d && d[k]; if (!v) return null; if (!isMaskedVal(v)) return { ok: RE.pan.test(v), type: String(v)[3] }; return (d._pi || {})[k] || { ok: true, type: null }; };
const sameMasked = (a, b) => String(a ?? '') === String(b ?? '') || (!!a && !!b && (isMaskedVal(a) || isMaskedVal(b)) && String(a).replace(/\W/g, '').slice(-4) === String(b).replace(/\W/g, '').slice(-4));
/* 4th letter of a PAN = holder type */
const PAN_HOLDER = { P: 'personal', C: 'company', F: 'firm / LLP', H: 'HUF', A: 'association', T: 'trust', B: 'body of individuals', L: 'local authority', J: 'artificial juridical person', G: 'government' };
const PAYEE_TYPES = ['Self', 'Self (team leader)', 'Team leader'];
/* payments go to the doctor's own PAN unless they are paid through a team leader / company */
const paidDirect = d => d.payeeType !== 'Team leader';

/* document groups used by the Resume & Education tab */
const EDU_DOCS = ['MBBS passing', 'MBBS degree', 'PG passing', 'PG degree', 'Education certificates (combined)'];
const PROF_DOCS = ['Additional qualification', 'MMC reg. UG', 'MMC reg. PG', 'MMC renewal', 'Professional indemnity', 'Experience certificate'];
const hasPG = d => /\b(MD|MS|DNB|DM|MCh|DMRD|DCH|DGO|DA|MDS)\b/.test(d.qual || '');
const hasSuper = d => /\b(DM|MCh)\b/.test(d.qual || '');
const reqDocs = d => DOCS.filter(x => !x.opt && (!x.pg || hasPG(d)) && (!x.super || hasSuper(d))).map(x => x.t);
const UPLOAD_EXT = ['pdf', 'jpg', 'jpeg', 'png', 'jfif', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'txt'];
const MAX_MB = 25;

/* ---------- roles & permissions ---------- */
const PERMS = {
  view: 'View data',
  edit_master: 'Edit / correct master fields',
  upload_docs: 'Upload documents',
  monthly_status: 'Update month-wise status',
  resolve: 'Update non-compliance status (own area)',
  approve: 'Approve changes (checker)',
  manage_users: 'Add / manage users',
  view_sensitive: 'See full PAN / Aadhaar / bank account (each time logged with a reason)'
};
/* scope = which fields & documents the user may change; queue = whose non-compliances land in "My Work" */
const ROLES = {
  'Admin': { perms: Object.keys(PERMS), scope: 'all', queue: 'all', desc: 'Full access including user management' },
  'Finance Controller': { perms: ['view', 'edit_master', 'upload_docs', 'monthly_status', 'resolve', 'approve', 'view_sensitive'], scope: 'all', queue: 'fin', desc: 'Checker for bank, rate, LOA, status and import changes' },
  'Preparer': { perms: ['view', 'edit_master', 'upload_docs', 'monthly_status', 'resolve', 'view_sensitive'], scope: 'all', queue: 'fin', desc: 'Maker — maintains master, uploads, month-wise status' },
  'Medical Head': { perms: ['view', 'edit_master', 'upload_docs', 'resolve'], scope: 'med', queue: 'med', desc: 'Owns MMC registration, qualification and indemnity compliance' },
  'HR Head': { perms: ['view', 'edit_master', 'upload_docs', 'resolve', 'view_sensitive'], scope: 'hr', queue: 'hr', desc: 'Owns empanelment, resume, PAN copy, personal & contact data' },
  'Data Entry Operator': { perms: ['view', 'edit_master', 'upload_docs'], scope: 'all', queue: 'all', desc: 'Adds documents and fixes missing / wrong fields' },
  'Viewer': { perms: ['view'], scope: 'all', queue: 'none', desc: 'Read-only (management)' }
};

/* ---------- MASTER sheet columns ----------
   [key, exact header in MASTER sheet, display label, group, type]
   "doc:<name>" keys read the document checklist. Headers are verbatim (spelling included) so
   templates and exports line up with the hospital workbook. */
const COL_GROUPS = { core: 'Core', loa: 'LOA', bank: 'Bank', docs: 'Documents', qual: 'Qualifications & MMC', edu: 'Resume & Education', contact: 'Contact & personal', indem: 'Indemnity' };
const COLS = [
  ['drCode', 'Dr. Code', 'Dr Code', 'core', 'mono'],
  ['gl', 'Sun Code', 'Sun Code', 'core', 'gl'],
  ['title', 'Title', 'Title', 'core', 'text'],
  ['name', 'Doctor Name', 'Doctor Name', 'core', 'name'],
  ['tl', 'Paying Doctors Name [ Team Leader / Team Name ]', 'Paying Doctor (Team Leader / Team)', 'core', 'text'],
  ['payeeType', 'Payment made to', 'Payment made to', 'core', 'text'],
  ['payeeName', 'Payee (team leader / company)', 'Payee name (team leader / company)', 'core', 'text'],
  ['payeePan', 'Payee PAN', 'Payee PAN (team leader / company)', 'core', 'pan'],
  ['panNote', 'PAN remark', 'PAN remark', 'core', 'text'],
  ['group', 'Doctors Grouping', 'Doctors Grouping', 'core', 'text'],
  ['pan', 'PAN ', 'PAN', 'core', 'pan'],
  ['panLink', 'PAN-Aadhaar Link Status', 'PAN linked to Aadhaar: Linked / Not linked / Unknown (check on the Income Tax portal)', 'core', 'text'],
  ['aadhaar', 'Aadhaar No', 'Aadhaar No', 'core', 'aadhaar'],
  ['doc:PAN card', 'PAN card attached', 'PAN card attached', 'docs', 'yn'],
  ['spec', 'Speciality', 'Speciality', 'core', 'text'],
  ['affil', 'Affiliation', 'Affiliation', 'core', 'text'],
  ['pay', 'Status Of Payout', 'Status of Payout (current month)', 'core', 'pay'],
  ['loa', 'LOA Status', 'LOA Status', 'loa', 'loa'],
  ['start', 'LOA Start', 'LOA Start', 'loa', 'date'],
  ['end', 'LOA End', 'LOA End', 'loa', 'date'],
  ['loaStampNo', 'LOA Stamp / e-Stamp No', 'LOA stamp duty: e-stamp / franking no.', 'loa', 'mono'],
  ['loaStampDate', 'LOA Stamp Date', 'LOA stamp duty: date', 'loa', 'date'],
  ['loaStampAmt', 'LOA Stamp Duty (Rs)', 'LOA stamp duty: amount (Rs)', 'loa', 'num'],
  ['bank', 'BENIFICIARY ACCOUNT NO.', 'Beneficiary Account No.', 'bank', 'masked'],
  ['bankName', 'BENEFICIARY BANK NAME', 'Beneficiary Bank Name', 'bank', 'text'],
  ['branch', 'Bank Branch Code', 'Bank Branch Code', 'bank', 'mono'],
  ['bankAddr', 'Bank Branch Address', 'Bank branch & address', 'bank', 'text'],
  ['ifsc', 'Benificiary IFSC Code', 'Beneficiary IFSC Code', 'bank', 'mono'],
  ['acctName', 'BENEFICIARY ACCOUNT NAME', 'Beneficiary Account Name', 'bank', 'text'],
  ['doc:Cancel cheque', 'Cancel Cheque/ Bank detals attached', 'Cancel Cheque / Bank details attached', 'bank', 'yn'],
  ['doc:Empanelment / Offer letter', 'Empanlement Letter / Offer Letter', 'Empanelment / Offer Letter', 'docs', 'yn'],
  ['empDate', 'empalnelemtn Letter / offer Letter Date', 'Empanelment / Offer Letter Date', 'docs', 'date'],
  ['mobile', 'Contact no', 'Contact No', 'contact', 'text'],
  ['whatsapp', 'WhatsApp No', 'WhatsApp No', 'contact', 'text'],
  ['email', 'Email ID', 'Email ID', 'contact', 'text'],
  ['dpdpNotice', 'DPDP Notice Given On', 'DPDP privacy notice given on', 'contact', 'date'],
  ['dpdpConsent', 'DPDP Consent On', 'DPDP consent recorded on', 'contact', 'date'],
  ['dpdpWithdrawn', 'DPDP Consent Withdrawn On', 'DPDP consent withdrawn on', 'contact', 'date'],
  ['qual', 'Qualification', 'Qualification', 'qual', 'text'],
  ['dob', 'Date of Birth', 'Date of Birth', 'contact', 'date'],
  ['exp', 'Total (In Years)', 'Total Experience (Years)', 'qual', 'num'],
  ['empType', 'Employemnt type Permanent/On call/Temporary', 'Employment Type', 'core', 'emp'],
  ['doc:Resume', 'Resume', 'Resume', 'docs', 'yn'],
  ['doc:MBBS passing', 'MBBS Passing', 'MBBS Passing', 'qual', 'yn'],
  ['doc:MBBS degree', 'MBBS Degree', 'MBBS Degree', 'qual', 'yn'],
  ['doc:PG passing', 'Post Graduate Passing Certificate', 'PG Passing Certificate', 'qual', 'yn'],
  ['doc:PG degree', 'Post Graduate degree certificate', 'PG Degree Certificate', 'qual', 'yn'],
  ['doc:MMC reg. UG', 'MMC Registration Undergraduate', 'MMC Registration – UG', 'qual', 'yn'],
  ['doc:MMC reg. PG', 'MMC Registration Post Graduate', 'MMC Registration – PG', 'qual', 'yn'],
  ['doc:MMC renewal', 'MMC Registration Renewal certificate', 'MMC Renewal Certificate', 'qual', 'yn'],
  ['doc:Additional qualification', 'Additional Qualificaion certificate', 'Additional Qualification Cert.', 'qual', 'yn'],
  ['address', 'Residence Address', 'Residence Address', 'contact', 'text'],
  ['doc:Professional indemnity', 'Copy of PROFESSIONAL INDEMNITY ', 'Professional Indemnity (copy)', 'indem', 'yn'],
  ['indemDate', 'Date of PROFESSIONAL INDEMNITY ', 'Professional Indemnity Date', 'indem', 'date'],
  ['indemnity', 'Indemnity', 'Indemnity', 'indem', 'indem'],
  ['indemInsurer', 'Indemnity Insurer', 'Indemnity insurer', 'indem', 'text'],
  ['indemPolicy', 'Indemnity Policy No', 'Indemnity policy number', 'indem', 'mono'],
  ['indemFrom', 'Indemnity Valid From', 'Indemnity valid from', 'indem', 'date'],
  ['indemTo', 'Indemnity Valid To', 'Indemnity valid to (expiry)', 'indem', 'date'],
  ['indemSum', 'Indemnity Sum Insured (Rs)', 'Indemnity sum insured (Rs)', 'indem', 'num'],
  ['remarks', 'Remarks', 'Remarks', 'core', 'text'],
  ['mmcNo', 'MMC Registration Number', 'MMC Registration Number', 'qual', 'mono'],
  ['mmcValid', 'Registration Valid upto', 'Registration Valid Upto', 'qual', 'date'],
  ['ptec', 'PTEC Number (Prof. Tax)', 'PTEC Number', 'qual', 'mono'],
  ['mmcWebCheck', 'MMC Website Check', 'MMC website check (derived)', 'qual', 'text'],
  ['regCouncil', 'Registration Council', 'Registration council (MMC / other)', 'qual', 'text'],
  ['regDate', 'Registration Date', 'Registration date', 'qual', 'date'],
  ['pgRegNo', 'PG / Additional Qualification Registration (No, Date)', 'PG / additional qualification registration (no, date)', 'qual', 'text'],
  /* NEW columns — resume, education certificates and professional qualifications (not in the original MASTER sheet) */
  ['resumeDate', 'Resume / CV Date', 'Latest CV on file (date)', 'edu', 'date'],
  ['resumeSummary', 'Resume Summary', 'Resume summary (key experience)', 'edu', 'text'],
  ['ugDegree', 'UG Degree', 'UG degree', 'edu', 'text'],
  ['ugInstitute', 'UG College / University', 'UG college / university', 'edu', 'text'],
  ['ugUniversity', 'UG Awarding University', 'UG awarding university', 'edu', 'text'],
  ['ugYear', 'UG Year of Passing', 'UG year of passing', 'edu', 'num'],
  ['pgDegree', 'PG Degree / Diploma', 'PG degree / diploma', 'edu', 'text'],
  ['pgSubject', 'PG Subject', 'PG subject', 'edu', 'text'],
  ['pgInstitute', 'PG College / University', 'PG college / university', 'edu', 'text'],
  ['pgUniversity', 'PG Awarding University / Board', 'PG awarding university / board', 'edu', 'text'],
  ['pgYear', 'PG Year of Passing', 'PG year of passing', 'edu', 'num'],
  ['superSpec', 'Super Speciality (DM / MCh)', 'Super speciality (DM / MCh)', 'edu', 'text'],
  ['superInstitute', 'Super Speciality Institute', 'Super speciality institute', 'edu', 'text'],
  ['superYear', 'Super Speciality Year', 'Super speciality year', 'edu', 'num'],
  ['fellowships', 'Fellowships / Additional Qualifications', 'Fellowships / additional qualifications', 'edu', 'text'],
  ['memberships', 'Professional Memberships', 'Professional memberships', 'edu', 'text'],
  ['cvInstitutions', 'Institutions in CV', 'Institutions named in CV', 'edu', 'text']
].map(([key, src, label, grp, type]) => ({ key, src, label, grp, type }));
const COL = Object.fromEntries(COLS.map(c => [c.key, c]));

/* Changes to these fields never apply directly — they go to the Finance Controller (maker-checker) */
const SENSITIVE = ['drCode', 'gl', 'pan', 'aadhaar', 'bank', 'bankName', 'branch', 'bankAddr', 'ifsc', 'acctName', 'loa', 'start', 'end', 'indemFrom', 'indemTo', 'indemSum', 'regCouncil'];
/* Who may correct which field (Medical Head / HR Head are limited to their area) */
const FIELD_OWNER = { ptec: 'hr', panLink: 'fin', dpdpNotice: 'hr', dpdpConsent: 'hr', dpdpWithdrawn: 'hr', loaStampNo: 'fin', loaStampDate: 'fin', loaStampAmt: 'fin', aadhaar: 'hr', qual: 'med', exp: 'med', mmcNo: 'med', mmcValid: 'med', indemDate: 'med', indemnity: 'med', mobile: 'hr', whatsapp: 'hr', email: 'hr', dob: 'hr', address: 'hr', empDate: 'hr', empType: 'hr',
  resumeDate: 'hr', resumeSummary: 'hr', cvInstitutions: 'hr', memberships: 'med', fellowships: 'med',
  ugDegree: 'med', ugInstitute: 'med', ugYear: 'med', pgDegree: 'med', pgSubject: 'med', pgInstitute: 'med', pgYear: 'med', superSpec: 'med', superInstitute: 'med', superYear: 'med' };
const REQUIRED_NEW = ['drCode', 'name', 'tl', 'spec', 'empType'];

/* ---------- validation patterns ---------- */
const RE = {
  aadhaar: /^[2-9]\d{11}$/, pan: /^[A-Z]{5}\d{4}[A-Z]$/, ifsc: /^[A-Z]{4}0[A-Z0-9]{6}$/, gl: /^\d{11}$/, bank: /^\d{9,18}$/,
  email: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/, mobile: /^[6-9]\d{9}$/,
  whatsapp: /^([6-9]\d{9}|\+\d{10,15})$/
};

/* ---------- contact verification ---------- */
const VCH = {
  email: { label: 'Email', ch: 'Email', how: 'Doctor replies YES / NO to a confirmation email (or clicks the link)', ttlH: 72 },
  mobile: { label: 'Mobile', ch: 'SMS', how: 'Doctor taps the link in an SMS — confirms automatically (OTP as fallback)', ttlH: 0.5 },
  whatsapp: { label: 'WhatsApp', ch: 'WhatsApp', how: 'Doctor receives a 6-digit code on WhatsApp and shares it with you', ttlH: 1 / 6 }
};
const VST = { 'Verified': 'b-ok', 'Pending': 'b-info', 'Not verified': 'b-grey', 'Expired': 'b-warn', 'Failed': 'b-bad', 'Rejected': 'b-bad', 'No value': 'b-grey' };
const VIC = { 'Verified': '✓', 'Pending': '⏳', 'Not verified': '?', 'Expired': '⌛', 'Failed': '✗', 'Rejected': '✗', 'No value': '' };
const EMAIL_TYPO = { 'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gamil.com': 'gmail.com', 'gmail.co': 'gmail.com', 'gmail.con': 'gmail.com', 'gnail.com': 'gmail.com', 'gmail.in': 'gmail.com', 'yaho.com': 'yahoo.com', 'yahoo.co': 'yahoo.com', 'yahooo.com': 'yahoo.com', 'hotmial.com': 'hotmail.com', 'hotmail.co': 'hotmail.com', 'outlok.com': 'outlook.com', 'outlook.co': 'outlook.com', 'rediffmail.co': 'rediffmail.com', 'redifmail.com': 'rediffmail.com' };
const DISPOSABLE = ['mailinator.com', 'yopmail.com', 'tempmail.com', '10minutemail.com', 'guerrillamail.com', 'trashmail.com', 'sharklasers.com'];

/* ---------- sample data ---------- */
function seedState() {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = a => a[Math.floor(rnd() * a.length)];
  const FN = ['Aarav', 'Meera', 'Rohan', 'Priya', 'Vikram', 'Anjali', 'Sameer', 'Kavita', 'Nikhil', 'Sneha', 'Rahul', 'Pooja', 'Arjun', 'Neha', 'Kunal', 'Ritu', 'Aditya', 'Shreya', 'Manish', 'Divya', 'Harsh', 'Isha', 'Varun', 'Tanvi'];
  const LN = ['Mehta', 'Kulkarni', 'Shah', 'Iyer', 'Deshpande', 'Rao', 'Joshi', 'Nair', 'Patil', 'Gupta', 'Kapoor', 'Menon', 'Bhat', 'Sawant', 'Pillai', 'Chavan', 'Reddy', 'Banerjee'];
  const LOA_W = ['Valid', 'Valid', 'Valid', 'Valid', 'Valid', 'Valid', 'Invalid', 'Agreement Not Available', 'CEO Off. Mail confirmation', 'KMP Invalid'];
  const hex = n => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(rnd() * 16)]).join('');
  const doctors = [], monthly = {}, files = {};

  for (let i = 0; i < 120; i++) {
    const type = i < 22 ? 'Fixed' : (i < 116 ? 'Visiting' : 'Locum');
    const name = pick(FN) + ' ' + pick(LN);
    const loa = pick(LOA_W);
    const end = loa === 'Agreement Not Available' ? null : addDays(TODAY, Math.floor(rnd() * 560) - 170);
    const start = end ? addDays(end, -365 * (rnd() > .5 ? 3 : 1)) : null;
    const hasPan = rnd() > .06, hasBank = rnd() > .08, hasGl = rnd() > .05;
    const qual = rnd() > .03 ? pick(QUALS) : null;
    const d = {
      id: 'DM-' + (10001 + i), rec: 'Active', title: 'Dr.',
      drCode: 'DR' + (4100 + i * 3), gl: hasGl ? '3405840' + (5000 + Math.floor(rnd() * 4999)) : null,
      his: rnd() > .12 ? 'HIS' + (200300 + i * 7) : null, oracle: null,
      name, type, spec: pick(SPEC), tl: pick(TL), group: pick(GROUPS), affil: pick(AFFIL),
      pan: hasPan ? 'ABCPX' + (1000 + Math.floor(rnd() * 8999)) + 'K' : null,
      bank: null, bankName: null, branch: null, ifsc: null, acctName: null,
      loa, start, end, pay: null,
      retainer: type === 'Fixed' ? Math.round(150 + rnd() * 450) * 1000 : null,
      mg: type === 'Fixed' && rnd() > .6 ? Math.round(rnd() * 200) * 1000 : null,
      mmcNo: rnd() > .03 ? 'MMC-' + (2000 + Math.floor(rnd() * 25)) + '/' + (10000 + i) : null,
      mmcValid: addDays(TODAY, Math.floor(rnd() * 900) - 110),
      email: rnd() > .06 ? 'doctor' + (i + 1) + '@example.test' : null,
      mobile: rnd() > .04 ? '98' + String(20000000 + i * 7919).slice(-8) : null,
      qual, dob: rnd() > .08 ? addDays('1958-01-01', Math.floor(rnd() * 12500)) : null,
      exp: null, empType: type === 'Fixed' ? 'Permanent' : pick(['On call', 'On call', 'Temporary']),
      address: rnd() > .05 ? 'Flat ' + (101 + i) + ', Sample Residency, Mumbai 4000' + String(10 + i % 90).padStart(2, '0') : null,
      empDate: null, indemDate: null, indemnity: 'Not available', remarks: pick(['', '', '', '', 'Bank change pending', 'Renewal under process', 'Resume awaited']),
      docs: {}
    };
    d.whatsapp = d.mobile && rnd() > .25 ? (rnd() > .15 ? d.mobile : '97' + String(30000000 + i * 4513).slice(-8)) : null;
    d.verify = {};
    const vAt = () => addDays(TODAY, -Math.floor(rnd() * 200) - 1) + ' 1' + Math.floor(rnd() * 8) + ':0' + Math.floor(rnd() * 9);
    if (d.email) { const x = rnd(); if (x < .45) d.verify.email = { status: 'Verified', value: d.email, verifiedAt: vAt(), verifiedBy: 'hr.head', method: 'Email reply' }; else if (x < .55) { const ref = hex(6).toUpperCase(); d.verify.email = { status: 'Pending', value: d.email, sentAt: addDays(TODAY, -1) + ' 11:30', sentMs: Date.now() - 864e5, sentBy: 'hr.head', expires: Date.now() + 2 * 864e5, token: hex(24), ref, attempts: 0 }; } }
    if (d.mobile && rnd() < .55) d.verify.mobile = { status: 'Verified', value: d.mobile, verifiedAt: vAt(), verifiedBy: 'preparer.1', method: 'SMS link (auto)' };
    if (d.whatsapp && rnd() < .35) d.verify.whatsapp = { status: 'Verified', value: d.whatsapp, verifiedAt: vAt(), verifiedBy: 'hr.head', method: 'WhatsApp OTP' };
    d.exp = d.dob ? Math.max(2, Math.floor((toD(TODAY) - toD(d.dob)) / 3.156e10) - 27) : null;
    if (hasBank) { const b = pick(BANKS); d.bank = '••••' + (1000 + Math.floor(rnd() * 8999)); d.bankName = b[0]; d.ifsc = b[1] + '000' + String(1000 + i * 13).slice(-4); d.branch = String(1000 + i * 17).slice(-4); d.acctName = name.replace('Dr. ', '').toUpperCase(); }
    DOC_TYPES.forEach(t => d.docs[t] = rnd() > (t === 'Professional indemnity' ? .4 : t.startsWith('PG') || t.startsWith('MMC') ? .25 : .12));
    if (!hasPan) d.docs['PAN card'] = false;
    if (!hasBank) d.docs['Cancel cheque'] = false;
    if (d.docs['Empanelment / Offer letter'] && rnd() > .1) d.empDate = addDays(start || TODAY, -20 - i % 40);
    if (d.docs['Professional indemnity']) { d.indemDate = addDays(TODAY, Math.floor(rnd() * 500) - 120); d.indemnity = d.indemDate < TODAY ? 'Expired' : 'Valid'; }

    // stored files (sample placeholders) for every document marked attached — a few deliberately missing
    files[d.id] = {};
    DOC_TYPES.forEach(t => {
      if (d.docs[t] && rnd() > .03) files[d.id][t] = [{ v: 1, name: t.replace(/[^A-Za-z0-9]+/g, '_') + '_' + d.drCode + '.pdf', size: 80000 + Math.floor(rnd() * 900000), mime: 'application/pdf', sha: hex(64), by: 'seed import', at: (start || '2026-04-01') + ' 09:00', key: null, sample: true, expiry: t === 'Professional indemnity' ? d.indemDate : null }];
    });

    // month-wise status history (as recorded in the monthly payout sheets)
    monthly[d.id] = {};
    for (let ym = FIRST_YM; ym <= CUR_YM; ym = shiftYm(ym, 1)) {
      const ms = ym + '-01', me = monthEnd(ym);
      let s, r = '';
      if (d.start && d.start > me) s = 'Inactive';
      else if (loa === 'Agreement Not Available') s = 'LOA PENDING';
      else if (loa === 'Invalid' || loa === 'KMP Invalid') s = 'Invalid Contract';
      else if (d.end < ms) s = rnd() > .1 ? 'EXPIRED' : 'LIVE';            // a few deliberate mismatches
      else s = 'LIVE';
      if (s === 'LIVE' && rnd() < .05) { s = 'HOLD'; r = pick(['Documents pending', 'Bill dispute', 'Bank details under verification']); }
      if (s === 'EXPIRED' && rnd() < .3) { s = 'LOA PENDING'; r = 'Renewal under signature'; }
      monthly[d.id][ym] = { s, r, by: 'payout sheet', at: monthEnd(ym) + ' 18:00' };
    }
    d.pay = monthly[d.id][CUR_YM].s;
    doctors.push(d);
  }
  // deliberate code problems for the mapping / debug screens
  doctors[14].gl = doctors[15].gl;
  doctors[30].gl = '340584057';
  doctors[44].drCode = doctors[45].drCode;

  const users = [
    ['u1', 'Admin User', 'admin', 'Admin'], ['u2', 'Finance Controller', 'fin.controller', 'Finance Controller'],
    ['u3', 'Preparer One', 'preparer.1', 'Preparer'], ['u4', 'Medical Head', 'medical.head', 'Medical Head'],
    ['u5', 'HR Head', 'hr.head', 'HR Head'], ['u6', 'Data Entry One', 'dataentry.1', 'Data Entry Operator'],
    ['u7', 'Management Viewer', 'mgmt.view', 'Viewer']
  ].map(([id, name, username, role]) => ({ id, name, username, role, perms: [...ROLES[role].perms], scope: ROLES[role].scope, queue: ROLES[role].queue, docScope: [], active: true, login: id === 'u3' || id === 'u6' ? 'Local' : 'AD', created: '2026-04-01' }));

  const fx = doctors.find(d => d.type === 'Fixed' && d.retainer);
  const approvals = [
    { id: 'CR-0142', kind: 'edit', title: 'Bank details change', docId: doctors[3].id, by: 'preparer.1', at: addDays(TODAY, -1) + ' 16:40', reason: 'Doctor changed bank — cancelled cheque uploaded', status: 'Pending',
      changes: [{ key: 'bank', old: doctors[3].bank, neu: '••••9182' }, { key: 'ifsc', old: doctors[3].ifsc, neu: 'HDFC0004521' }, { key: 'bankName', old: doctors[3].bankName, neu: 'HDFC Bank' }] },
    { id: 'CR-0143', kind: 'edit', title: 'LOA renewal dates', docId: fx.id, by: 'preparer.1', at: TODAY + ' 10:05', reason: 'Renewed LOA signed', status: 'Pending',
      changes: [{ key: 'end', old: fx.end, neu: addDays(fx.end || TODAY, 365 * 3) }, { key: 'loa', old: fx.loa, neu: 'Valid' }] }
  ];
  const audit = [
    { at: addDays(TODAY, -1) + ' 16:40', user: 'preparer.1', role: 'Preparer', act: 'REQUEST', doc: doctors[3].drCode, field: 'Bank details', o: doctors[3].bank, n: '••••9182', reason: 'CR-0142' },
    { at: addDays(TODAY, -2) + ' 15:12', user: 'preparer.1', role: 'Preparer', act: 'UPDATE', doc: doctors[12].drCode, field: 'Speciality', o: 'Radiology', n: doctors[12].spec, reason: 'Corrected as per offer letter' },
    { at: addDays(TODAY, -3) + ' 11:02', user: 'hr.head', role: 'HR Head', act: 'UPLOAD', doc: doctors[2].drCode, field: 'Resume', o: '', n: 'v1', reason: '' },
    { at: addDays(TODAY, -5) + ' 10:44', user: 'admin', role: 'Admin', act: 'USER-CREATE', doc: '', field: 'dataentry.1', o: '', n: 'Data Entry Operator', reason: 'New joiner in finance team' },
    { at: addDays(TODAY, -6) + ' 02:00', user: 'system', role: 'System', act: 'BACKUP', doc: '', field: 'nightly', o: '', n: 'ok', reason: '' }
  ];
  return { v: 2, doctors, monthly, files, users, approvals, audit, track: {}, imports: [], outbox: [], msg: { mode: 'demo', publicUrl: '' }, seq: { cr: 144, imp: 32, doc: 0 }, session: 'u2' };
}

/* ---------- real data from the Doctors Master folder (master_data.js, built by tools/build_database.py) ---------- */
const MD = window.MASTER_DATA || null;
const REAL = !!MD;
const IMG_EXT = ['jpg', 'jpeg', 'png', 'jfif', 'gif', 'bmp', 'webp'];
const mimeFromName = n => { const e = (n.split('.').pop() || '').toLowerCase(); return IMG_EXT.includes(e) ? 'image/' + (e === 'jpg' || e === 'jfif' ? 'jpeg' : e) : e === 'pdf' ? 'application/pdf' : /^(txt|csv)$/.test(e) ? 'text/plain' : /^html?$/.test(e) ? 'text/html' : 'application/octet-stream'; };
const fileUrl = p => '/files/' + p.split('/').map(encodeURIComponent).join('/');
if (REAL) {   // real speciality list for drop-downs
  const sp = [...new Set(MD.doctors.flatMap(d => (d.spec_all || '').split(';').map(s => s.trim())).filter(Boolean))].sort();
  SPEC.splice(0, SPEC.length, ...sp);
  const uniq = k => [...new Set(MD.doctors.map(d => d[k]).filter(Boolean))].sort();
  [[TL, 'team_leader'], [GROUPS, 'grouping'], [AFFIL, 'affiliation']].forEach(([list, k]) => { const v = uniq(k); if (v.length) list.splice(0, list.length, ...v); });
}
/* database column -> app field, for values imported from the MASTER workbook */
const IMPORT_MAP = { dr_code: 'drCode', sun_code: 'gl', team_leader: 'tl', grouping: 'group', pan: 'pan', affiliation: 'affil', loa_status: 'loa',
  loa_start: 'start', loa_end: 'end', bank_name: 'bankName', branch: 'branch', ifsc: 'ifsc', account_name: 'acctName', mobile: 'mobile', email: 'email',
  dob: 'dob', address: 'address', mmc_no: 'mmcNo', mmc_valid: 'mmcValid', indemnity_date: 'indemDate', experience_years: 'exp', qual: 'qual',
  ug_degree: 'ugDegree', ug_institute: 'ugInstitute', ug_year: 'ugYear', pg_degree: 'pgDegree', pg_institute: 'pgInstitute', pg_year: 'pgYear',
  super_spec: 'superSpec', super_institute: 'superInstitute', super_year: 'superYear', fellowships: 'fellowships', spec: 'spec', bank_account: 'bank', payee_type: 'payeeType', payee_name: 'payeeName', payee_pan: 'payeePan', pan_note: 'panNote' };
const SRC_SHORT = s => /MASTER/.test(s) ? 'MASTER sheet' : /Sun Master/.test(s) ? 'Sun Master' : 'older sheet: ' + s.replace(' (older sheet)', '');

/* Files found in each doctor's folder, as document versions. Rebuilt on every load (never saved in the browser).
   overrides = { '<path>': '<document type>' } — corrections made by users in the app. */
function folderFiles(overrides) {
  const out = {};
  if (!REAL) return out;
  MD.doctors.forEach(d => {
    const m = out[d.id] = {};
    d.files.forEach(([type, name, path, size, modified, sha, conf, rule]) => {
      const t = (overrides && overrides[path]) || type;
      (m[t] = m[t] || []).push({ name, path, size, mime: mimeFromName(name), sha: sha || '—', by: 'Doctors Master folder', at: modified + ' 00:00', conf: overrides && overrides[path] ? 'user' : conf, rule: overrides && overrides[path] ? 'Re-classified by user' : rule, folder: 1 });
    });
    Object.values(m).forEach(vs => vs.sort((a, b) => a.at.localeCompare(b.at)).forEach((v, i) => v.v = i + 1));
  });
  return out;
}

/* Doctor record from the folder. Fields that the folder cannot tell us (codes, bank, LOA dates, contacts) stay empty
   and show up as non-compliances for the owners to fill in. */
function doctorFromMaster(m) {
  return {
    id: m.id, rec: 'Active', folder: m.folder, drCode: '', gl: null, his: null, oracle: null,
    ...splitTitle(m.name, m.title), type: m.type || 'Visiting', spec: m.spec, specAll: m.spec_all, tl: null, group: null, affil: null,
    pan: null, bank: null, bankName: null, branch: null, ifsc: null, acctName: null,
    loa: null, start: null, end: null, pay: null, retainer: null, mg: null,
    mmcNo: null, mmcValid: null, email: null, mobile: null, whatsapp: null, qual: m.qual, dob: null, exp: null,
    empType: m.type === 'Fixed' ? 'Permanent' : null, address: null, empDate: null, indemDate: null, indemnity: null,
    remarks: [m.source_status, m.possible_duplicate_of ? 'Possible duplicate of ' + m.possible_duplicate_of : '', m.payout_status === 'KMP' ? 'KMP — as per MASTER sheet' : '', m.loa_note ? 'LOA: ' + m.loa_note : '', m.pan_note || ''].filter(Boolean).join(' · '),
    resumeDate: m.resume_date, resumeSummary: null, ugDegree: m.ug_degree, ugInstitute: null, ugYear: null,
    pgDegree: m.pg_degree, pgSubject: null, pgInstitute: null, pgYear: null, superSpec: m.super_spec, superInstitute: null, superYear: null,
    fellowships: m.fellowships, memberships: null, cvInstitutions: m.cv_institutions,
    qualSource: m.qual_source, loaHint: m.loa_hint, loaHintFile: m.loa_hint_file, dup: m.possible_duplicate_of,
    docs: {}, verify: {}, ...importedFields(m)
  };
}
/* values from the MASTER workbook (codes, LOA, bank, contacts...) with where each came from */
function importedFields(m) {
  const o = { masterName: m.master_name || null, matchNote: m.match_note || null, noFolder: !!m.no_folder, groupCode: m.group_code || null,
    payeeId: m.payee_id || null, teamSize: m.team_size || null, loaNote: m.loa_note || null, payoutStatus: m.payout_status || null, mmcCouncil: m.mmc_council || null, src: {} };
  Object.entries(IMPORT_MAP).forEach(([k, f]) => { if (m[k] != null && m[k] !== '' && m.src && m.src[k]) { o[f] = m[k]; o.src[f] = SRC_SHORT(m.src[k]); } });

  if (o.indemDate) o.indemnity = o.indemDate < TODAY ? 'Expired' : 'Valid';
  if (o.payoutStatus === 'KMP') o.remarksAdd = 'KMP (key managerial person) — as per MASTER sheet';
  return o;
}

function realState() {
  const doctors = MD.doctors.map(doctorFromMaster);
  const users = seedState().users;
  return { v: 2, real: MD.builtAt, doctors, monthly: holdMonthly(), files: {}, reclass: {}, users, approvals: [],
    audit: [{ at: stamp(), user: 'system', role: 'System', act: 'IMPORT', doc: '', field: 'Doctors Master folder', o: '', n: doctors.length + ' doctors', reason: 'Database built ' + MD.builtAt.replace('T', ' ') }],
    track: {}, imports: [], outbox: [], msg: { mode: 'demo', publicUrl: '' }, seq: { cr: 1, imp: 1, doc: 0 }, session: 'u2' };
}

/* "Status Of Payout" = Hold in the MASTER sheet -> HOLD for the current month (no other month-wise status is invented) */
function holdMonthly(existing) {
  const mo = existing || {};
  MD.doctors.filter(m => /^hold$/i.test(m.payout_status || '')).forEach(m => {
    mo[m.id] = mo[m.id] || {};
    if (!mo[m.id][CUR_YM]) mo[m.id][CUR_YM] = { s: 'HOLD', r: 'Status of payout = Hold in MASTER sheet', by: 'MASTER sheet', at: stamp() };
  });
  return mo;
}

/* "Dr." lives in its own Title column; the Doctor Name column holds the name only */
const TITLES_ALLOWED = ['Dr.', 'Prof. Dr.', 'Prof.', 'Mr.', 'Ms.', 'Mrs.'];
function splitTitle(name, title) {
  const m = String(name || '').match(/^\s*(prof\.?\s+dr\.?|dr\.?|prof\.?|doctor)\s+/i);
  if (!m) return { title: title || null, name: String(name || '').trim() };
  const t = /prof/i.test(m[1]) ? (/dr/i.test(m[1]) ? 'Prof. Dr.' : 'Prof.') : 'Dr.';
  return { title: title || t, name: String(name).slice(m[0].length).trim() };
}
const fullName = d => d ? [d.title, d.name].filter(Boolean).join(' ') : '';
