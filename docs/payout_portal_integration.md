# Linking to the Doctor Payout Portal: design for future development

Status: **prepared, not connected.** The software has a queue of changes to send, file export and import, an integration database, and a field contract.
Connecting the live API later means adding the server step described in section 5. The screens and the rules do not change.

## 1. What goes where
| Direction | Data |
|---|---|
| **Outbound** (this software → portal) | Doctor ID, Dr Code, name, type, speciality, Sun Code, team leader, who the payment goes to (doctor or team leader) and the payee's PAN, own PAN, bank details, contacts, affiliation %, LOA status and dates, this month's payout status, MMC, indemnity, and the `payable` flag |
| **Inbound** (portal → this software) | Changes a doctor makes on the portal: PAN, Aadhaar, bank, contacts, address, MMC, indemnity. Also payment confirmations: period, gross, TDS, net, UTR, date paid |

The full field list, with which fields may be changed from each side, is in `integration/payout_portal_contract.json`.
When the database is built, the same list is loaded into `database/integration.db` → `field_map`.

## 2. Rules (these must stay when the API is connected)
1. **Identity.** Records are matched on `doctor_id` (DM-xxxxx), which never changes. `doctor_code` is used as a fallback. The portal's own ID is stored in `external_ids`.
   When duplicates are merged, the record sent out carries `merged_into` and `old_codes`, so the portal can merge them too.
2. **Inbound changes never overwrite the master.** Each change received becomes an **approval request** (maker `payout-portal`).
   The Finance Controller approves it, and it is written to the change log. Fields the portal may not change (`out` only) are refused and counted.
3. **PAN is mandatory for payment.** `payable = true` only if:
   - the doctor is paid directly (`Self` / `Self (team leader)`) **and** their own PAN is present, or
   - the doctor is paid through a team leader or company (`Team leader`) **and** the payee's PAN is present.

   The software also refuses to set a doctor to LIVE (payable) for a month without that PAN.
4. **Team members.** In the MASTER Excel, the team leader's PAN was entered against the member's Dr Code. The import removes it from the member and keeps it as `payee_pan`.
   The member gets the remark *"Final payment to Dr [team leader] — PAN not updated"*. If a member later gives their own PAN (on the portal or in this software), it goes into `pan`.
5. **Security.**
   - Files and API calls carry full PAN and bank numbers, so use the hospital's secure channel only: HTTPS with mutual TLS or OAuth2 client credentials.
   - The portal credentials are kept on the server, never in the browser.
   - Masking applies only to reports.
   - Follow DPDP Act 2023 data-processing terms with the portal vendor.

## 3. Today: file exchange (Settings → Doctor Payout Portal)
- **Mode** Off / File exchange.
- **Export changes for portal.** This writes `payout_portal_delta_<date>.json`: every doctor changed since the last export. Tick "full refresh" to export all doctors. Exporting clears the queue.
- **Import updates from portal.** This reads a JSON file in the `inbound_file` format shown in the contract. Changes go to Approvals, portal IDs are linked, and payments are stored.
- Only Finance Controller and Admin can do either. Each export and import is logged (PORTAL-EXPORT / PORTAL-IMPORT).

## 4. Integration database (`database/integration.db`)
This database is kept apart from `doctor_master.db`, because that one is rebuilt on every build. `tools/integration_db.py` only creates missing tables.

| Table | Purpose |
|---|---|
| systems | One row per connected system: URL, authentication type, mode, contract version, last push and pull |
| field_map | Our field ↔ portal field, the direction, and whether the field is required for payment |
| external_ids | Doctor ID ↔ portal ID |
| sync_outbox | Changes waiting to be sent: status, attempts, last error, batch |
| sync_inbox | Changes received, with the approval request they became and its decision |
| payments | Payment confirmations from the portal, kept unique per portal reference |
| sync_runs | One row per push or pull run: records, errors, file |

## 5. To connect the live API later
1. Get the portal's API specification and credentials. Confirm the field names against the contract and change only `portal` names in the JSON.
2. Move the master from browser storage to the server database. This is the planned step from prototype to production; the screens stay the same.
3. Add `tools/portal_sync.py`, run by `serve.py` on a schedule:
   - **push:** read `sync_outbox` (pending), build the records with the same shape as `portalPayload()` in `frontend/prototype/integration.js`, send them in batches, and mark them sent or failed with retry.
   - **pull:** fetch changes since `last_pull`, store them in `sync_inbox`, create the approval requests, and store payments.
   - **webhook (optional):** a `POST /api/portal/inbox` endpoint on the server, checked with an HMAC signature or mutual TLS, that writes to `sync_inbox` only.
4. Turn on **API** in Settings. It is greyed out until the server reports that the connection works.
