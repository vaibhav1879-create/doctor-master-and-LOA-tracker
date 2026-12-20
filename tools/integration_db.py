"""
Integration store for linking the Doctor Master to outside systems (first: the web-based Doctor Payout Portal).

database\\integration.db is SEPARATE from doctor_master.db on purpose: doctor_master.db is rebuilt from the
folder + MASTER workbook on every build, while sync state (what was sent, what was received, portal IDs)
must survive rebuilds. This script only creates missing tables - it never deletes data.

    python tools\\integration_db.py          # create / upgrade database\\integration.db
"""
import datetime, json, os, sqlite3

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB = os.path.join(ROOT, 'database', 'integration.db')
CONTRACT = os.path.join(ROOT, 'integration', 'payout_portal_contract.json')

SCHEMA = """
CREATE TABLE IF NOT EXISTS systems(            -- one row per connected system
  system TEXT PRIMARY KEY, name TEXT, base_url TEXT, auth_type TEXT, direction TEXT,
  mode TEXT DEFAULT 'off',                     -- off | file | api
  contract_version TEXT, last_push TEXT, last_pull TEXT, notes TEXT);
CREATE TABLE IF NOT EXISTS field_map(           -- our field <-> their field, and who may change it
  system TEXT, app_field TEXT, db_column TEXT, portal_field TEXT, direction TEXT, required_for_payment INTEGER DEFAULT 0,
  PRIMARY KEY(system, app_field));
CREATE TABLE IF NOT EXISTS external_ids(        -- Doctor ID (DM-xxxxx) <-> portal's own ID
  doctor_id TEXT, system TEXT, external_id TEXT, linked_at TEXT, PRIMARY KEY(doctor_id, system));
CREATE TABLE IF NOT EXISTS sync_outbox(         -- changes waiting to be sent
  id INTEGER PRIMARY KEY, system TEXT, doctor_id TEXT, entity TEXT DEFAULT 'doctor', fields TEXT, op TEXT,
  created_at TEXT, created_by TEXT, status TEXT DEFAULT 'pending', attempts INTEGER DEFAULT 0, last_error TEXT, sent_at TEXT, batch_id TEXT);
CREATE TABLE IF NOT EXISTS sync_inbox(          -- changes received (applied only after approval)
  id INTEGER PRIMARY KEY, system TEXT, received_at TEXT, doctor_id TEXT, external_id TEXT, entity TEXT, payload_json TEXT,
  portal_ref TEXT, status TEXT DEFAULT 'received', approval_id TEXT, decided_by TEXT, decided_at TEXT, note TEXT);
CREATE TABLE IF NOT EXISTS payments(            -- payment confirmations from the portal (read-only here)
  id INTEGER PRIMARY KEY, system TEXT, doctor_id TEXT, period TEXT, gross REAL, tds REAL, net REAL, paid_on TEXT,
  utr TEXT, payee_pan TEXT, portal_ref TEXT, received_at TEXT, UNIQUE(system, portal_ref));
CREATE TABLE IF NOT EXISTS sync_runs(
  id INTEGER PRIMARY KEY, system TEXT, direction TEXT, started_at TEXT, finished_at TEXT, records INTEGER, errors INTEGER, file TEXT, note TEXT);
"""


def ensure():
    os.makedirs(os.path.dirname(DB), exist_ok=True)
    con = sqlite3.connect(DB)
    con.executescript(SCHEMA)
    if os.path.exists(CONTRACT):
        c = json.load(open(CONTRACT, encoding='utf-8'))
        con.execute("INSERT OR IGNORE INTO systems(system,name,direction,mode,contract_version,notes) VALUES(?,?,?,?,?,?)",
                    (c['system'], c['name'], 'both', 'off', c['version'], 'Prepared - not connected'))
        con.execute("UPDATE systems SET contract_version=? WHERE system=?", (c['version'], c['system']))
        for f in c['fields']:
            con.execute("INSERT OR REPLACE INTO field_map VALUES(?,?,?,?,?,?)",
                        (c['system'], f['app'], f.get('db'), f['portal'], f['dir'], 1 if f.get('required_for_payment') else 0))
    con.commit()
    con.close()
    return DB


if __name__ == '__main__':
    print('integration store:', ensure())
