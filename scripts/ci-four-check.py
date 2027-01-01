"""Offline negative checks on the partition and the exact case population."""
import copy
import errno
from unittest.mock import patch
import runpy
from pathlib import Path
import unittest

ci = runpy.run_path(str(Path(__file__).with_name('ci-four.py')))


class Receipt(unittest.TestCase):
    def test_wait_for_release(self):
        with patch('socket.socket') as sock, patch('time.sleep') as sleep:
            bind = sock.return_value.__enter__.return_value.bind
            bind.side_effect = [None, OSError(errno.EADDRINUSE, 'busy'), None, None]
            ci['wait_ports']()
            self.assertEqual([c.args[0][1] for c in bind.call_args_list], [54321, 54322]*2)
            sleep.assert_called_once_with(1)

    def test_persistent_listener_and_other_errors_fail(self):
        with patch('socket.socket') as sock, patch('time.sleep') as sleep:
            bind = sock.return_value.__enter__.return_value.bind
            bind.side_effect = OSError(errno.EADDRINUSE, 'busy')
            self.assertRaisesRegex(TimeoutError, '54321', ci['wait_ports'])
            self.assertEqual(sleep.call_count, 90)
            bind.side_effect = PermissionError()
            self.assertRaises(PermissionError, ci['wait_ports'])
            self.assertEqual(sleep.call_count, 90)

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
