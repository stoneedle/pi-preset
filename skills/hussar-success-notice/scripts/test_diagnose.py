import tempfile
from pathlib import Path
import unittest
from unittest.mock import DEFAULT, patch

import diagnose


class DiagnosticTest(unittest.TestCase):
    def guards(self):
        return patch.multiple(diagnose.runtime, spawn_operation=DEFAULT, run_command=DEFAULT,
                              discard=DEFAULT, start=DEFAULT, initialize=DEFAULT)

    def test_inspection_retains_details_without_operating_a_service(self):
        state = {'service': 'backend', 'pid': 123, 'generation': 'owned',
                 'log_file': 'private.log', 'operation': {'id': 'operation', 'phase': 'waiting'}}
        with (patch.object(diagnose.runtime, 'configure_project'),
              patch.object(diagnose.lifecycle, 'inspect', return_value=state),
              patch.object(diagnose.lifecycle, 'request') as request,
              patch.object(diagnose, 'reload_available', return_value=True),
              patch.object(diagnose.runtime, 'launch_spec') as config,
              patch.object(diagnose.runtime, 'emit') as emit, self.guards() as guards):
            self.assertEqual(diagnose.main(['inspect', 'backend']), 0)
            self.assertEqual(emit.call_args.args[0], {'status': 'ok', **state, 'reload_available': True})
            config.assert_not_called()
            request.assert_not_called()
            for operation in guards.values():
                operation.assert_not_called()

    def test_logs_read_the_selected_operations_tail(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            operation_id = 'a' * 32
            operation = root / 'operations' / operation_id
            run = root / 'run'
            run.mkdir()
            (run / 'console.log').write_text('first\nsecond\n\x1b[31mthird\x1b[0m\n', encoding='utf-8')
            diagnose.runtime.write_json(operation / 'operation.json', {'service': 'backend', 'run': str(run)})
            with (patch.object(diagnose.runtime, 'configure_project'),
                  patch.object(diagnose.runtime, 'STATE_DIR', root, create=True),
                  patch.object(diagnose.lifecycle, 'record', return_value={}),
                  patch.object(diagnose.lifecycle, 'request') as request,
                  patch.object(diagnose.runtime, 'emit') as emit, self.guards() as guards):
                self.assertEqual(diagnose.main(['logs', 'backend', '--operation', operation_id, '--lines', '2']), 0)
                self.assertEqual(emit.call_args.args[0]['lines'], ['second', 'third'])
                request.assert_not_called()
                for action in guards.values():
                    action.assert_not_called()

    def test_logs_cannot_read_another_services_operation(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            operation_id = 'a' * 32
            diagnose.runtime.write_json(root / 'operations' / operation_id / 'operation.json',
                                        {'service': 'frontend', 'run': 'other-service'})
            with (patch.object(diagnose.runtime, 'configure_project'),
                  patch.object(diagnose.runtime, 'STATE_DIR', root, create=True),
                  patch.object(diagnose.lifecycle, 'record', return_value={}),
                  patch.object(diagnose.runtime, 'tail') as read,
                  patch.object(diagnose.runtime, 'emit') as emit, self.guards() as guards):
                self.assertEqual(diagnose.main(['logs', 'backend', '--operation', operation_id]), 1)
                self.assertEqual(emit.call_args.args[0]['status'], 'failed')
                read.assert_not_called()
                for action in guards.values():
                    action.assert_not_called()
