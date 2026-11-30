"""Optional startup tooling must not affect projects that did not opt in."""
import contextlib
from pathlib import Path
import unittest
from unittest.mock import patch
import local_runtime as runtime
from lifecycle import Blocked


class StartupGateTests(unittest.TestCase):
    def test_unconfigured_project_needs_no_tool_build(self):
        original = ['-Dfile.encoding=UTF-8', '-agentpath:existing-rebel.dll']
        with patch.object(runtime, 'run_command') as build, patch.object(runtime, 'service_lock') as lock:
            self.assertEqual(runtime.startup_jvm_options({'jvm_options': original}, {}, Path('.'), 1), original)
            build.assert_not_called()
            lock.assert_not_called()
        self.assertEqual(len(original), 2)

    def test_tool_build_failure_propagates_before_jvm_launch(self):
        spec = {'jvm_options': [], 'maven': 'mvn.cmd', 'environment': {'COMSPEC': 'cmd.exe'},
                'startup_jar_gate_enabled': True}
        with patch.object(runtime, 'service_lock', return_value=contextlib.nullcontext()), \
                patch.object(runtime, 'run_command', return_value=1):
            with self.assertRaises(Blocked) as error:
                runtime.startup_jvm_options(spec, {'COMSPEC': 'cmd.exe'}, Path('.'), 1)
        self.assertEqual(error.exception.code, 'compile_error')

    def test_success_preserves_jrebel_options_and_does_not_mutate_spec(self):
        original = ['-agentpath:existing-rebel.dll', '-Drebel.plugins=plugin.jar']
        spec = {'jvm_options': original, 'maven': 'mvn.cmd', 'environment': {'COMSPEC': 'cmd.exe'},
                'startup_jar_gate_enabled': True}
        with patch.object(runtime, 'service_lock', return_value=contextlib.nullcontext()), \
                patch.object(runtime, 'run_command', return_value=0):
            options = runtime.startup_jvm_options(spec, {'COMSPEC': 'cmd.exe'}, Path('.'), 1)
        self.assertEqual(options[:2], original)
        self.assertTrue(options[-1].startswith('-javaagent:'))
        self.assertTrue(options[-1].endswith('startup-classpath-agent.jar'))
        self.assertEqual(len(original), 2)


if __name__ == '__main__':
    unittest.main()
