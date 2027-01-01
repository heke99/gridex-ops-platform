"""Offline negative checks on the partition and the exact case population."""
import copy
import runpy
from pathlib import Path
import unittest

ci = runpy.run_path(str(Path(__file__).with_name('ci-four.py')))


class Receipt(unittest.TestCase):
    def test_population(self):
        for i, group in enumerate(ci['groups'](), 1):
            names = {path: ci['NAMES'][path] for path in group}
            ids = [str(n) for n in range(sum(map(len,names.values())))]
            ci['validate'](names, ids, i)
            for wrong in [ids[:-1], ids+[ids[0]], ids[:-1]+[ids[0]]]:
                self.assertRaises(ValueError, ci['validate'], names, wrong, i)
            other = copy.deepcopy(names)
            other[group[0]][0] = 'unexpected'
            self.assertRaises(ValueError, ci['validate'], other, ids, i)
            del other[group[0]]
            self.assertRaises(ValueError, ci['validate'], other, ids, i)


if __name__ == '__main__':
    unittest.main()
