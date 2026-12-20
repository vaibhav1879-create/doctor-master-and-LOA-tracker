# Phone photo upload: design (not built yet)

**Status: prototype. The approval rule is built and tested on a test server copy. The phone screen is NOT built yet. Not production-ready.**

## What is built now
- `POST /api/upload` with header `X-Source: phone` stores the photo in `<doctor folder>/Pending approval/`, not in `Uploaded/`.
- `POST /api/pending/decide` (checkers only, `approve` permission): Approved moves the file to `Uploaded/`; Rejected moves it to `Rejected/`. Nothing is deleted. The manifest row is written before the file moves.
- Desktop upload dialog: "Photo taken on a phone" option. It creates a `doc` approval item; the document is attached to the doctor only after approval.
- Tests: `PhonePhotoApprovalTests` in `tests/test_core.py` (approve, reject, refuse non-pending, refuse missing record, refuse bad verdict).

## Still to build
- The phone screen (mobile layout, camera capture).
- Maker-checker is enforced in the desktop approval list only; the server checks the `approve` permission but not the requester.
- Photo quality check, phone login over HTTPS, network-only access.

## Decision (confirmed by the user)
Photos taken on a phone go to the **approval queue**. They never update the master directly.

## What the user will be able to do
1. Sign in on a phone, on the hospital network only.
2. Open a doctor and tap **Take photo** (camera or gallery).
3. Choose the document type (PAN card, MMC certificate, indemnity, bank proof, and so on).
4. Submit. The photo is stored as a **pending** document and a change request is raised.
5. A checker (for example the Finance Controller or Medical Head, by area) approves or rejects it on the desktop.
6. Only on approval does the document become active and any master field change apply.

## Rules that apply (from the existing system)
- **Maker-checker:** the person who uploads cannot approve their own request.
- **Approval hierarchy:** the request goes to the checker for that area (Finance, Medical, HR). The AI assistant cannot approve.
- **Sensitive data:** PAN, Aadhaar and bank photos are masked on screen and in logs, as on the desktop. Aadhaar images go to the encrypted vault, not the normal document folder.
- **Audit:** every photo, submission, approval and rejection is written to the change log with user, time and device.
- **No overwrite:** a new photo is a new file with its own SHA-256 hash. The old file is kept.
- **Limits:** same file types and size limit as desktop (`ALLOWED_EXT`, `MAX_BYTES` in `tools/serve.py`). Phone camera output (HEIC) must be converted to JPG before storage.
- **Go-live rule:** during development, filed documents auto-approve (per the user's standing decision). Before go-live, phone photos and all document-derived values return to manual review. Phone photos are manual from the start.

## Gaps to close before building
1. **Pending state.** The current PAN upload marks the document as present at once. Phone uploads must show as **pending** until approved, and the doctor's checklist must not count them as complete.
2. **Phone login.** The server currently trusts the session cookie; a phone browser needs HTTPS and a short session timeout.
3. **Photo quality.** Blurry or cropped photos need a check (size, sharpness) before submission, or the checker must reject them quickly.
4. **Network-only access.** The phone must reach the server only through the hospital Wi-Fi or VPN, not the public internet. IT must confirm this.
5. **Device control.** The phone browser must not keep photos in its gallery or cache. The app should delete the local copy after upload.

## Build steps (when approved)
1. Pending document state in the data model and document checklist.
2. Mobile layout for the doctor page (desktop stays primary).
3. Camera upload, reusing `/api/upload` with a pending flag.
4. Approval card for document uploads on the desktop.
5. Tests: upload-by-maker cannot approve; rejected photo stays out of master; Aadhaar goes to the vault; audit entries written.
6. Validation with real phones on the hospital network before any production claim.

## Open items for management
- IT: HTTPS certificate and network-only access for phones.
- Legal: consent wording for photographing documents on personal or shared phones.
- Finance and Medical: who approves photo uploads per area.
