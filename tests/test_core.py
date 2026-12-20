"""Automated checks for the Doctor Master tools and the server's control rules.

Run:  python -m unittest discover -s tests -v
Uses only the Python standard library. Server-rule tests run on a temporary database, never the live one.
"""
import os, sys, tempfile, unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'tools'))

import extract_doc_fields as xf   # noqa: E402
import mmc_check as mc            # noqa: E402
import state_store as ss          # noqa: E402


class AadhaarTests(unittest.TestCase):
    def test_check_digit(self):
        self.assertTrue(xf.aadhaar_ok('234123412346'))
        self.assertFalse(xf.aadhaar_ok('234123412345'))      # one digit misread by OCR -> rejected

    def test_reads_one_valid_number(self):
        got = xf.aadhaar('GOVERNMENT OF INDIA 2341 2341 2346 MALE')
        self.assertEqual(got['aadhaar'][0], '234123412346')
        self.assertNotIn('2341 2341', got['aadhaar'][1])     # evidence text shows the last 4 digits only

    def test_masked_or_invalid_gives_nothing(self):
        self.assertEqual(xf.aadhaar('XXXX XXXX 2346'), {})
        self.assertEqual(xf.aadhaar('1234 5678 9012'), {})   # starts with 1 -> not an Aadhaar

    def test_two_different_numbers_gives_nothing(self):
        two = '2341 2341 2346 and 9999 9999 9999'
        nums = [n for n in ['234123412346', '999999999999'] if xf.aadhaar_ok(n)]
        if len(nums) == 2:
            self.assertEqual(xf.aadhaar(two), {})


class MmcTests(unittest.TestCase):
    def test_number_variants(self):
        self.assertEqual(mc.variants('2004/02/0522')[:2], ['2004/02/0522', '2004020522'])
        self.assertEqual(mc.variants(' 83122 ')[0], '83122')
        self.assertIn('A17248', mc.variants('A-17248'))

    def test_name_words(self):
        self.assertTrue(mc.words('Dr. Aparna Hegde') & mc.words('APARNA GOPALKRISHNA HEGDE'))
        self.assertNotIn('DR', mc.words('Dr. Aparna Hegde'))


class ServerRuleTests(unittest.TestCase):
    """The server, not the browser, enforces maker-checker, sensitive fields and the append-only change log."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self._db = ss.DB
        ss.DB = os.path.join(self.tmp.name, 'state.db')
        users = {'admin': ['manage_users', 'edit_master', 'approve'], 'fin': ['approve', 'edit_master'],
                 'fin2': ['approve', 'edit_master'], 'prep': ['edit_master'], 'view': []}
        ops = [{'c': 'users', 'k': u, 'v': {'username': u, 'perms': p, 'active': True, 'role': u}} for u, p in users.items()]
        ops.append({'c': 'doctors', 'k': 'DM-1', 'v': {'id': 'DM-1', 'name': 'Test Doctor', 'pan': 'ABCPD1234E', 'mmcNo': '1'}})
        ss.apply_patch('system', ops, 0)                       # first save = bootstrap

    def tearDown(self):
        ss.DB = self._db
        self.tmp.cleanup()

    def patch(self, user, ops):
        return ss.apply_patch(user, ops, None)

    def doctor(self, **f):
        return {'c': 'doctors', 'k': 'DM-1', 'op': 'merge', 'v': f}

    def approval(self, key, by, status='Pending', changes=None, **extra):
        return {'c': 'approvals', 'k': key, 'new': status == 'Pending',
                'v': dict({'id': key, 'docId': 'DM-1', 'kind': 'edit', 'by': by, 'status': status,
                           'changes': changes or [{'key': 'pan', 'old': 'ABCPD1234E', 'neu': 'ABCPD9999E'}]}, **extra)}

    def test_viewer_cannot_save(self):
        with self.assertRaises(ss.Refused):
            self.patch('view', [self.doctor(mmcNo='2')])

    def test_plain_field_saves(self):
        self.patch('prep', [self.doctor(mmcNo='2')])

    def test_sensitive_field_needs_approval(self):
        with self.assertRaises(ss.Refused):
            self.patch('prep', [self.doctor(pan='ABCPD9999E')])

    def test_maker_checker(self):
        self.patch('prep', [self.approval('CR-1', 'prep')])
        with self.assertRaises(ss.Refused):                    # preparer has no approve right
            self.patch('prep', [self.approval('CR-1', 'prep', 'Approved', decidedBy='prep'), self.doctor(pan='ABCPD9999E')])
        self.patch('fin', [self.approval('CR-1', 'prep', 'Approved', decidedBy='fin'), self.doctor(pan='ABCPD9999E')])

    def test_cannot_approve_own_request(self):
        self.patch('fin', [self.approval('CR-2', 'fin')])
        with self.assertRaises(ss.Refused):
            self.patch('fin', [self.approval('CR-2', 'fin', 'Approved', decidedBy='fin')])

    def test_decision_is_final(self):
        self.patch('prep', [self.approval('CR-3', 'prep')])
        self.patch('fin', [self.approval('CR-3', 'prep', 'Rejected', decidedBy='fin')])
        with self.assertRaises(ss.Refused):
            self.patch('fin2', [self.approval('CR-3', 'prep', 'Approved', decidedBy='fin2')])

    def test_new_request_cannot_arrive_already_approved_by_non_approver(self):
        with self.assertRaises(ss.Refused):
            self.patch('prep', [self.approval('CR-4', 'someone', 'Approved', decidedBy='prep')])

    def test_new_request_cannot_be_self_approved(self):
        with self.assertRaises(ss.Refused):
            self.patch('fin', [self.approval('CR-5', 'fin', 'Approved', decidedBy='fin')])

    def test_decider_must_be_the_signed_in_user(self):
        self.patch('prep', [self.approval('CR-6', 'prep')])
        with self.assertRaises(ss.Refused):
            self.patch('fin', [self.approval('CR-6', 'prep', 'Approved', decidedBy='fin2')])

    def test_rule_request_raised_and_decided_by_checker(self):
        # a system rule (maker = rule name) decided by a real approver in one save is allowed
        self.patch('fin', [self.approval('CR-7', 'Rule: no team defined', 'Approved', decidedBy='fin',
                                         changes=[{'key': 'payeeType', 'old': None, 'neu': 'Self'}]), self.doctor(payeeType='Self')])

    def test_change_log_is_append_only(self):
        self.patch('prep', [{'c': 'audit', 'k': 'A1', 'v': {'user': 'prep', 'act': 'EDIT'}}])
        with self.assertRaises(ss.Refused):
            self.patch('admin', [{'c': 'audit', 'k': 'A1', 'v': {'user': 'prep', 'act': 'CHANGED'}}])
        with self.assertRaises(ss.Refused):
            self.patch('admin', [{'c': 'audit', 'k': 'A1', 'op': 'del'}])

    def test_log_entry_must_carry_own_name(self):
        with self.assertRaises(ss.Refused):
            self.patch('prep', [{'c': 'audit', 'k': 'A2', 'v': {'user': 'fin', 'act': 'APPROVED'}}])

    def test_only_admin_changes_users(self):
        with self.assertRaises(ss.Refused):
            self.patch('fin', [{'c': 'users', 'k': 'prep', 'op': 'merge', 'v': {'perms': ['approve']}}])

    # ---- tamper-evident audit trail
    def _raw(self, sql, args=()):
        import sqlite3
        c = sqlite3.connect(ss.DB); c.execute(sql, args); c.commit(); c.close()

    def _log_two(self):
        self.patch('prep', [{'c': 'audit', 'k': 'A1', 'v': {'user': 'prep', 'act': 'EDIT', 'n': 'x'}}])
        self.patch('prep', [{'c': 'audit', 'k': 'A2', 'v': {'user': 'prep', 'act': 'EDIT', 'n': 'y'}}])

    def test_chain_ok_after_normal_use(self):
        self._log_two()
        self.patch('prep', [self.approval('CR-9', 'prep')])
        self.patch('fin', [self.approval('CR-9', 'prep', 'Approved', decidedBy='fin'), self.doctor(pan='ABCPD9999E')])
        r = ss.verify_chain()
        self.assertTrue(r['ok'], r['problems'])
        self.assertEqual(r['records'], 3)

    def test_chain_detects_edited_log_entry(self):
        self._log_two()
        self._raw("UPDATE items SET val=? WHERE coll='audit' AND key='A1'", (ss.enc({'user': 'prep', 'act': 'EDIT', 'n': 'FORGED'}),))
        r = ss.verify_chain()
        self.assertFalse(r['ok']); self.assertTrue(any('changed outside the app' in p for p in r['problems']))

    def test_chain_detects_deleted_log_entry(self):
        self._log_two()
        self._raw("DELETE FROM items WHERE coll='audit' AND key='A1'")
        self.assertTrue(any('was deleted' in p for p in ss.verify_chain()['problems']))

    def test_chain_detects_removed_link(self):
        self._log_two()
        self._raw("DELETE FROM audit_chain WHERE seq=(SELECT MIN(seq) FROM audit_chain)")
        self.assertFalse(ss.verify_chain()['ok'])

    def test_chain_baseline_for_existing_records(self):
        self._log_two()
        self._raw('DELETE FROM audit_chain')
        self.assertEqual(ss.ensure_chain(), 2)
        self.assertTrue(ss.verify_chain()['ok'])

    def test_sensitive_lists_match(self):
        import re
        with open(os.path.join(ROOT, 'frontend', 'prototype', 'data.js'), encoding='utf-8') as fh:
            js = fh.read()
        ui = set(re.findall(r"'(\w+)'", re.search(r'const SENSITIVE = \[(.*?)\]', js).group(1)))
        self.assertEqual(ui, ss.SENSITIVE)



class PrivacyTests(ServerRuleTests):
    """Phase 2: the server never sends full PAN / Aadhaar / bank to a browser; Aadhaar lives in the vault."""
    AAD = '234123412346'

    def setUp(self):
        super().setUp()
        ss.apply_patch('system', [{'c': 'doctors', 'k': 'DM-2', 'v': {'id': 'DM-2', 'name': 'Second', 'pan': 'ABCPD1234E', 'bank': '001234567890'}}], None, system=True)
        ss.apply_patch('system', [self.doctor(aadhaar=self.AAD, bank='998877665544')], None, system=True)

    def stored(self, k='DM-1'):
        c = ss.con()
        try:
            return ss.get(c, 'doctors', k)
        finally:
            c.close()

    def browser(self, coll='doctors', k='DM-1'):
        _, st = ss.load_all(masked=True)
        return next(r['v'] for r in st[coll] if r['k'] == k)

    def test_browser_never_gets_full_values(self):
        import json
        _, st = ss.load_all(masked=True)
        txt = json.dumps(st)
        for v in ('ABCPD1234E', self.AAD, '998877665544', '001234567890'):
            self.assertNotIn(v, txt)
        d = self.browser()
        self.assertEqual((d['pan'], d['aadhaar'], d['bank']), ('XXXXXX234E', 'XXXX XXXX 2346', 'XXXX5544'))
        self.assertNotIn('aadhaarRef', d)
        self.assertEqual(d['_pi']['pan'], {'ok': True, 'type': 'P'})

    def test_aadhaar_kept_only_in_vault(self):
        d = self.stored()
        self.assertEqual(d['aadhaar'], 'XXXX XXXX 2346')
        self.assertTrue(d['aadhaarRef'].startswith('ADV-'))
        c = ss.con()
        try:
            self.assertEqual(ss.vault_get(c, d['aadhaarRef']), self.AAD)
            raw = c.execute('SELECT val FROM aadhaar_vault').fetchone()[0]
            self.assertNotIn(self.AAD.encode(), bytes(raw)) if ss.ENCRYPTED else None
        finally:
            c.close()

    def test_masked_value_never_overwrites_real_one(self):
        d = self.browser()
        d['mmcNo'] = '77'                                 # a normal edit sends the whole (masked) record back
        self.patch('prep', [{'c': 'doctors', 'k': 'DM-1', 'op': 'set', 'v': d}])
        s = self.stored()
        self.assertEqual((s['pan'], s['bank'], s['mmcNo']), ('ABCPD1234E', '998877665544', '77'))
        self.assertTrue(s['aadhaarRef'].startswith('ADV-'))
        self.assertNotIn('_mh', s)

    def test_masked_value_with_other_ending_is_refused(self):
        with self.assertRaises(ss.Refused):
            self.patch('prep', [self.doctor(bank='XXXX0000')])

    def test_duplicate_fingerprints_match_without_values(self):
        a, b = self.browser('doctors', 'DM-1'), self.browser('doctors', 'DM-2')
        self.assertEqual(a['_mh']['pan'], b['_mh']['pan'])          # same PAN on two doctors is still found
        self.assertNotEqual(a['_mh']['bank'], b['_mh']['bank'])

    def test_approval_with_masked_old_value_and_decision(self):
        self.patch('prep', [self.approval('CR-1', 'prep', changes=[{'key': 'bank', 'old': 'XXXX5544', 'neu': '111122223333'}])])
        a = self.browser('approvals', 'CR-1')
        self.assertEqual(a['changes'][0], {'key': 'bank', 'old': 'XXXX5544', 'neu': 'XXXX3333'})
        a.update(status='Approved', decidedBy='fin')                 # the approver's browser only has masked values
        self.patch('fin', [{'c': 'approvals', 'k': 'CR-1', 'op': 'set', 'v': a}, self.doctor(bank='XXXX3333')])
        self.assertEqual(self.stored()['bank'], '111122223333')

    def test_aadhaar_request_goes_to_vault(self):
        new = '999941057058'
        self.assertTrue(ss.privacy._aadhaar_ok(new))
        self.patch('prep', [self.approval('CR-2', 'prep', changes=[{'key': 'aadhaar', 'old': 'XXXX XXXX 2346', 'neu': new}])])
        c = ss.con()
        try:
            stored = ss.get(c, 'approvals', 'CR-2')['changes'][0]
        finally:
            c.close()
        self.assertEqual(stored['neu'], 'XXXX XXXX 7058')
        self.assertTrue(stored['neuRef'].startswith('ADV-'))
        a = self.browser('approvals', 'CR-2')
        a.update(status='Approved', decidedBy='fin')
        self.patch('fin', [{'c': 'approvals', 'k': 'CR-2', 'op': 'set', 'v': a}, self.doctor(aadhaar='XXXX XXXX 7058')])
        s = self.stored()
        self.assertEqual(s['aadhaar'], 'XXXX XXXX 7058')
        c = ss.con()
        try:
            self.assertEqual(ss.vault_get(c, s['aadhaarRef']), new)
        finally:
            c.close()

    def test_sensitive_change_still_needs_approval(self):
        with self.assertRaises(ss.Refused):
            self.patch('prep', [self.doctor(aadhaar='999941057058')])

    def test_reveal_needs_role_and_reason_and_is_logged(self):
        with self.assertRaises(ss.Refused):
            ss.grant_full_view('view', '1.2.3.4', 'checking a payment issue')
        with self.assertRaises(ss.Refused):
            ss.grant_full_view('fin', '1.2.3.4', 'short')
        self.patch('admin', [{'c': 'users', 'k': 'fin', 'op': 'merge', 'v': {'role': 'Finance Controller'}}])
        g = ss.grant_full_view('fin', '1.2.3.4', 'checking a payment issue')
        r = ss.full_view_doctor('fin', '1.2.3.4', g['token'], 'DM-1')
        self.assertEqual(r['values'], {'pan': 'ABCPD1234E', 'aadhaar': self.AAD, 'bank': '998877665544'})
        log = ss.access_log()
        self.assertEqual((log[0]['what'], log[0]['reason']), ('VIEW doctor DM-1', 'checking a payment issue'))
        self.assertTrue(ss.verify_access_log()['ok'])

    def test_full_view_is_one_doctor_and_needs_a_live_window(self):
        self.patch('admin', [{'c': 'users', 'k': 'fin', 'op': 'merge', 'v': {'role': 'Finance Controller'}}])
        g = ss.grant_full_view('fin', '1.2.3.4', 'checking a payment issue')
        with self.assertRaises(ss.Refused):                         # another user cannot use the window
            ss.full_view_doctor('prep', '1.2.3.4', g['token'], 'DM-1')
        with self.assertRaises(ss.Refused):                         # no window at all
            ss.full_view_doctor('fin', '1.2.3.4', 'made-up-token', 'DM-1')
        with self.assertRaises(ss.Refused):                         # window ended
            ss.privacy._tokens[g['token']] = ('fin', 0, 'x')
            ss.full_view_doctor('fin', '1.2.3.4', g['token'], 'DM-1')

    def test_access_log_chain_detects_edit_and_deletion(self):
        self.patch('admin', [{'c': 'users', 'k': 'fin', 'op': 'merge', 'v': {'role': 'Finance Controller'}}])
        for i in range(3):
            g = ss.grant_full_view('fin', '1.2.3.4', 'checking entry number %d' % i)
            ss.full_view_doctor('fin', '1.2.3.4', g['token'], 'DM-1')
        self.assertTrue(ss.verify_access_log()['ok'])
        c = ss.con()
        try:
            original = c.execute("SELECT reason FROM access_log WHERE id=2").fetchone()[0]
            c.execute("UPDATE access_log SET reason='nothing to see' WHERE id=2"); c.commit()
            self.assertFalse(ss.verify_access_log()['ok'])          # edited row is found
            c.execute("UPDATE access_log SET reason=? WHERE id=2", (original,)); c.commit()
            self.assertTrue(ss.verify_access_log()['ok'])           # restored row checks out again
            c.execute("DELETE FROM access_log WHERE id=2"); c.commit()
            self.assertFalse(ss.verify_access_log()['ok'])          # deleted row is found
        finally:
            c.close()

    def test_migration_moves_existing_aadhaar(self):
        c = ss.con()                                  # simulate a record saved before the vault existed
        c.execute("UPDATE items SET val=? WHERE coll='doctors' AND key='DM-2'",
                  (ss.enc({'id': 'DM-2', 'name': 'Second', 'aadhaar': self.AAD, 'acDoc': {'Aadhaar': {'found': {'aadhaar': self.AAD}}}}),))
        c.commit(); c.close()
        self.assertEqual(ss.migrate_privacy(), 1)
        s = self.stored('DM-2')
        self.assertEqual((s['aadhaar'], s['acDoc']['Aadhaar']['found']['aadhaar']), ('XXXX XXXX 2346', 'XXXX XXXX 2346'))
        self.assertEqual(s['aadhaarRef'], self.stored()['aadhaarRef'])      # same number -> same vault key
        self.assertEqual(ss.migrate_privacy(), 0)



class PhonePhotoApprovalTests(unittest.TestCase):
    """Phone photos wait in 'Pending approval' and move only on a checker's decision. Runs on a temporary folder."""

    def setUp(self):
        import datetime
        import serve
        self.serve = serve
        self.tmp = tempfile.mkdtemp()
        self.files = os.path.join(self.tmp, 'Doctors Master')
        self.manifest = os.path.join(self.tmp, 'database', 'uploads_manifest.csv')
        self._saved = (serve.FILES, serve.MANIFEST)
        serve.FILES, serve.MANIFEST = self.files, self.manifest
        self.rel = 'Dr Test - Cardiology/Pending approval/2026-12-20 000000 PAN card - pan.jpg'
        full = os.path.join(self.files, *self.rel.split('/'))
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, 'wb') as fh:
            fh.write(b'photo-bytes')
        os.makedirs(os.path.dirname(self.manifest), exist_ok=True)
        with open(self.manifest, 'w', newline='', encoding='utf-8-sig') as fh:
            import csv
            w = csv.writer(fh)
            w.writerow(['rel_path', 'doctor_id', 'doc_type', 'original_name', 'uploaded_by', 'uploaded_at', 'sha256', 'size', 'valid_until', 'remark'])
            w.writerow([self.rel, 'DM-1', 'PAN card', 'pan.jpg', 'preparer.1', '2026-12-20T00:00:00', 'abc', '11', '', 'PENDING APPROVAL (phone photo)'])
        self.now = datetime

    def tearDown(self):
        import shutil
        self.serve.FILES, self.serve.MANIFEST = self._saved
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_approve_moves_to_uploaded_and_records_it(self):
        new = self.serve.decide_pending(self.rel, 'Approved', 'fin.controller')
        self.assertTrue(new.startswith('Dr Test - Cardiology/Uploaded/'))
        self.assertFalse(os.path.exists(os.path.join(self.files, *self.rel.split('/'))))
        self.assertTrue(os.path.exists(os.path.join(self.files, *new.split('/'))))
        import csv
        with open(self.manifest, newline='', encoding='utf-8-sig') as fh:
            rows = list(csv.DictReader(fh))
        self.assertEqual(rows[-1]['rel_path'], new)
        self.assertIn('Approved by fin.controller', rows[-1]['remark'])
        self.assertEqual(rows[-1]['sha256'], 'abc')

    def test_reject_keeps_the_file_in_rejected(self):
        new = self.serve.decide_pending(self.rel, 'Rejected', 'medical.head')
        self.assertTrue(new.startswith('Dr Test - Cardiology/Rejected/'))
        self.assertTrue(os.path.exists(os.path.join(self.files, *new.split('/'))))

    def test_refuses_a_file_that_is_not_pending(self):
        with self.assertRaises(ValueError):
            self.serve.decide_pending('Dr Test - Cardiology/Uploaded/x.jpg', 'Approved', 'fin.controller')

    def test_refuses_a_file_with_no_record_and_does_not_move_it(self):
        bad = 'Dr Test - Cardiology/Pending approval/no-record.jpg'
        full = os.path.join(self.files, *bad.split('/'))
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, 'wb') as fh:
            fh.write(b'x')
        with self.assertRaises(FileNotFoundError):
            self.serve.decide_pending(bad, 'Approved', 'fin.controller')
        self.assertTrue(os.path.exists(full))

    def test_refuses_a_bad_verdict(self):
        with self.assertRaises(ValueError):
            self.serve.decide_pending(self.rel, 'Maybe', 'fin.controller')


if __name__ == '__main__':
    unittest.main(verbosity=2)
