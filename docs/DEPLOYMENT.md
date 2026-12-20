# Doctor Master & LOA Tracker — deployment guide

For the hospital IT team. The app runs on **one Windows server (or PC) inside the hospital network**; staff use it from
their browsers. Nothing is sent outside the hospital, except the one-time IFSC look-up (bank codes only — see §7).

## 1. What the server needs

| Item | Requirement |
|---|---|
| Windows | Windows 10/11 or Windows Server 2019+ (the built-in Windows OCR and PDF renderer are used — no extra software) |
| Python | 3.10 or newer, from python.org, "Add to PATH" ticked. **No extra packages** — only the standard library is used |
| Disk | ~20 GB free (Doctors Master folder ≈ 15 GB, plus the database, OCR cache and backups) |
| Drive encryption | **BitLocker on the data drive** (the Doctors Master folder and `database\doctor_master.db` hold PAN / bank details as files) |
| Network | One TCP port (default 8765) open from staff PCs to the server only |

Put the whole project folder on the server's own disk (e.g. `D:\DoctorMaster`), **not in OneDrive** — OneDrive copies
every file to the cloud.

## 2. Folder layout

```
config.json                 settings (mode, host, port, HTTPS) — §3
Start Doctor Master App.bat rebuilds the database from the folder, then starts the server
Doctors Master\             one folder per doctor (the documents)          ← back up (file backup)
database\app_state.db       everything entered in the app, ENCRYPTED       ← backed up daily to database\backups
database\doctor_master.db   rebuilt from the folder + MASTER sheet on every start
frontend\prototype\         the web app
tools\                      server and maintenance scripts
reports\                    build / split / check reports
```

## 3. Settings — `config.json`

```json
{ "mode": "production", "host": "0.0.0.0", "port": 8765, "session_hours": 10,
  "certfile": "", "keyfile": "", "backup_keep_days": 30 }
```

| Setting | Meaning |
|---|---|
| `mode` | `"test"` = no sign-in, user switcher shown (for role testing). Allowed **only** with host 127.0.0.1. `"production"` = sign-in required |
| `host` | `"127.0.0.1"` = this PC only · `"0.0.0.0"` = the hospital network (production only) |
| `certfile` / `keyfile` | PEM files of a hospital-issued certificate → the app runs on **https** (strongly recommended on the network: passwords travel in every sign-in) |
| `session_hours` | how long a sign-in lasts |
| `backup_keep_days` | daily backups kept |

## 4. First start in production

1. Copy the project folder to the server; set `config.json` as above.
2. Open *Command Prompt* in the folder and give the Admin user a password (the user names are on the *Users & Roles* page; the Admin is `admin` unless changed):
   ```
   python tools\serve.py --set-password admin
   ```
3. Double-click **Start Doctor Master App.bat** (or run it as a Windows scheduled task "At startup", account with access to the folder).
4. From a staff PC open `https://<server-name>:8765/` → sign in as Admin → *Users & Roles* → **Set password** for each user.
   Each person must choose their own password at first sign-in (10+ characters, a capital letter and a digit).
   5 wrong passwords lock the account for 15 minutes.
5. Allow the port in Windows Firewall for the hospital subnet only:
   ```
   netsh advfirewall firewall add rule name="Doctor Master" dir=in action=allow protocol=TCP localport=8765 remoteip=<hospital subnet>
   ```

## 5. How the data is protected

* **Sign-in**: passwords stored as PBKDF2-SHA256 hashes (200,000 rounds); session cookie HttpOnly + SameSite=Strict (+ Secure with HTTPS).
  Without a session, every page except the sign-in page, every document and every data file answers "sign in first".
* **Encryption at rest**: every record in `app_state.db` is encrypted with Windows DPAPI (machine key of the server).
* **Rules checked by the server** (cannot be bypassed from a browser): Viewers cannot change anything; only an Admin changes users;
  a request is approved only by an approver who did not raise it, and only once; bank, PAN, Sun code, LOA fields change only
  together with an approval; the change log is append-only and carries the signed-in user's name.
  Every save is also recorded in the server's own `patch_log` (who, when, from which PC, which records).
* **Documents** are only added, never overwritten or deleted, by the app.

## 6. Backups and restore

* The server copies `app_state.db` to `database\backups\app_state_<date>.db` every day (still encrypted) and keeps 30 days.
* Back up the whole project folder (at least `Doctors Master\` and `database\`) with the hospital's normal file backup.
* **DPAPI note**: the encrypted records can be read only on the server that wrote them. Before moving to a new server,
  or as disaster recovery, keep the server's system backup (machine keys) — or move the app while both servers are available.
* Restore: stop the app, copy a backup over `database\app_state.db`, start the app.

## 7. Outside services

| Service | What is sent | When |
|---|---|---|
| ifsc.razorpay.com (RBI IFSC list) | only 11-character bank branch codes | `python tools\ifsc_lookup.py` — run by hand when new IFSC codes appear; chosen by the Finance Controller on 19-Dec-2026, **confirm with the IT policy** |
| none else | — | OCR, PDF splitting, e-mail/SMS/WhatsApp (demo mode) all run on the server or are switched off |

## 8. Routine jobs

| Job | Command |
|---|---|
| Rebuild after documents are added to the folder by hand | restart the app (the .bat rebuilds), or `python tools\build_database.py` |
| Split combined PDFs for all doctors | `python tools\bulk_split.py plan` → check `reports\bulk_split_plan.csv` → `python tools\bulk_split.py apply` → rebuild |
| Bank name / address for new IFSC codes | `python tools\ifsc_lookup.py`, then *Approvals* → 🏦 Fill bank name & branch address from IFSC |
| Reset a forgotten password | Admin → *Users & Roles* → Set password (or `python tools\serve.py --set-password <user>`) |

## 9. Role testing (before go-live)

Keep `"mode": "test"` with host 127.0.0.1 on a test PC: the user switcher at the top lets testers act as each role. The server
applies the same rules in test mode, using the user chosen in the switcher. Switch to production only when testing is signed off.
