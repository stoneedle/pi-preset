"""搭车契约：只读等待新的受管启动，不取得重启权限。"""
import tempfile
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import dev
import lifecycle
import local_runtime


class PiggybackTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        # 故意不提供任何启动、停止、编译、写状态或加锁方法。
        self.runtime = SimpleNamespace(
            ROOT=self.root, STATE_DIR=self.root, read_json=local_runtime.read_json,
            inspect_instance=lambda service, run: local_runtime.read_json(run / 'state.json'),
        )
        self.now = 100
        self.addCleanup(patch.stopall)
        clock = SimpleNamespace(time=lambda: self.now, sleep=lifecycle.time.sleep)
        patch.object(lifecycle, 'time', clock).start()

    def operation(self, name, at, *, status='ready', action='restart', readiness='ready'):
        run = self.root / 'runs' / name
        operation = self.root / 'operations' / name
        answer = {'status': status, 'service': 'backend', 'generation': name,
                  'code': 'startup_failed' if status == 'failed' else None}
        local_runtime.write_json(run / 'state.json', {
            'generation': name, 'readiness': readiness, 'url': 'http://localhost:8280',
        })
        local_runtime.write_json(operation / 'operation.json', {
            'id': name, 'action': action, 'requested_at': at,
            'phase': 'finished' if status else 'starting',
            'result': answer if status else None,
        })
        local_runtime.write_json(self.root / 'backend.json', {
            'current': str(run), 'operation': str(operation),
        })

    def snapshot(self):
        return {str(path.relative_to(self.root)): path.read_bytes()
                for path in self.root.rglob('*') if path.is_file()}

    def test_old_ready_and_inflight_build_are_not_mistaken_for_loaded_changes(self):
        self.operation('old', 90)
        stages = iter([
            lambda: self.operation('already-starting', 99, status=None),
            lambda: self.operation('already-starting', 99),
            lambda: self.operation('new', 101, status=None),
            lambda: self.operation('new', 101, readiness='not_ready'),
            lambda: self.operation('new', 101),
        ])
        with patch.object(lifecycle.time, 'sleep', side_effect=lambda _: next(stages)()) as sleep:
            answer = lifecycle.piggyback(self.runtime, 'backend')
        self.assertEqual(sleep.call_count, 5)
        self.assertEqual((answer['status'], answer['generation']), ('ready', 'new'))

    def test_hours_and_stop_do_not_end_wait_or_escalate_to_restart(self):
        self.operation('stopped', 101, status='stopped', action='stop')
        def later(_):
            self.now += 5 * 60 * 60
            self.operation('later', self.now, action='ensure')
        with patch.object(lifecycle.time, 'sleep', side_effect=later):
            answer = lifecycle.piggyback(self.runtime, 'backend')
        self.assertEqual(answer['generation'], 'later')
        self.assertEqual(self.now, 18100)

    def test_failed_timed_out_and_cancelled_starts_keep_waiting_until_success(self):
        self.operation('failed', 101, status='failed')
        stages = iter([
            lambda: None,  # 同一次失败保留期间仍继续等待，且不写共享状态。
            lambda: self.operation('timed-out', 102, status='timeout'),
            lambda: self.operation('cancelled', 103, status='stopped'),
            lambda: self.operation('recovered', 104),
        ])
        before = self.snapshot()
        def advance(_):
            nonlocal before
            self.assertEqual(self.snapshot(), before)
            next(stages)()
            before = self.snapshot()
        with patch.object(lifecycle.time, 'sleep', side_effect=advance) as sleep:
            answer = lifecycle.piggyback(self.runtime, 'backend')
        self.assertEqual(sleep.call_count, 4)
        self.assertEqual((answer['status'], answer['generation']), ('ready', 'recovered'))
        self.assertEqual(self.snapshot(), before)

    def test_waiters_can_share_same_ready_generation_without_consuming_event(self):
        # 两个等待者同在启动请求前登记，返回不会消费或修改共享状态。
        self.operation('shared', 101)
        before = self.snapshot()
        answers = [lifecycle.piggyback(self.runtime, 'backend') for _ in range(2)]
        self.assertEqual([item['generation'] for item in answers], ['shared', 'shared'])
        self.assertEqual(self.snapshot(), before)

    def test_second_piggyback_waits_for_another_start(self):
        self.operation('first', 101)
        self.assertEqual(lifecycle.piggyback(self.runtime, 'backend')['generation'], 'first')
        self.now = 102
        with patch.object(lifecycle.time, 'sleep',
                          side_effect=lambda _: self.operation('second', 103)) as sleep:
            answer = lifecycle.piggyback(self.runtime, 'backend')
        sleep.assert_called_once()
        self.assertEqual(answer['generation'], 'second')

    def test_cli_routes_piggyback_without_service_request_and_preserves_public_boundary(self):
        self.operation('next', 101)
        for service in ('backend', 'frontend'):
            with (self.subTest(service=service),
                  patch.object(dev.sys, 'argv', ['dev.py', 'piggyback', service]),
                  patch.object(dev.sys, 'stdout'), patch.object(dev.sys, 'stderr'),
                  patch.object(dev.runtime, 'configure_project'),
                  patch.object(dev.lifecycle, 'piggyback',
                               side_effect=lambda runtime, svc: lifecycle.result(
                                   self.runtime, svc, 'ready', state={'generation': 'next',
                                   'url': 'http://localhost:8280'})) as wait,
                  patch.object(dev.lifecycle, 'request') as request,
                  patch.object(dev.runtime, 'emit') as emit):
                self.assertEqual(dev.main(), 0)
                wait.assert_called_once_with(dev.runtime, service)
                request.assert_not_called()
                self.assertEqual(emit.call_args.args[0], {
                    'status': 'ready', 'service': service, 'url': 'http://localhost:8280',
                })

    def test_cancelled_cli_wait_does_not_request_stop(self):
        with (patch.object(dev.sys, 'argv', ['dev.py', 'piggyback']),
              patch.object(dev.sys, 'stdout'), patch.object(dev.sys, 'stderr'),
              patch.object(dev.runtime, 'configure_project'),
              patch.object(dev.lifecycle, 'piggyback', side_effect=KeyboardInterrupt),
              patch.object(dev.lifecycle, 'request') as request,
              patch.object(dev.runtime, 'emit') as emit):
            self.assertEqual(dev.main(), 130)
            self.assertEqual(emit.call_args.args[0]['status'], 'cancelled')
            request.assert_not_called()


if __name__ == '__main__':
    unittest.main()
