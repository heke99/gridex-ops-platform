"""Offline regression for partition receipt checks."""
import copy
import runpy
import unittest

combine = runpy.run_path('scripts/native-proofs-ci-receipt.py')['combine']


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
