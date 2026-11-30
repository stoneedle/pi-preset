"""固定启动契约：只使用隔离配置、工具替身与测试自建 Python 进程。"""
import contextlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

import dev
import local_runtime as runtime
from lifecycle import Blocked


class LaunchContractTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        restore = contextlib.ExitStack()
        self.addCleanup(restore.close)
        for name in ('ROOT', 'PROJECT_KEY', 'STATE_DIR', 'TERMINAL_WINDOW', 'SETTINGS'):
            restore.enter_context(patch.object(runtime, name, None, create=True))
        runtime.write_json(self.root / '.hussar/dev.json', {})
        runtime.configure_project(self.root)
        self.java = self.root / 'jdk' / 'bin' / 'java.exe'
        self.maven = self.root / 'maven' / 'bin' / 'mvn.cmd'
        self.node = self.root / 'node' / 'node.exe'
        for file in (self.java, self.java.with_name('javac.exe'), self.maven, self.node):
            file.parent.mkdir(parents=True, exist_ok=True)
            file.touch()
        runtime.write_json(self.root / '.hussar/dev.json', {'backend_port': 9123, 'frontend_port': 9124})
        self.profile = self.root / 'profile.json'
        runtime.write_json(self.profile, {'java_home': str(self.java.parent.parent),
                                         'maven_home': str(self.maven.parent.parent),
                                         'frontend_node': str(self.node),
                                         'backend_environment': {'APPLICATION_MODE': 'fixed'},
                                         'frontend_environment': {'APPLICATION_MODE': 'fixed'}})

    def initialize(self):
        with patch.object(runtime, 'validate_spec'), patch.object(runtime.subprocess, 'run'):
            runtime.initialize('all', self.profile)

    def poison(self):
        return patch.dict(os.environ, {
            'JAVA_HOME': 'wrong-jdk', 'PATH': 'wrong-tools', 'MAVEN_OPTS': '-Xmx1m',
            'MAVEN_ARGS': '-Dmaven.compiler.release=21', 'JAVA_TOOL_OPTIONS': '-javaagent:wrong.jar',
            'JDK_JAVA_OPTIONS': '-javaagent:wrong.jar', '_JAVA_OPTIONS': '-Xmx1m',
            'NODE_OPTIONS': '--require=wrong.js', 'NODE_PATH': 'wrong-modules',
            'VUE_APP_START_PAGE': 'wrong-page', 'APPLICATION_MODE': 'wrong-mode',
        })

    @unittest.skipUnless(os.name == 'nt', 'Windows CMD execution')
    def test_maven_batch_preserves_arguments_with_spaced_tool_and_project_paths(self):
        with tempfile.TemporaryDirectory(prefix='hussar command ') as temporary:
            root = Path(temporary)
            maven = root / 'Maven Home' / 'bin' / 'mvn.cmd'
            maven.parent.mkdir(parents=True)
            capture = root / 'capture.py'
            capture.write_text('import json,sys; print(json.dumps(sys.argv[1:]))', encoding='utf-8')
            maven.write_text('@echo off\n@"' + sys.executable + '" "' + str(capture) + '" %*\n', encoding='utf-8')
            spec = {'maven': str(maven), 'environment': {'COMSPEC': os.environ['COMSPEC']}}
            pom = str(root / 'Project Space' / 'pom.xml')
            for arguments in [('-version',), ('-f', pom, '-B', '-ntp', 'compile'),
                              ('-B', '-ntp', '-DskipTests', 'compile'),
                              ('-f', pom, '-B', '-ntp', 'package')]:
                with self.subTest(arguments=arguments):
                    result = subprocess.run(runtime.maven_command(spec, *arguments),
                                            capture_output=True, text=True, check=True, timeout=10)
                    self.assertEqual(json.loads(result.stdout), list(arguments))

    def test_missing_init_and_removed_tool_never_resolve_callers_path(self):
        with patch.object(runtime.shutil, 'which') as lookup:
            with self.assertRaises(Blocked) as error:
                runtime.launch_spec('backend')
            self.assertEqual(error.exception.code, 'init_required')
            lookup.assert_not_called()
        self.initialize()
        self.java.unlink()
        with self.poison(), patch.object(runtime.shutil, 'which') as lookup:
            with self.assertRaises(Blocked) as error:
                runtime.launch_spec('backend')
            self.assertEqual(error.exception.code, 'toolchain_missing')
            lookup.assert_not_called()

    def test_init_does_not_capture_ambient_injection_and_runtime_is_frozen(self):
        with patch.dict(os.environ, {'JAVA_TOOL_OPTIONS': '-javaagent:wrong.jar',
                                   'NODE_OPTIONS': '--require=wrong.js', 'APPLICATION_MODE': 'wrong-mode'}):
            self.initialize()
        before = {name: runtime.launch_spec(name) for name in runtime.SERVICES}
        runtime.SETTINGS = None
        with self.poison(), patch.object(runtime.shutil, 'which') as lookup:
            self.assertEqual({name: runtime.launch_spec(name) for name in runtime.SERVICES}, before)
            self.assertEqual(runtime.configured_port('backend'), 9123)
            self.assertEqual(runtime.service_timeout('backend'), 1800)
            lookup.assert_not_called()
        for spec in before.values():
            env = runtime.build_environment(spec)
            self.assertEqual(env['APPLICATION_MODE'], 'fixed')
            self.assertNotIn('JAVA_TOOL_OPTIONS', env)
            self.assertNotIn('NODE_PATH', env)
            self.assertNotIn('VUE_APP_START_PAGE', env)
        self.assertEqual(before['backend']['environment']['JAVA_HOME'], str(self.java.parent.parent))
        self.assertEqual(before['frontend']['environment']['NODE_OPTIONS'], '')

    def test_failed_init_preserves_previous_launch(self):
        self.initialize()
        before = runtime.read_json(self.root / '.hussar/dev.json')
        runtime.write_json(self.profile, {'java_home': str(self.root / 'missing')})
        with self.assertRaises(Blocked):
            runtime.initialize('backend', self.profile)
        self.assertEqual(runtime.read_json(self.root / '.hussar/dev.json'), before)

    def test_custom_environment_cannot_override_owned_parameters(self):
        base = runtime.read_json(self.profile)
        for key in ('PATH', 'java_home', 'MAVEN_OPTS', 'NODE_OPTIONS', 'COMSPEC'):
            with self.subTest(key=key):
                runtime.write_json(self.profile, {**base, 'backend_environment': {key: 'override'}})
                with self.assertRaises(ValueError):
                    runtime.initialize('backend', self.profile)

    def test_project_config_edits_are_authoritative_without_hidden_snapshots(self):
        self.initialize()
        config = runtime.read_json(self.root / '.hussar/dev.json')
        config.update(backend_port=9999, backend_timeout_seconds=42, backend_args=['--application.mode=edited'])
        runtime.write_json(self.root / '.hussar/dev.json', config)
        runtime.SETTINGS = None
        with self.poison():
            self.assertEqual(runtime.configured_port('backend'), 9999)
            self.assertEqual(runtime.service_timeout('backend'), 42)
            self.assertEqual(runtime.launch_spec('backend')['args'], ['--application.mode=edited'])

    def test_apply_uses_initialized_environment_not_legacy_run_or_caller(self):
        self.initialize()
        run = self.root / 'old-run'
        run.mkdir()
        runtime.write_json(run / 'run.json', {'spec': {'maven': 'wrong-maven'}})
        state = {'generation': 'old', 'pid': 1, 'created': 'old', 'readiness': 'ready'}
        with (self.poison(), patch.object(runtime, 'service_lock', return_value=contextlib.nullcontext()),
              patch.object(dev.lifecycle, 'current', return_value=run),
              patch.object(dev.lifecycle, 'inspect', return_value=state),
              patch.object(dev, 'reload_available', return_value=True),
              patch.object(runtime, 'run_command', return_value=0) as compile):
            self.assertEqual(dev.reload_backend(type('Args', (), {'if_generation': 'old'})())['status'], 'compiled')
        command, _, env = compile.call_args.args[:3]
        self.assertIn(str(self.maven), command)
        self.assertEqual(env['JAVA_HOME'], str(self.java.parent.parent))
        self.assertNotIn('JAVA_TOOL_OPTIONS', env)
        self.assertNotIn('NODE_OPTIONS', env)

    def test_start_and_terminal_handoff_pass_exact_environment_to_real_child(self):
        self.initialize()
        for service in runtime.SERVICES:
            with self.subTest(service=service):
                run = self.root / service
                run.mkdir()
                (run / 'console.log').touch()
                spec = runtime.launch_spec(service)
                runtime.write_json(run / 'run.json', {'spec': spec})
                with (self.poison(), patch.object(runtime, 'require_free_port'),
                      patch.object(runtime, 'run_command', return_value=0),
                      patch.object(runtime, 'classpath_jar', return_value=run / 'classpath.jar'),
                      patch.object(runtime, 'start_service')):
                    runtime.start(service, run, time.time() + 10)
                launch = runtime.read_json(run / 'launch.json')
                expected = runtime.build_environment(spec)
                self.assertEqual(launch['environment'], expected)
                observed = run / 'observed.json'
                script = 'import os,json,time; from pathlib import Path; Path(' + repr(str(observed)) + ').write_text(json.dumps(dict(os.environ))); time.sleep(.2)'
                launch.update(command=[sys.executable, '-c', script], cwd=str(self.root))
                runtime.write_json(run / 'launch.json', launch)
                runtime.write_json(run / 'start.json', {})
                runtime.write_json(run / 'launch-request.json', {'deadline': time.time() + 10})
                with (self.poison(), patch.dict(os.environ, {'WT_SESSION': 'test-terminal'}),
                      patch.object(sys.stdout, 'isatty', return_value=True)):
                    self.assertEqual(runtime.serve('frontend', run), 0)
                actual = json.loads(observed.read_text())
                self.assertEqual(actual['APPLICATION_MODE'], 'fixed')
                self.assertEqual(actual['PATH'], expected['PATH'])
                self.assertNotIn('JAVA_TOOL_OPTIONS', actual)
                self.assertNotIn('MAVEN_ARGS', actual)
                self.assertNotIn('NODE_PATH', actual)
                self.assertNotIn('VUE_APP_START_PAGE', actual)


if __name__ == '__main__':
    unittest.main()
