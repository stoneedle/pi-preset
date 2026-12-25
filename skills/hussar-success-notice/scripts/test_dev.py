import argparse
import contextlib
import io
from pathlib import Path
import xml.etree.ElementTree as ET
import zipfile
import tempfile
import unittest
from unittest.mock import patch

import dev


class FrontendConfigTest(unittest.TestCase):
    def test_init_resolves_unconfigured_frontend_from_path(self):
        with (patch.object(dev.runtime, 'settings', return_value={}),
              patch.object(dev.runtime, 'module_dir', return_value=Path.cwd()),
              patch.object(dev.runtime.shutil, 'which', return_value='path-node.exe') as which):
            self.assertEqual(dev.runtime.configured_spec('frontend', initializing=True)['node'], 'path-node.exe')
            which.assert_called_once_with('node.exe')

    def test_invalid_explicit_node_never_falls_back_to_path(self):
        with tempfile.TemporaryDirectory() as temp:
            for value in (42, '', 'relative/node.exe', str(Path(temp) / 'missing.exe')):
                with (self.subTest(value=value),
                      patch.object(dev.runtime, 'settings', return_value={'frontend_node': value}),
                      patch.object(dev.runtime, 'module_dir', return_value=Path.cwd()),
                      patch.object(dev.runtime.shutil, 'which') as which):
                    with self.assertRaises((ValueError, dev.lifecycle.Blocked)):
                        dev.runtime.configured_spec('frontend')
                    which.assert_not_called()

    def test_init_persists_project_node_without_changing_path_or_other_settings(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve()
            node = root / 'node.exe'
            node.touch()
            profile = root / 'profile.json'
            dev.runtime.write_json(profile, {'frontend_node': str(node)})
            dev.runtime.write_json(root / '.hussar/dev.json', {'frontend_heap_mib': 4096})
            (root / 'hussar-front').mkdir()
            (root / 'hussar-front/.env.development').write_text('VUE_APP_HUSSAR_FRONT_PORT=9123')
            before_path = dev.os.environ.get('PATH')
            with (patch.object(dev.runtime, 'validate_spec'),
                  patch.object(dev.runtime.subprocess, 'run'),
                  contextlib.ExitStack() as restore):
                for name in ('ROOT', 'PROJECT_KEY', 'STATE_DIR', 'TERMINAL_WINDOW', 'SETTINGS'):
                    restore.enter_context(patch.object(dev.runtime, name, None, create=True))
                dev.runtime.configure_project(root)
                self.assertEqual(dev.runtime.initialize('frontend', profile)['status'], 'ok')
                dev.runtime.SETTINGS = None
                spec = dev.runtime.launch_spec('frontend')
                self.assertEqual(spec['node'], str(node))
                self.assertEqual(spec['port'], 9123)
                self.assertEqual(spec['heap_mib'], 4096)
                self.assertEqual(dev.runtime.read_json(root / '.hussar/dev.json')['frontend_node'], str(node))
            self.assertEqual(dev.os.environ.get('PATH'), before_path)


class JvmConfigTest(unittest.TestCase):
    def test_unconfigured_backend_has_bounded_heap(self):
        with (patch.object(dev.runtime, 'settings', return_value={}),
              patch.object(dev.runtime, 'ROOT', Path.cwd(), create=True)):
            options = dev.runtime.configured_spec('backend', initializing=True)['jvm_options']
        self.assertIn('-Xms2g', options)
        self.assertIn('-Xmx4g', options)
        self.assertIn('-Dfile.encoding=UTF-8', options)

    def test_explicit_jvm_options_still_replace_defaults(self):
        options = ['-Xmx3g', '-XX:+UseG1GC']
        with (patch.object(dev.runtime, 'settings', return_value={'backend_jvm_options': options}),
              patch.object(dev.runtime, 'ROOT', Path.cwd(), create=True)):
            self.assertEqual(dev.runtime.configured_spec('backend', initializing=True)['jvm_options'], options)

    def test_init_profile_persists_jvm_options_without_clearing_other_settings(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve()
            profile = root / 'profile.json'
            options = ['-Xms256m', '-Xmx1g', '-Dfile.encoding=UTF-8']
            jdk, maven = root / 'jdk', root / 'maven'
            for binary in (jdk / 'bin/java.exe', jdk / 'bin/javac.exe', maven / 'bin/mvn.cmd'):
                binary.parent.mkdir(parents=True, exist_ok=True)
                binary.touch()
            dev.runtime.write_json(profile, {'backend_jvm_options': options,
                                             'java_home': str(jdk), 'maven_home': str(maven)})
            dev.runtime.write_json(root / '.hussar/dev.json', {'frontend_heap_mib': 4096})
            with (patch.object(dev.runtime, 'validate_spec'),
                  patch.object(dev.runtime.subprocess, 'run'),
                  contextlib.ExitStack() as restore):
                for name in ('ROOT', 'PROJECT_KEY', 'STATE_DIR', 'TERMINAL_WINDOW', 'SETTINGS'):
                    restore.enter_context(patch.object(dev.runtime, name, None, create=True))
                dev.runtime.configure_project(root)
                answer = dev.runtime.initialize('backend', profile)
                self.assertEqual(answer['status'], 'ok')
                self.assertEqual(dev.feedback(answer)['services'], [{'status': 'ok', 'service': 'backend'}])
                dev.runtime.SETTINGS = None
                spec = dev.runtime.launch_spec('backend')
                self.assertEqual(spec['jvm_options'], options)
                self.assertEqual(dev.runtime.settings()['frontend_heap_mib'], 4096)
                self.assertEqual(dev.runtime.read_json(root / '.hussar/dev.json')['backend_jvm_options'], options)


class DevTest(unittest.TestCase):
    def args(self, *command):
        return dev.parser().parse_args(command)

    def test_project_discovery_is_relative_to_cwd_and_respects_nested_worktrees(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve()
            (root / 'hussar-web').mkdir()
            (root / 'hussar-web' / 'pom.xml').touch()
            worktree = root / 'separate-worktree'
            nested = worktree / 'src'
            nested.mkdir(parents=True)
            (worktree / '.git').write_text('gitdir: unused', encoding='utf-8')
            legacy = worktree / '.agents/skills/hussar-success-notice/config.json'
            dev.runtime.write_json(legacy, {'backend_port': 9900})
            self.assertEqual(dev.runtime.project_root(root / 'hussar-web'), root)
            with self.assertRaises(dev.lifecycle.Blocked) as miss:
                dev.runtime.project_root(nested)
            self.assertEqual(miss.exception.code, 'project_not_found')
            dev.runtime.write_json(worktree / '.hussar/dev.json', {})
            self.assertEqual(dev.runtime.project_root(nested), worktree)

    def test_project_root_settings_do_not_leak_across_projects(self):
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp).resolve()
            first, second = directory / 'first', directory / 'second'
            dev.runtime.write_json(first / '.hussar/dev.json', {'backend_timeout_seconds': 43})
            dev.runtime.write_json(second / '.hussar/dev.json', {})
            for project, port in ((first, 9011), (second, 9012)):
                (project / 'config').mkdir()
                (project / 'config/application.yml').write_text(f'server: {{port: {port}}}')
            with contextlib.ExitStack() as restore:
                for name in ('ROOT', 'PROJECT_KEY', 'STATE_DIR', 'TERMINAL_WINDOW', 'SETTINGS'):
                    restore.enter_context(patch.object(dev.runtime, name, None, create=True))
                dev.runtime.configure_project(first)
                first_state = dev.runtime.STATE_DIR
                self.assertEqual(dev.runtime.configured_port('backend'), 9011)
                self.assertEqual(dev.runtime.service_timeout('backend'), 43)
                dev.runtime.configure_project(second)
                self.assertEqual(dev.runtime.configured_port('backend'), 9012)
                self.assertEqual(dev.runtime.service_timeout('backend'), 1800)
                self.assertNotIn('frontend_heap_mib', dev.runtime.settings())
                self.assertNotEqual(dev.runtime.STATE_DIR, first_state)

    def test_lifecycle_commands_need_no_change_classification(self):
        for action in ('apply', 'restart', 'stop'):
            self.assertEqual(self.args(action, 'backend').action, action)
            with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                self.args(action, 'backend', '--changed', 'xml')

    def test_diagnostic_commands_are_not_public_operations(self):
        for action in ('inspect', 'logs'):
            with self.subTest(action=action), contextlib.redirect_stderr(io.StringIO()):
                with self.assertRaises(SystemExit) as rejected:
                    self.args(action, 'backend')
                self.assertEqual(rejected.exception.code, 2)

    def test_public_results_hide_runtime_details_for_start_and_apply(self):
        internal = {'status': 'ready', 'service': 'backend', 'generation': 'owned',
                    'action': 'started', 'operation_id': 'private',
                    'current': {'url': 'http://localhost:8280', 'pid': 123, 'log_file': 'private.log'}}
        for action, status in [('ensure', 'ready'), ('apply', 'compiled')]:
            answer = {**internal, 'status': status}
            with (self.subTest(action=action),
                  patch.object(dev.sys, 'argv', ['dev.py', action, 'backend']),
                  patch.object(dev.sys, 'stdout'), patch.object(dev.sys, 'stderr'),
                  patch.object(dev.runtime, 'configure_project'),
                  patch.object(dev.runtime, 'service_timeout', return_value=30),
                  patch.object(dev.lifecycle, 'request', return_value=answer),
                  patch.object(dev, 'apply_backend', return_value=answer),
                  patch.object(dev.runtime, 'emit') as emit):
                self.assertEqual(dev.main(), 0)
                self.assertEqual(emit.call_args.args[0], {
                    'status': status, 'service': 'backend', 'url': 'http://localhost:8280',
                })

    def test_public_multiservice_result_hides_each_services_runtime_details(self):
        answers = [{'status': 'ready', 'service': service, 'generation': 'owned',
                    'current': {'url': url, 'pid': 123, 'log_file': 'private.log'}}
                   for service, url in [('backend', 'http://localhost:8280'),
                                        ('frontend', 'http://localhost:8081')]]
        with (patch.object(dev.sys, 'argv', ['dev.py', 'ensure', 'all']),
              patch.object(dev.sys, 'stdout'), patch.object(dev.sys, 'stderr'),
              patch.object(dev.runtime, 'configure_project'),
              patch.object(dev.runtime, 'service_timeout', return_value=30),
              patch.object(dev.lifecycle, 'request', side_effect=answers),
              patch.object(dev.runtime, 'emit') as emit):
            self.assertEqual(dev.main(), 0)
            self.assertEqual(emit.call_args.args[0], {'status': 'ready', 'services': [
                {'status': 'ready', 'service': 'backend', 'url': 'http://localhost:8280'},
                {'status': 'ready', 'service': 'frontend', 'url': 'http://localhost:8081'},
            ]})

    def test_public_failure_keeps_error_cause_without_a_diagnostic_interface(self):
        failure = {'status': 'failed', 'service': 'backend', 'code': 'compile_error',
                   'message': '编译失败', 'operation_id': 'private', 'log_file': 'private.log',
                   'current': {'pid': 123}, 'diagnostics': [{'message': 'missing symbol: Example'}]}
        with (patch.object(dev.sys, 'argv', ['dev.py', 'ensure', 'backend']),
              patch.object(dev.sys, 'stdout'), patch.object(dev.sys, 'stderr'),
              patch.object(dev.runtime, 'configure_project'),
              patch.object(dev.runtime, 'service_timeout', return_value=30),
              patch.object(dev.lifecycle, 'request', return_value=failure),
              patch.object(dev.runtime, 'emit') as emit):
            self.assertEqual(dev.main(), 1)
            self.assertEqual(emit.call_args.args[0], {
                'status': 'failed', 'service': 'backend', 'code': 'compile_error',
                'message': '编译失败\nmissing symbol: Example',
            })

    def test_intent_calls_do_not_accept_user_selected_project_timeout_or_generation(self):
        for action in [('--project-dir', 'C:/repo', 'ensure'),
                       ('ensure', 'backend', '--timeout', '170'),
                       ('apply', 'backend', '--changed', 'xml', '--if-generation', 'arbitrary'),
                       ('ensure', 'backend', '--java-home', 'other-jdk'),
                       ('apply', 'backend', '--profile', 'override.json'),
                       ('restart', 'frontend', '--node-options', '--require=other.js')]:
            with self.subTest(action=action), contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                self.args(*action)

    def test_unmanaged_listener_is_not_reused_or_stopped(self):
        with (patch.object(dev.runtime, 'configured_port', return_value=8283),
              patch.object(dev.runtime, 'listeners', return_value=[{'port': 8283, 'pid': 4488}]),
              patch.object(dev.lifecycle, 'record', return_value={}),
              patch.object(dev.runtime, 'ROOT', Path.cwd(), create=True),
              patch.object(dev.runtime, 'spawn_operation') as spawn,
              patch.object(dev.runtime, 'discard') as discard):
            answer = dev.lifecycle.request_locked(dev.runtime, 'ensure', 'backend', None, 0)
            self.assertEqual((answer['status'], answer['code']), ('blocked', 'occupied'))
            spawn.assert_not_called()
            discard.assert_not_called()

    def test_apply_build_failure_never_restarts(self):
        ready = {'status': 'ready', 'generation': 'old', 'current': {}}
        with (patch.object(dev.lifecycle, 'request', return_value=ready) as request,
              patch.object(dev, 'reload_backend', return_value={'status': 'failed', 'code': 'compile_error'})):
            self.assertEqual(dev.apply_backend()['code'], 'compile_error')
            self.assertEqual(request.call_count, 1)
            self.assertEqual(request.call_args.args[1], 'ensure')

    def test_existing_pending_ensure_joins_the_same_operation(self):
        with tempfile.TemporaryDirectory() as temp:
            state = Path(temp)
            op = state / 'operations' / 'existing'
            dev.runtime.write_json(op / 'operation.json', {'action': 'ensure'})
            dev.runtime.write_json(state / 'backend.json', {'operation': str(op)})
            with (patch.object(dev.runtime, 'STATE_DIR', state, create=True),
                  patch.object(dev.runtime, 'service_lock', return_value=contextlib.nullcontext()),
                  patch.object(dev.runtime, 'service_timeout', return_value=30),
                  patch.object(dev.lifecycle, 'wait_operation', return_value={'status': 'ready', 'action': 'started'}) as wait,
                  patch.object(dev.runtime, 'spawn_operation') as spawn):
                answer = dev.lifecycle.request(dev.runtime, 'ensure', 'backend')
                self.assertEqual(answer['action'], 'joined')
                self.assertEqual(wait.call_args.args[2], op)
                spawn.assert_not_called()

    def test_stop_cancels_queued_start_and_never_starts_a_service(self):
        with tempfile.TemporaryDirectory() as temp:
            state = Path(temp)
            op = state / 'operations' / 'queued'
            dev.runtime.write_json(op / 'operation.json', {
                'id': 'queued', 'service': 'backend', 'action': 'ensure',
                'expected': 'none', 'phase': 'queued', 'deadline': dev.time.time() + 10,
            })
            dev.runtime.write_json(state / 'backend.json', {'operation': str(op)})
            with (patch.object(dev.runtime, 'ROOT', state, create=True),
                  patch.object(dev.runtime, 'STATE_DIR', state, create=True),
                  patch.object(dev.runtime, 'SETTINGS', {}, create=True),
                  patch.object(dev.runtime, 'listeners', return_value=[]),
                  patch.object(dev.runtime, 'service_lock', return_value=contextlib.nullcontext()),
                  patch.object(dev.runtime, 'validate_launch', return_value={}),
                  patch.object(dev.runtime, 'spawn_operation'),
                  patch.object(dev.runtime, 'start') as start,
                  patch.object(dev.lifecycle, 'wait_operation',
                               side_effect=lambda rt, svc, operation, _: dev.lifecycle.execute(rt, svc, operation))):
                answer = dev.lifecycle.request(dev.runtime, 'stop', 'backend')
                self.assertEqual(answer['status'], 'stopped')
                self.assertTrue((op / 'cancel-request.json').exists())
                start.assert_not_called()

    def test_jrebel_template_is_rendered_to_run_classpath_not_build_output(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            output = root / 'module & text' / 'target'
            (output / 'classes').mkdir(parents=True)
            (output / 'runtime-classpath.txt').write_text('', encoding='utf-8')
            jar = dev.runtime.classpath_jar(output, root, jrebel_enabled=True)
            config = root / 'resources' / 'rebel.xml'
            directory = ET.parse(config).find('.//{http://www.zeroturnaround.com}dir')
            self.assertEqual(directory.attrib['name'], str(output / 'classes'))
            self.assertFalse((output / 'classes' / 'rebel.xml').exists())
            with zipfile.ZipFile(jar) as archive:
                manifest = archive.read('META-INF/MANIFEST.MF').replace(b'\r\n ', b'')
            self.assertIn((config.parent.as_uri() + '/').encode(), manifest)

    def test_ensure_starts_after_exit_without_discarding_old_instance(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            old = root / 'runs' / 'frontend-old'
            old.mkdir(parents=True)
            record = root / 'frontend.json'
            dev.runtime.write_json(record, {'current': str(old)})
            exited = dict(generation=old.name, source='managed', process='exited',
                          readiness='down', compile='succeeded')
            ready = {**exited, 'generation': 'new', 'process': 'running', 'readiness': 'ready'}
            with (patch.object(dev.runtime, 'ROOT', root, create=True),
                  patch.object(dev.runtime, 'STATE_DIR', root, create=True),
                  patch.object(dev.runtime, 'service_lock', return_value=contextlib.nullcontext()),
                  patch.object(dev.runtime, 'spawn_operation'),
                  patch.object(dev.runtime, 'service_timeout', return_value=30),
                  patch.object(dev.lifecycle, 'inspect', return_value=exited),
                  patch.object(dev.runtime, 'validate_launch', return_value={}),
                  patch.object(dev.runtime, 'require_free_port'),
                  patch.object(dev.runtime, 'begin_run'),
                  patch.object(dev.runtime, 'start'),
                  patch.object(dev.runtime, 'wait_ready', return_value=ready),
                  patch.object(dev.runtime, 'discard') as discard):
                op = dev.lifecycle.request_locked(dev.runtime, 'ensure', 'frontend', None, 0)
                self.assertIsInstance(op, Path)
                dev.lifecycle.execute(dev.runtime, 'frontend', op)
                self.assertEqual(dev.runtime.read_json(op / 'operation.json')['result']['action'], 'started')
                self.assertEqual(dev.runtime.read_json(record)['last_run'], str(old))
                discard.assert_not_called()

    def test_reload_rejects_stale_and_unverified_instances_and_checks_pid(self):
        args = argparse.Namespace(if_generation='backend-current')
        self.addCleanup(patch.stopall)
        patch.object(dev.runtime, 'service_timeout', return_value=10).start()
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            log = root / 'console.log'
            state = dict(service='backend', generation=args.if_generation, source='managed',
                         readiness='ready', pid=123, created='original', log_file=str(log))
            with (patch.object(dev.runtime, 'ROOT', root, create=True),
                  patch.object(dev.runtime, 'service_lock', return_value=contextlib.nullcontext()),
                  patch.object(dev.lifecycle, 'inspect', return_value={**state, 'generation': 'new'}) as inspect,
                  patch.object(dev.lifecycle, 'current', return_value=root),
                  patch.object(dev.runtime, 'launch_spec', return_value={
                      'maven': 'mvn.cmd', 'environment': {'COMSPEC': 'cmd.exe'}}),
                  patch.object(dev.runtime, 'module_dir', return_value=root / 'hussar-web'),
                  patch.object(dev.runtime, 'run_command', return_value=0) as compile):
                self.assertEqual(dev.reload_backend(args)['code'], 'generation_changed')
                inspect.return_value = state
                self.assertEqual(dev.reload_backend(args)['code'], 'reload_unverified')
                compile.assert_not_called()

                classes = root / 'hussar-web' / 'target' / 'classes'
                log.write_text(f"JRebel: Directory '{classes}' will be monitored for changes.\n"
                               'JRebel: Ready config JRebel MybatisPlus plugin(1.0.7)...\n', encoding='utf-8')
                with log.open('a', encoding='utf-8') as stream:
                    stream.write('x' * (256 * 1024) + '\n')
                    stream.write('JRebel:  Failed to acquire a seat from License Server!\n')
                self.assertEqual(dev.reload_backend(args)['code'], 'jrebel_license_unavailable')
                self.assertFalse(dev.reload_available(state))
                compile.assert_not_called()
                with log.open('a', encoding='utf-8') as stream:
                    stream.write('JRebel:  License acquired from License Server: test\n')
                answer = dev.reload_backend(args)
                self.assertEqual((answer['status'], answer['pid']), ('compiled', 123))
                self.assertTrue(compile.call_args.args[0].endswith('compile"'))
                self.assertEqual(compile.call_args.args[1], root / 'hussar-web')

                inspect.side_effect = [state, {**state, 'pid': 456}]
                self.assertEqual(dev.reload_backend(args)['code'], 'instance_changed')
