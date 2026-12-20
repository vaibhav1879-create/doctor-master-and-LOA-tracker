# Compliance Register — Doctor Master & LOA Tracker

Centre for Digestive and Kidney Diseases, Gleneagles Hospital, Parel, Mumbai
Prepared: 20-Dec-2026 · Status: **development stage** · Owner: Finance Controller

> This register maps Indian laws and standards to the controls built into the application. It supports, and does not
> replace, review by the hospital's legal, tax, IT-security and DPO/privacy teams. Section numbers and dates should be
> confirmed by them before go-live. Status: ✅ in place · 🟡 partly in place · ⛔ gap (planned).

## 1. Digital Personal Data Protection Act, 2023 and DPDP Rules, 2025

Most duties under the Rules apply from about May 2027. The app is built to meet them before that.

| Requirement | Control in the app | Status |
|---|---|---|
| Notice before collecting personal data (s.5, Rule 3) | Per doctor: date notice given + notice version (Legal Compliance → DPDP notice & consent) | ✅ register; notice text to be approved by Legal |
| Lawful basis: consent or legitimate use (s.6, s.7) | Consent date and method recorded per doctor; withdrawal recorded | ✅ register |
| Purpose limitation / minimum data | Aadhaar optional, not a condition of empanelment; only the fields in the MASTER sheet are kept | 🟡 policy to confirm |
| Reasonable security safeguards (s.8(5), Rule 6) | Encryption at rest (Windows DPAPI); sign-in with lockout; role-based access; PAN / Aadhaar / bank masked **by the server** — browsers never receive full values, a masked value can never overwrite a real one; full values only to Admin / Finance Controller / Preparer / HR Head: a reason opens a 10-minute window held by the server, then full values are sent **one doctor at a time** (when that doctor is opened). Every grant and every doctor viewed is written to the access log, which is hash-chained (`/api/access-log` → chain check); daily backups | ✅ |
| Breach intimation to the Board and the people affected, without delay; detailed report within 72 hours (s.8(6), Rule 7) | Incident & breach register with the 72-hour deadline computed and shown as overdue | ✅ register; reporting itself is manual |
| Erasure when the purpose ends, unless law requires retention (s.8(7), Rule 8) | Retention schedule (below); soft-delete only, records retained for statutory periods | 🟡 erasure workflow after the retention period planned |
| Grievance redressal and contact person (s.8(9)-(10), Rule 14 — 90 days) | Data-principal request register (access, correction, erasure, grievance, nomination) with due dates | ✅ register |
| Rights of the data principal (s.11–14) | Same register; correction goes through maker-checker | ✅ |
| Logs kept at least one year (Rule 6) | Change log is append-only, kept for 8 years (see §6) | ✅ |

## 2. Aadhaar Act, 2016, Aadhaar regulations and UIDAI directions

| Requirement | Control | Status |
|---|---|---|
| Aadhaar number shown only masked (last 4 digits) | Masked on every screen, report, export sheet of approvals and change log; full number shown only to permitted roles on request, with a logged reason | ✅ (fixed 20-Dec-2026) |
| Aadhaar cannot be made mandatory by a private entity (Puttaswamy, 2018; s.57 read down) | Aadhaar is optional; PAN / passport / driving licence accepted as ID proof | 🟡 confirm in the empanelment form |
| Aadhaar numbers stored in an encrypted Aadhaar Data Vault with reference keys (UIDAI circular, 2017) | Separate `aadhaar_vault` table, encrypted with its own DPAPI key; doctor records and approval requests hold only a reference key (`ADV-…`) and the last 4 digits. 238 numbers moved on 20-Dec-2026 (backup taken first) | ✅ |
| Copies of Aadhaar cards masked | Scanned copies stored as received | ⛔ masking of the first 8 digits on stored copies planned |

## 3. Information Technology Act, 2000, SPDI Rules 2011 and CERT-In Directions (28-Apr-2022)

| Requirement | Control | Status |
|---|---|---|
| Sensitive personal data (passwords, financial information such as bank account) protected by reasonable security practices (s.43A, SPDI Rules 3, 8) | Same as DPDP safeguards; passwords hashed (PBKDF2, 200,000 rounds); bank details change only through maker-checker | ✅ (s.43A is to be replaced by DPDP) |
| Report cyber incidents to CERT-In within 6 hours | Incident register shows the 6-hour CERT-In deadline | ✅ register |
| Keep ICT logs for 180 days, in India | Server log and change log kept on the hospital server (India) | ✅ |
| Synchronise clocks with NTP (NIC / NPL) | Server uses the Windows time service | 🟡 IT to point it to an Indian NTP server |

## 4. Income-tax: TDS on professional fees, PAN

Income-tax Act, 1961 s.194J, s.206AA; the corresponding sections of the Income-tax Act, 2025 apply from 1-Apr-2026. Confirm with the tax team.

| Requirement | Control | Status |
|---|---|---|
| PAN of the payee recorded; without PAN, TDS at the higher rate | "PAN missing — TDS at higher rate" raised for every directly paid doctor; team payments check the payee's PAN | ✅ |
| PAN valid format; payee PAN for team payments | Format check; PAN-card match on file; team leader / company PAN | ✅ |
| TDS deduction, deposit and Form 16A | Outside this app (payout system); payout status is read-only here | n/a |

## 5. Medical regulation and accreditation

| Requirement | Control | Status |
|---|---|---|
| Practise only with a valid state-council registration (NMC Act 2019; Maharashtra Medical Council Act 1965) | MMC number and validity per doctor; expiry flagged; checked at source on the MMC public Doctor Search | ✅ |
| NABH: credentialing and privileging, primary-source verification, periodic re-credentialing | Documents per doctor with versions and hashes; MMC verified at source; auto-verify of documents; expiry tracking of MMC, indemnity and LOA | ✅ / 🟡 privileging-committee approval record planned |
| Professional indemnity (NABH, contractual) | Insurer, policy, period, sum insured; expiry flagged | ✅ |

## 6. Contracts, stamp duty and records

| Requirement | Control | Status |
|---|---|---|
| LOA / agreement properly stamped (Maharashtra Stamp Act, 1958) | Stamp duty fields on the LOA: e-stamp / franking number, date, amount | ✅ fields; values to be entered |
| LOA terms changed only with approval (internal control) | LOA, dates, bank, PAN, codes: maker-checker enforced on the server | ✅ |
| Audit trail that cannot be switched off or altered; kept 8 years (Companies Act 2013 s.128(5); Companies (Accounts) Rules 3(1) — good practice for data that feeds payments) | Append-only change log enforced by the server; tamper-evident hash chain with a verify check; monthly backups kept 8 years | ✅ |
| Documents kept with integrity | SHA-256 hash and version history per file; soft-delete only | ✅ |

## 7. Retention schedule

| Record | Kept for | Basis |
|---|---|---|
| Doctor master and documents | While empanelled + 8 years | Companies Act s.128(5); Income-tax (assessment / reopening periods) |
| LOA / agreements | Term + 8 years | Limitation Act (3 years) + tax and audit |
| Change log, approvals | 8 years | Companies (Accounts) Rules 3(1) |
| Server access logs | 1 year minimum (180 days CERT-In) | DPDP Rules, CERT-In |
| Data-principal requests, incidents | 8 years | Accountability |

## 8. Open items before go-live

1. Legal to approve the DPDP notice text and the consent form; decide whether the hospital is a Significant Data Fiduciary.
2. IT security: TLS certificate, Indian NTP source, vulnerability scan, backup restore test.
3. Aadhaar data vault and server-side masking: done 20-Dec-2026 (per-doctor full view and access-log chain added the same day). Still open: masked copies of scanned Aadhaar cards (first 8 digits); one document file name in the doctors' folder contains a full Aadhaar number (rename it at the source); daily backups made **before** 20-Dec-2026 still hold full Aadhaar numbers (encrypted) — **decision 20-Dec-2026: kept for now** (they stay DPAPI-encrypted on the server; review again before go-live), as is the safety copy `database\backups\before-phase2-vault_2026-12-20_1141.db`.
4. Switch document- and website-derived values back to **manual review** (development-stage auto-approval ends).
5. Privileging-committee approval record (NABH).

## 9. Added 20-Dec-2026 (security, statutory and master-data pass)
- **Full view:** per doctor, server-held 10-minute window, every view logged and chained (`/api/sensitive/grant`, `/api/sensitive/doctor`).
- **Expiry warnings:** MMC registration due within 60 days, indemnity expiring within 30 days, shown on the Legal Compliance overview.
- **PAN-Aadhaar linking:** new field `panLink` (Linked / Not linked / Unknown). Status is still to be recorded from the Income Tax portal by Tax; 630 doctors with a PAN are not yet marked 'Linked'.
- **Master data:** the export writes a work list (`reports\Master_WorkQueue_<date>.csv`) with one line per open check, an owner, a status column, and PAN / bank / Aadhaar masked. 29 doctors have a High data issue; 1,108 open rows in total.
- **Still open, not done by the app:** HTTPS certificate and NTP source (IT); grievance officer details and DPDP notices (Legal / HR); section numbers under the Income-tax Act 2025 (Tax); two-step sign-in for Admin and Finance Controller.

### Added 20-Dec-2026 (user-experience pass)
- **Search by a full PAN, bank account or Aadhaar** is answered by the server (`/api/lookup`): it returns keyed fingerprints only, never the number, and each such search is written to the access log without the number.
- **Overview tab** shows PAN, bank and Aadhaar masked; full values need the existing reason-and-log step.
- **Bulk approve / reject** only for the checker's own queue; the requester cannot decide their own request; each request needs its own comment in the change log. Bank and PAN changes stay in the same approval path.
- **Undo** (60 seconds, non-sensitive fields only) writes a new log entry (UNDO); it never deletes the earlier entry.
- **Welcome tour** per user, once; **columns** saved per user in the browser (display choice only, no data).
- Limits: the browser's `X-User` header is trusted in test mode only; production uses the sign-in cookie. Checked by 56 unit tests and a browser sweep of 7 roles x 18 screens on a copy of the data (no errors; no full PAN or Aadhaar on screen).

