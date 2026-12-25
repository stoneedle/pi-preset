"""Windows 停止后置条件回归：只使用测试自建进程和监听端口。"""

import contextlib
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

import local_runtime as runtime
import lifecycle
from lifecycle import Blocked


@unittest.skipUnless(os.name == 'nt', 'Windows 本地服务')
class StopTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.run = Path(temp.name)
        self.port = 42001

    def record_run(self, child=None):
        runtime.write_json(self.run / 'run.json', {
            'service': 'backend', 'spec': {'port': self.port},
        })
        runtime.write_json(self.run / 'process.json', {
            'phase': 'running', 'child': child,
        })

    def listener(self):
        child = subprocess.Popen([
            sys.executable, '-u', '-c',
            "import socket,time; s=socket.socket(); s.bind(('127.0.0.1',0)); "
            "s.listen(); print(s.getsockname()[1],flush=True); time.sleep(30)",
        ], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
            creationflags=subprocess.CREATE_NO_WINDOW)
        self.addCleanup(self.close_child, child)
        self.port = int(child.stdout.readline())
        return child

    @staticmethod
    def close_child(child):
        if child.poll() is None:
            child.kill()
        child.wait(timeout=5)
        child.stdout.close()
        child.stderr.close()

    def test_restart_can_rebind_after_stop_command_returns_early(self):
        child = self.listener()
        self.record_run(runtime.process_identity(child.pid))
        timer = threading.Timer(0.15, child.terminate)
        self.addCleanup(timer.join, 5)

        def stop_command(command, **kwargs):
            self.assertEqual(command[:3], ['taskkill.exe', '/PID', str(child.pid)])
            timer.start()
            return subprocess.CompletedProcess(command, 0)

        with patch.object(runtime.subprocess, 'run', side_effect=stop_command), \
                patch.object(runtime, 'configured_port', return_value=self.port):
            runtime.discard(self.run, time.time() + 3)
            runtime.require_free_port('backend')
            self.assertIsNotNone(child.poll())
            with socket.socket() as replacement:
                replacement.bind(('127.0.0.1', self.port))
                replacement.listen()
        self.assertEqual(runtime.read_json(self.run / 'process.json')['phase'], 'stopped')

    def test_waits_for_owned_listener_after_process_has_exited(self):
        child = {'pid': 123456789, 'created': '2026-11-11T00:00:00+08:00'}
        self.record_run(child)
        with patch.object(runtime, 'process_alive', return_value=False), \
                patch.object(runtime, 'listeners', side_effect=[
                    [{'port': self.port, 'pid': child['pid']}], [], [],
                ]), \
                patch.object(runtime, 'configured_port', return_value=self.port):
            runtime.discard(self.run, time.time() + 1)
            runtime.require_free_port('backend')

    def test_foreign_listener_is_not_stopped_or_waited_out(self):
        foreign = self.listener()
        self.record_run()
        with patch.object(runtime, 'configured_port', return_value=self.port):
            runtime.discard(self.run, time.time() + 1)
            with self.assertRaises(Blocked) as error:
                runtime.require_free_port('backend')
        self.assertEqual(error.exception.code, 'occupied')
        self.assertIsNone(foreign.poll())

    def test_restart_replaces_real_process_and_stop_is_idempotent(self):
        old = self.listener()
        self.record_run(runtime.process_identity(old.pid))
        state = self.run / 'controller'
        runtime.write_json(state / 'backend.json', {'current': str(self.run)})
        created = []

        def start(service, run, deadline):
            child = subprocess.Popen([
                sys.executable, '-u', '-c',
                "import socket,time; s=socket.socket(); "
                f"s.bind(('127.0.0.1',{self.port})); s.listen(); print('ready',flush=True); time.sleep(30)",
            ], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                creationflags=subprocess.CREATE_NO_WINDOW)
            self.addCleanup(self.close_child, child)
            self.assertEqual(child.stdout.readline().strip(), 'ready')
            identity = runtime.process_identity(child.pid)
            runtime.write_json(run / 'process.json', {'phase': 'running', 'child': identity})
            runtime.write_json(run / 'backend.json', {'state': 'ready', 'child': identity})
            created.append(child)

        with (patch.object(runtime, 'ROOT', self.run, create=True),
              patch.object(runtime, 'STATE_DIR', state, create=True),
              patch.object(runtime, 'SETTINGS', {}, create=True),
              patch.object(runtime, 'configured_port', return_value=self.port),
              patch.object(runtime, 'service_lock', return_value=contextlib.nullcontext()),
              patch.object(runtime, 'validate_launch', return_value={'port': self.port}) as validate,
              patch.object(runtime, 'spawn_operation'),
              patch.object(runtime, 'begin_run'),
              patch.object(runtime, 'start', side_effect=start)):
            operation = lifecycle.request_locked(runtime, 'restart', 'backend', self.run.name, time.time() + 5)
            restarted = lifecycle.execute(runtime, 'backend', operation)
            self.assertEqual(restarted['status'], 'ready')
            self.assertNotEqual(restarted['current']['pid'], old.pid)
            self.assertIsNotNone(old.poll())
            self.assertEqual(len(created), 1)
            validate.reset_mock()
            for _ in range(2):
                generation = lifecycle.inspect(runtime, 'backend')['generation']
                operation = lifecycle.request_locked(runtime, 'stop', 'backend', generation, time.time() + 5)
                self.assertEqual(lifecycle.execute(runtime, 'backend', operation)['status'], 'stopped')
            self.assertIsNotNone(created[0].poll())
            self.assertEqual(len(created), 1)
            validate.assert_not_called()

    def test_timeout_does_not_claim_instance_is_stopped(self):
        child = {'pid': 123456789, 'created': '2026-11-11T00:00:00+08:00'}
        self.record_run(child)
        with patch.object(runtime, 'process_alive', side_effect=lambda identity: identity == child), \
                patch.object(runtime.subprocess, 'run',
                             return_value=subprocess.CompletedProcess([], 0)):
            with self.assertRaises(TimeoutError):
                runtime.discard(self.run, time.time() + 0.05)
        self.assertEqual(runtime.read_json(self.run / 'process.json')['phase'], 'running')


if __name__ == '__main__':
    unittest.main()
