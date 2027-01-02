"""Offline regression for partition receipt checks."""
import contextlib
import copy
import io
import json
import os
import runpy
import tempfile
import unittest
from unittest import mock

receipt = runpy.run_path('scripts/native-proofs-ci-receipt.py')
combine = receipt['combine']


class RedTestsInLog(unittest.TestCase):
    def run_job(self, results, exit_code='1'):
        with tempfile.TemporaryDirectory() as out:
            secret = 'lokal-' + 'x' * 20
            files = {'vitest-exit': exit_code, 'native-proofs-status.json': json.dumps({'SERVICE_ROLE_KEY': secret}),
                     'native-results.json': json.dumps({'testResults': results}).replace('HEMLIG', secret)}
            for name, text in files.items():
                with open(os.path.join(out, name), 'w') as w:
                    w.write(text)
            log = io.StringIO()
            with mock.patch.dict(os.environ, {'RUNNER_TEMP': out}), contextlib.redirect_stdout(log):
                code = receipt['job'](out, 'a' * 40, 'shard-6')
            with open(os.path.join(out, 'receipt.json')) as r:
                saved = json.load(r)
        self.assertNotIn(secret, log.getvalue())
        return code, log.getvalue().splitlines(), saved

    def test_file_name_and_first_error_line(self):
        code, log, saved = self.run_job([
            {'name': '/w/scripts/a-native.test.ts', 'status': 'failed', 'assertionResults': [
                {'fullName': 'grön', 'status': 'passed'},
                {'fullName': 'röd', 'status': 'failed', 'failureMessages': ['\x1b[31mError: nyckel HEMLIG\x1b[0m ' + 'y' * 400 + '\n::error::andra raden']}]},
            {'name': '/w/scripts/b-native.test.ts', 'status': 'failed', 'message': 'kunde inte läsas in', 'assertionResults': []},
            {'name': '/w/scripts/c-native.test.ts', 'status': 'passed', 'assertionResults': [{'fullName': 'grön', 'status': 'passed'}]}])
        self.assertEqual(code, 1)
        self.assertEqual(log[:2], ['RED FILE: scripts/a-native.test.ts', '  TEST: röd'])
        self.assertTrue(log[2].startswith('  ERROR: Error: nyckel '))
        self.assertEqual(len(log[2]), 300)
        self.assertEqual(log[3:], ['RED FILE: scripts/b-native.test.ts', '  ERROR: kunde inte läsas in'])
        self.assertEqual([s['status'] for s in saved['suites']], ['failed', 'failed', 'passed'])
        self.assertNotIn('failureMessages', json.dumps(saved))

    def test_green_job_is_silent_and_green(self):
        code, log, _ = self.run_job([{'name': '/w/scripts/c-native.test.ts', 'status': 'passed',
                                     'assertionResults': [{'fullName': 'grön', 'status': 'passed'}]}], '0')
        self.assertEqual((code, log), (0, []))

    def test_unreadable_detail_keeps_the_outcome(self):
        code, log, saved = self.run_job([{'name': '/w/scripts/a-native.test.ts', 'status': 'failed', 'assertionResults': [
            {'fullName': 'röd', 'status': 'failed', 'failureMessages': 7}]}])
        self.assertEqual((code, saved['suites'][0]['failed']), (1, 1))
        self.assertEqual(log[-1], 'RED TESTS: not shown (TypeError)')


class SplitReceipt(unittest.TestCase):
    def test_exactly_once(self):
        parts = {f'shard-{i}': dict(file='a', status='passed', tests=[
            dict(name=str(n), status='passed' if n == i else 'pending') for n in range(1, 4)
        ]) for i in range(1, 4)}
        self.assertEqual(combine(parts, 3)['passed'], 3)
        for status, n in [('passed', 1), ('pending', 0), ('failed', 0), ('todo', 0)]:
            bad = copy.deepcopy(parts)
            bad['shard-1']['tests'][n]['status'] = status
            with self.assertRaises(ValueError):
                combine(bad, 3)
        parts['shard-1']['tests'].pop()
        with self.assertRaises(ValueError):
            combine(parts, 3)
        del parts['shard-1']
        with self.assertRaises(ValueError):
            combine(parts, 3)


if __name__ == '__main__':
    unittest.main()
