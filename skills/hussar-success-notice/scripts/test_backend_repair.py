import contextlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import backend_repair as repair


WORKER = r'''
import json, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import backend_repair as repair
repair.runtime.configure_project(Path(sys.argv[2]))
lock = repair.RepairLock(repair.runtime.ROOT)
owner = dict(session=sys.argv[3], **repair.runtime.self_identity())
for line in sys.stdin:
    command = json.loads(line)
    if command['action'] == 'claim':
        answer = lock.claim(owner)
    elif command['action'] == 'wait':
        answer = lock.wait(command['claim'])
    else:
        answer = lock.finish(owner, command['claim'], command['result'])
    print(json.dumps(answer), flush=True)
'''


@unittest.skipUnless(os.name == 'nt', 'Windows project mutex and process identity')
class RepairLockTest(unittest.TestCase):
    def setUp(self):
        self.restore = contextlib.ExitStack()
        self.addCleanup(self.restore.close)
        self.project = Path(self.restore.enter_context(tempfile.TemporaryDirectory())).resolve()
        (self.project / '.hussar').mkdir()
        (self.project / '.hussar/dev.json').write_text('{}', encoding='utf-8')
        for key in ('ROOT', 'PROJECT_KEY', 'STATE_DIR', 'TERMINAL_WINDOW', 'SETTINGS'):
            self.restore.enter_context(patch.object(repair.runtime, key, None, create=True))
        repair.runtime.configure_project(self.project)
        self.lock = repair.RepairLock(self.project)
        self.owner = {'session': 'primary', **repair.runtime.self_identity()}

    def worker(self, session):
        process = subprocess.Popen([sys.executable, '-B', '-X', 'utf8', '-u', '-c', WORKER,
                                    str(Path(repair.__file__).parent), str(self.project), session],
                                   stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                   text=True, encoding='utf-8')

        def close():
            if process.poll() is None:
                process.terminate()
            process.wait(timeout=10)
            for stream in (process.stdin, process.stdout, process.stderr):
                stream.close()
        self.addCleanup(close)
        return process

    @staticmethod
    def send(process, command):
        process.stdin.write(json.dumps(command) + '\n')
        process.stdin.flush()

    @staticmethod
    def receive(process):
        line = process.stdout.readline()
        if not line:
            raise AssertionError(process.stderr.read())
        return json.loads(line)

    def test_same_session_reuses_claim_and_other_sessions_cannot_finish_it(self):
        claim = self.lock.claim(self.owner)
        self.assertEqual(claim['status'], 'claimed')
        self.assertEqual(self.lock.claim(self.owner)['claim'], claim['claim'])
        other = {**self.owner, 'session': 'other'}
        self.assertEqual(self.lock.claim(other)['status'], 'busy')
        with self.assertRaises(ValueError):
            self.lock.finish(other, claim['claim'], 'not my repair')
        with self.assertRaises(ValueError):
            self.lock.finish(self.owner, 'old-claim', 'stale finish')
        self.assertEqual(repair.runtime.read_json(self.lock.path)['status'], 'repairing')

    def test_results_distinguish_restored_service_and_unresolved_blocker(self):
        first = self.lock.claim(self.owner)
        result = self.lock.finish(self.owner, first['claim'], 'original endpoint verified')
        self.assertEqual(self.lock.wait(first['claim']), result)
        self.assertEqual(result['status'], 'resolved')
        second = self.lock.claim(self.owner)
        with self.assertRaises(ValueError):
            self.lock.finish(self.owner, first['claim'], 'late finish')
        blocked = self.lock.finish(self.owner, second['claim'], 'external permission required', blocked=True)
        self.assertEqual(blocked['status'], 'blocked')
        self.assertEqual(self.lock.wait(second['claim']), blocked)
        self.assertEqual(self.lock.wait(first['claim'])['status'], 'changed')

    def test_unobservable_owner_is_not_reclaimed(self):
        first = self.lock.claim(self.owner)
        with patch.object(repair, 'owner_alive', side_effect=RuntimeError('identity unavailable')):
            with self.assertRaisesRegex(RuntimeError, 'identity unavailable'):
                self.lock.claim({**self.owner, 'session': 'other'})
        self.assertEqual(repair.runtime.read_json(self.lock.path)['claim'], first['claim'])

    def test_real_competing_processes_have_one_owner_and_wait_for_its_result(self):
        processes = [self.worker(str(i)) for i in range(4)]
        for process in processes:
            self.send(process, {'action': 'claim'})
        answers = [self.receive(p) for p in processes]
        winners = [i for i, value in enumerate(answers) if value['status'] == 'claimed']
        self.assertEqual(len(winners), 1, answers)
        winner = winners[0]
        claim = answers[winner]['claim']
        self.assertTrue(all(value['claim'] == claim for value in answers))
        waiter = next(p for i, p in enumerate(processes) if i != winner)
        self.send(waiter, {'action': 'wait', 'claim': claim})
        self.send(processes[winner], {'action': 'finish', 'claim': claim, 'result': 'original request restored'})
        finished = self.receive(processes[winner])
        self.assertEqual(self.receive(waiter), finished)
        self.assertEqual(finished['status'], 'resolved')
        self.assertEqual(repair.runtime.read_json(self.lock.path), finished)

    def test_owner_exit_allows_direct_takeover_without_waiting_or_expiry(self):
        owner = self.worker('exiting')
        self.send(owner, {'action': 'claim'})
        first = self.receive(owner)
        owner.terminate()
        owner.wait(timeout=10)
        second = self.lock.claim(self.owner)
        self.assertEqual(second['status'], 'claimed')
        self.assertNotEqual(second['claim'], first['claim'])

    def test_projects_keep_separate_owners(self):
        first = self.lock.claim(self.owner)
        other = repair.RepairLock(self.project / 'other')
        second = other.claim({**self.owner, 'session': 'other-project'})
        self.assertEqual(second['status'], 'claimed')
        self.assertNotEqual(first['claim'], second['claim'])
        self.assertEqual(repair.runtime.read_json(self.lock.path)['owner'], self.owner)
        self.assertNotEqual(self.lock.mutex, other.mutex)

    def test_owner_exit_can_be_observed_and_reclaimed_without_expiry(self):
        owner = self.worker('exiting')
        self.send(owner, {'action': 'claim'})
        first = self.receive(owner)
        owner.terminate()
        owner.wait(timeout=10)
        self.assertEqual(self.lock.wait(first['claim'])['status'], 'abandoned')
        second = self.lock.claim(self.owner)
        self.assertEqual(second['status'], 'claimed')
        self.assertNotEqual(second['claim'], first['claim'])

    def test_pid_reuse_is_not_treated_as_same_owner(self):
        with patch.object(repair.runtime, 'process_creation', return_value=1.0):
            self.assertFalse(repair.owner_alive(self.owner))

    def test_interrupted_wait_does_not_release_another_sessions_claim(self):
        first = self.lock.claim(self.owner)
        with patch.object(repair.time, 'sleep', side_effect=KeyboardInterrupt):
            with self.assertRaises(KeyboardInterrupt):
                self.lock.wait(first['claim'])
        self.assertEqual(repair.runtime.read_json(self.lock.path)['status'], 'repairing')

    @unittest.skipUnless(os.environ.get('PI_SESSION_ID') or os.environ.get('CODEX_THREAD_ID'),
                         'Requires a real calling agent session')
    def test_cli_claim_survives_tool_process_exit_and_remains_project_local(self):
        script = str(Path(repair.__file__).resolve())

        def call(*args):
            result = subprocess.run([sys.executable, '-B', '-X', 'utf8', script, *args], cwd=self.project,
                                    capture_output=True, text=True, encoding='utf-8', timeout=20)
            self.assertEqual(result.returncode, 0, result.stderr + result.stdout)
            return json.loads(result.stdout)

        first = call('claim')
        second = call('claim')
        self.assertEqual(first['status'], 'claimed')
        self.assertEqual(second['claim'], first['claim'])
        self.assertNotEqual(first['owner']['pid'], os.getpid())
        self.assertTrue(repair.owner_alive(first['owner']))
        result = call('finish', '--claim', first['claim'], '--result', 'lock protocol verified')
        self.assertEqual(result['status'], 'resolved')
        self.assertEqual(call('wait', '--claim', first['claim']), result)
        self.assertEqual(self.lock.path.relative_to(self.project).as_posix(), '.hussar/backend-repair/owner.json')
        self.assertEqual((self.lock.directory / '.gitignore').read_text(encoding='utf-8'), '*\n')


if __name__ == '__main__':
    unittest.main()
