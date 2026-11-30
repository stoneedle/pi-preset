import os
import sys
import tempfile
import time
import threading
from pathlib import Path
import unittest
from unittest.mock import patch
import local_runtime as runtime


class StartupFailureTest(unittest.TestCase):
    @unittest.skipUnless(os.name == 'nt', 'Windows command execution')
    def test_nonzero_build_command_returns_without_waiting_for_readiness(self):
        with tempfile.TemporaryDirectory() as temp:
            run = Path(temp)
            began = time.time()
            code = runtime.run_command([sys.executable, '-c', 'def broken('], run,
                                       os.environ.copy(), run, began + 30)
            self.assertNotEqual(code, 0)
            self.assertEqual(runtime.read_json(run / 'compile.json')['state'], 'failed')
            self.assertLess(time.time() - began, 5)

    def test_failure_before_long_stack_is_not_lost(self):
        with tempfile.TemporaryDirectory() as temp:
            run = Path(temp)
            runtime.write_json(run / 'run.json', {'spec': {'success_marker': 'ready-marker'}})
            (run / 'console.log').write_text('Application run failed\n' + 'stack line\n' * 4000, encoding='utf-8')
            stopped = threading.Event()
            with patch.object(stopped, 'wait', side_effect=lambda _: stopped.set()):
                runtime.observe_backend(run, {'pid': 1}, 0, stopped)
            self.assertEqual(runtime.read_json(run / 'backend.json').get('state'), 'failed')
