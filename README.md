# Doctor Contract Management & Compliance — Gleneagles Hospital, Parel

## Start the app
Double-click **`Start Doctor Master App.bat`**. It rebuilds the database from the `Doctors Master` folder and opens
the app. `config.json` decides how it runs:
- `"mode": "test"` (now) — http://127.0.0.1:8765/, this computer only, no sign-in, user switcher at the top for role testing.
- `"mode": "production"` — sign-in with passwords, can be opened to the hospital network, optional HTTPS.

Everything entered in the app is kept **on the server** in `database\app_state.db` (encrypted, backed up daily to
`database\backups`), so every user sees the same data. Setting up a server, passwords, HTTPS and backups:
**`docs\DEPLOYMENT.md`**. What is ready and what is left before go-live: `reports\deployment_readiness.md`.

## Database
`python tools\build_database.py` (add `--stats` for a summary) reads `Doctors Master` without changing it and writes:

| Output | What it holds |
|---|---|
| `database\doctor_master.db` | SQLite. Tables `doctors`, `attachments`, `qualifications`, `doc_types`, `build_runs`, and the view `v_doctor_documents` |
| `frontend\prototype\master_data.js` | The same data for the browser app. **Contains real doctor data, so keep it inside the hospital network** |
| `reports\database_build_<time>.csv` | One row per file: the document type it was given, the confidence and the reason, for review |

- One doctor per folder `<Name> - <Speciality>`. Doctor IDs (`DM-1xxxx`) stay the same when the database is rebuilt.
- Each file is given a document type from its file name, its sub-folder and the original source folder. **high** means
  the file name states the type, **medium** means it is likely, **low** means it is a guess. Low files are listed under
  Documents → *Files to check*, and **⇄ Move** fixes the type. Corrections are kept when the database is rebuilt.
- New resume / education / professional-qualification columns: latest CV date, resume summary, UG / PG / super-speciality
  degree, subject, institute and year, fellowships, memberships, institutions named in the CV. Degrees are filled in
  automatically from certificate file names and from Word (.docx) CV text. Institute and year are entered from the certificates.
- `possible_duplicate_of` flags folders that look like the same doctor with a different spelling. Nothing is merged.

## MASTER sheet import (runs as part of every build)
The build also imports the newest `Master*LOA Status*.xlsx` in the project. Use `--master <file>` to pick a different
workbook, or `--no-master` to skip the import. Sources are used in this order, and a later source only fills fields that are still empty:
1. **MASTER** sheet: Dr Code, Sun Code, PAN, speciality, team leader, grouping, affiliation, LOA status, start and end, account number, payout status (Hold is recorded for the current month).
2. **Sun Master** sheet, joined on Sun Code: bank name, IFSC, branch, account name.
3. **Older sheets** (`old data`, `OLD DATA2`, `Old data3/4/5/7`, `old data6`): contacts, DOB, address, qualification, MMC, indemnity date, education (college and year).

- Rows are matched to folder doctors by name. MASTER doctors with no folder are added as doctors with no folder.
  Matches by similar spelling, and names shared by two doctors, are flagged "check folder match" in the app.
- `reports\master_import_<time>.csv` lists every sheet row, the doctor it was matched to and how. The table `field_sources` records which sheet each value came from.
- PAN, Aadhaar and bank account numbers are kept **in full** in the master database and the app.
  They are masked only in reports and exports (CSV exports, the change log): PAN `XXXXXX234F`, Aadhaar `XXXX XXXX 1234`, account `XXXX5678`.
  Because `frontend\prototype\master_data.js` and `database\doctor_master.db` hold full identity and bank numbers, keep them on the hospital network only.

## Uploading documents
- Uploads made in the app are saved in the doctor's folder:
  `Doctors Master\<Doctor - Speciality>\Uploaded\<date time> <Document type> - <file name>`.
  Nothing is overwritten, moved or deleted.
- For a doctor who is on the MASTER sheet only, the first upload creates their folder and keeps their Doctor ID.
- Each upload is also written to `database\uploads_manifest.csv` with the document type, who uploaded it, when, and its SHA-256.
  The next build keeps the type that was chosen at upload.
- Uploads only reach the folder when the app is started with **Start Doctor Master App.bat**.
  Without the server, the file stays in that one browser and is marked "this browser only".
- You can find uploaded files under Documents → "Uploaded in the app", and in each doctor's Documents tab.

## Verifying data against documents
After an upload the document opens in the viewer, next to the values it proves. For example:
- PAN card: PAN.
- Cancelled cheque: account number, IFSC, bank name, account holder name.
- MMC: registration number and validity date.
- Degree certificates: degree, college and year.

Mark each value **✓ Matches** or **✗ Differs**. A mismatch requires you to write what the document shows, and you can correct the value straight away.

The rules:
- The person who entered a value cannot verify it.
- Changing a value later resets its verification.
- Every verification is logged.
- Key values that are not yet verified appear under Non-compliance → "Data not verified against document": PAN, Aadhaar, bank, IFSC, MMC, indemnity, LOA dates and degrees.
- Each doctor has a "Data verification" tab that shows their status.

## Duplicates & Merge (Doctors → Duplicates & Merge)
- **Finding duplicates.** The app compares every pair of doctors:
  - **Likely duplicate:** same Dr Code, PAN, Aadhaar or bank account.
  - **Possible duplicate:** same Sun Code or MMC number, or the folder was flagged as a possible duplicate.
  - **Same name only:** often two different doctors, so check before merging.
- **Merging.** **Compare & merge** shows both records field by field. The record with a Dr Code, more information and more files is suggested as the one to **retain**; use **⇄ Swap** to retain the other one. Then:
  - Fields that are **empty in the retained record but filled in the duplicate are copied across**.
  - Where both records are filled but differ, you choose which value to keep.
  - Uploaded documents, folder files, month-wise status and verifications move to the retained record.
  - The duplicate's Dr Code is kept as an "old code", so a search for it still finds the retained record.
- **Approval.** A merge is sent to **Approvals**, and a different user must approve it.
  - When the two records have different Dr Codes, PANs, MMC numbers or dates of birth, the person proposing the merge must confirm it is the same doctor.
  - Records that share a PAN or bank account can be different doctors paid through one group or company account.
- **After approval.** The duplicate is **hidden, not deleted**. The Merge history lists every merge, and Finance Controller or Admin can **Undo** one. Undo puts the copied values and moved documents back, as long as nobody has changed them since.
- **Not a duplicate.** Use this (with a reason) to stop a pair from being suggested again.
- Every copied value is in the change log (MERGE-FILL), and a later database rebuild does not overwrite it.

## Team doctors and PAN
- In the MASTER Excel, doctors who work in a team (the column "Paying Doctors Name [Team Leader / Team Name]") often carry the **team leader's PAN** against their own Dr Code.
  The import removes that PAN from the member and keeps it as **Payee PAN (team leader / company)**. The member gets **"Payment made to = Team leader"** and the remark
  *"Final payment to Dr [team leader] — PAN not updated"*.
- A member with their **own** PAN (different from the leader's) keeps it. For an LLP or company team leader, a company or firm PAN on the member's row is treated as the payee's PAN.
  The 4th letter of a PAN shows the holder: P = person, C = company, F = firm / LLP, H = HUF.
- **PAN is mandatory for payment.** A doctor paid directly needs their own PAN. A team member needs the payee's PAN.
  Setting the month-wise status to **LIVE** is refused without it, and a missing PAN is a high-priority non-compliance.
  Doctors paid directly whose PAN is not a personal PAN (HUF, firm or company) are flagged so you can confirm who is paid.

## Auto-verify (read the document and compare)
- Use **🔎 Auto-verify** in the document viewer, or **Auto-verify all documents** in a doctor's "Data verification" tab, or the bulk run under Documents → Auto-verify results.
- The document is read on this computer by the OCR built into Windows (`tools\doc_text.ps1`). PDFs are rendered page by page, sideways photos are turned upright, and Word files are read directly. Nothing is sent outside.
  Text is cached in `database\ocr_cache` by file fingerprint. Because the cache holds document text, keep it on the hospital network.
- Each value is compared with the document: PAN, Aadhaar, account number, IFSC, bank and holder name, MMC number, dates, degrees and years.
  - **Differs**: the document clearly shows another value. This is raised as a high-priority non-compliance, with the value read from the document.
  - **Not found**: the value could not be found. Check the document by eye.
  - It also checks that **the doctor's name is on the document**, to catch documents filed under the wrong doctor.
  - Values printed on the document but empty in the master are offered with a **Use this value** button. Changes still go through approval where the field is controlled.
- Auto-verify never marks a value "Verified" by itself. A person confirms with ✓ Matches.
- It needs the app started with **Start Doctor Master App.bat**.

## Doctor Payout Portal (prepared for the future)
- Settings → **Doctor Payout Portal**: changes to fields the portal uses are queued. Export them as JSON for the portal, and import the portal's updates.
  Every update received goes to **Approvals**; nothing overwrites the master directly.
- `integration/payout_portal_contract.json` lists the fields and their direction. `database/integration.db` holds the sync tables and is kept across rebuilds.
  `docs/payout_portal_integration.md` explains how to connect the live API later.

## Title column
- "Dr." is stored in its own **Title** column, placed before Doctor Name, in the database (`doctors.title`), the app and the CSV exports. The Doctor Name column holds the name only.
- The title is blank for hospitals and companies. Allowed titles: Dr., Prof. Dr., Prof., Mr., Ms., Mrs.
- Typing "Dr." in the name field is refused with a hint to use the Title column. The drawer heading and messages to doctors still show the full "Dr. Name".

## Column widths (like Excel)
- Every table in the app (lists, drawer tabs, pop-ups) has adjustable columns.
- **Drag** the right edge of a column heading to resize it. **Double-click** the edge to fit the column to its longest value.
- Text that is cut off ends in "…"; hover the cell to see it in full.
- Widths are remembered per user in this browser. **↺ Reset column widths** on the Doctor Master returns it to automatic widths.
- Code: `frontend/prototype/colresize.js`.

## Automated tests
Run before every release (standard library only, uses a temporary database — never the live one):

    python -m unittest discover -s tests -v

Covers: Aadhaar check digit and masking, MMC number forms, and the server's control rules — view-only roles cannot save,
PAN / bank / LOA fields change only through an approved request, maker ≠ checker (also for a request that arrives already
decided), decisions are final and in the approver's own name, the change log is append-only, only Admin changes users,
and the sensitive-field lists in the browser and the server match.

## Legal compliance (Compliance → Legal Compliance)
Law-by-law status with live numbers — DPDP Act 2023 / Rules 2025 (notice, consent, data-principal requests with
90-day due dates, breach register with 72-hour and CERT-In 6-hour deadlines), Aadhaar, income-tax PAN / TDS, MMC,
indemnity, stamp duty and the tamper-evident change log. Full mapping and open items: `docs\COMPLIANCE_REGISTER.md`.

- PAN, Aadhaar and bank account are **masked by the server** — no browser ever receives a full number. Admin, Finance
  Controller, Preparer and HR Head can press **👁 Show full values** (top right): the server checks the role, records
  who / when / why in its access log, and sends the values for 10 minutes, held in memory only.
- Full Aadhaar numbers are kept only in the encrypted Aadhaar Data Vault (`aadhaar_vault` table); records hold a
  reference key and the last 4 digits. To change a PAN / Aadhaar / bank account, type the full new number — it goes
  for approval as before.
- The change log and approvals are linked in a SHA-256 hash chain. Check it under Legal Compliance → Retention & audit
  trail, or open `/api/audit/verify`. Any direct change to the database is reported there.
- Backups: daily for 30 days; the first backup of each month is kept for 8 years.
- **❓ Help** (top right) explains every page in plain language.
