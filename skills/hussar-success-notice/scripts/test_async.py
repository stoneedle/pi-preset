"""异步提交和等待：独立临时项目，只使用测试创建的进程。"""
import contextlib
import io
import json
import os
import socket
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

import dev
import lifecycle
import local_runtime as runtime


class AsyncTests(unittest.TestCase):
    def setUp(self):
        stack = contextlib.ExitStack()
        self.addCleanup(stack.close)
        self.root = Path(stack.enter_context(tempfile.TemporaryDirectory())).resolve()
        for name in ('ROOT', 'PROJECT_KEY', 'STATE_DIR', 'TERMINAL_WINDOW', 'SETTINGS'):
            stack.enter_context(patch.object(runtime, name, None, create=True))
        env = {**runtime.system_environment(), 'TEMP': str(self.root), 'TMP': str(self.root)}
        runtime.write_json(self.root / '.hussar/dev.json', {'process_environment': env})
        runtime.configure_project(self.root)
        self.spawn = stack.enter_context(patch.object(runtime, 'spawn_operation'))
        stack.enter_context(patch.object(runtime, 'service_lock', return_value=contextlib.nullcontext()))

    def test_restart_and_join_share_id_and_wait_reads_original_outcome(self):
        with (patch.object(runtime, 'inspect_instance', return_value={'process': 'absent', 'readiness': 'down'}),
              patch.object(runtime, 'validate_launch', return_value={})):
            launch = dev.run_task('restart', 'frontend', background=True)
            self.assertEqual(dev.run_task('ensure', 'frontend', background=True), launch)
        self.spawn.assert_called_once()
        service, operation = self.spawn.call_args.args
        self.assertEqual(launch, {'status': 'pending', 'operation_id': operation.name})
        with (patch.object(runtime, 'validate_launch', return_value={}),
              patch.object(runtime, 'require_free_port'), patch.object(runtime, 'begin_run'),
              patch.object(runtime, 'start'), patch.object(runtime, 'wait_ready', return_value={
                  'readiness': 'ready', 'generation': 'one', 'url': 'http://localhost:8081'})):
            lifecycle.execute(runtime, service, operation)
        runtime.write_json(runtime.STATE_DIR / 'frontend.json', {'operation': 'later'})
        with patch.object(lifecycle.time, 'time', return_value=time.time() + 86400):
            for _ in range(2):
                self.assertEqual(dev.feedback(lifecycle.wait(runtime, operation.name)),
                                 {'status': 'ready', 'service': 'frontend', 'url': 'http://localhost:8081'})

    def test_existing_instance_is_reused_or_observed_without_another_start(self):
        state = {'process': 'running', 'readiness': 'ready', 'compile': 'succeeded', 'url': 'http://localhost:8081'}
        with patch.object(runtime, 'inspect_instance', side_effect=[
                state.copy(), {**state, 'readiness': 'not_ready'}, state.copy()]):
            self.assertEqual(dev.run_task('ensure', 'frontend', True)['status'], 'ready')
            self.spawn.assert_not_called()
            answer = dev.run_task('ensure', 'frontend', True)
            service, operation = self.spawn.call_args.args
            lifecycle.execute(runtime, service, operation)
            self.assertEqual(lifecycle.wait(runtime, answer['operation_id'])['status'], 'ready')
            self.assertFalse(lifecycle.record(runtime, service))

    def test_wait_is_project_local_and_never_submits(self):
        for key, code in [('../other', 'invalid_operation'), ('a' * 32, 'operation_not_found')]:
            with self.subTest(key=key), self.assertRaises(lifecycle.Blocked) as error:
                lifecycle.wait(runtime, key)
            self.assertEqual(error.exception.code, code)
        self.spawn.assert_not_called()

    def test_only_active_start_and_apply_accept_async(self):
        for action in ('piggyback', 'stop', 'init', 'wait'):
            with self.subTest(action=action), contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                dev.parser().parse_args([action, 'backend', '--async'])

    def test_apply_runs_before_wait_and_does_not_replace_the_service_operation(self):
        record = runtime.STATE_DIR / 'backend.json'
        runtime.write_json(record, {'operation': 'original'})
        answer = dev.run_task('apply', 'backend', True)
        with (patch.object(lifecycle, 'request', return_value={
                'status': 'ready', 'action': 'joined', 'generation': 'one'}),
              patch.object(dev, 'reload_backend', return_value={
                  'status': 'compiled', 'service': 'backend'}) as reload):
            lifecycle.execute(runtime, *self.spawn.call_args.args, dev.run_task)
            reload.assert_called_once()
        self.assertEqual(dev.feedback(lifecycle.wait(runtime, answer['operation_id'])),
                         {'status': 'compiled', 'service': 'backend'})
        self.assertEqual(runtime.read_json(record), {'operation': 'original'})

    @unittest.skipUnless(os.name == 'nt', 'Windows worker')
    def test_cli_wait_returns_first_failure_from_ensure_all(self):
        def cli(*args):
            result = subprocess.run([sys.executable, dev.__file__, *args], cwd=self.root,
                                    capture_output=True, encoding='utf-8', timeout=25)
            return result.returncode, json.loads(result.stdout)

        # 用测试自己的监听端口触发后端占用；组合请求应到此为止。
        with socket.socket() as listener:
            listener.bind(('127.0.0.1', 0))
            listener.listen()
            (self.root / 'config').mkdir()
            (self.root / 'config/application.yml').write_text(
                f'server: {{port: {listener.getsockname()[1]}}}', encoding='utf-8')
            status, answer = cli('ensure', 'all', '--async')
            self.assertEqual(status, 0)
            self.assertEqual(answer['status'], 'pending')
            code, final = cli('wait', answer['operation_id'])
        self.assertEqual(code, 1)
        self.assertEqual(final['status'], 'blocked')
        self.assertEqual([s['service'] for s in final['services']], ['backend'])
        self.assertEqual(final['services'][0]['code'], 'occupied')
