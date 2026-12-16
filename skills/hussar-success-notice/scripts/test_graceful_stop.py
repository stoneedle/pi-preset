"""真实 JVM 的受管停止回归；只创建隐藏的独立测试控制台，不操作业务服务。"""

import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import unittest

import local_runtime as runtime


JAVA = shutil.which('java.exe')
JAVAC = shutil.which('javac.exe')
PROBE = '''
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;

public class ShutdownProbe {
    public static void main(String[] args) throws Exception {
        final Path root = Paths.get(args[0]);
        final long delay = Long.parseLong(args[1]);
        final ServerSocket server = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
        Files.write(root.resolve("retr.tmp"), new byte[] {1});
        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            try {
                Files.write(root.resolve("hook-started"), new byte[] {1});
                Thread.sleep(delay);
                server.close();
                Files.delete(root.resolve("retr.tmp"));
                Files.write(root.resolve("hook-finished"), new byte[] {1});
            } catch (Exception error) { throw new RuntimeException(error); }
        }));
        Files.write(root.resolve("ready"), Integer.toString(server.getLocalPort()).getBytes(StandardCharsets.UTF_8));
        System.out.println("probe ready");
        Thread.sleep(Long.MAX_VALUE);
    }
}
'''
HOST = '''
import sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import local_runtime as runtime
# 测试替代 Terminal 接入检查；实际使用独立 Windows 控制台和真实 Java 子进程。
runtime.os.environ['WT_SESSION'] = 'isolated-stop-test'
sys.stdout.isatty = lambda: True
sys.exit(runtime.serve('backend', Path(sys.argv[2])))
'''


@unittest.skipUnless(os.name == 'nt' and JAVA and JAVAC, '需要 Windows 和本机 JDK')
class GracefulStopTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temporary = tempfile.TemporaryDirectory(prefix='hussar-stop-test-')
        cls.root = Path(cls.temporary.name)
        source = cls.root / 'ShutdownProbe.java'
        source.write_text(PROBE, encoding='utf-8')
        subprocess.run([JAVAC, '-encoding', 'UTF-8', str(source)], check=True,
                       capture_output=True, timeout=20)

    @classmethod
    def tearDownClass(cls):
        cls.temporary.cleanup()

    def launch(self, name, hook_delay=0):
        run = self.root / name
        run.mkdir()
        runtime.write_json(run / 'run.json', {
            'service': 'backend', 'spec': {'port': 0, 'success_marker': 'probe ready'},
        })
        runtime.write_json(run / 'environment.json', {})
        runtime.write_json(run / 'launch-request.json', {'deadline': time.time() + 20})
        runtime.write_json(run / 'launch.json', {
            'command': [JAVA, '-cp', str(self.root), 'ShutdownProbe', str(run), str(hook_delay)],
            'cwd': str(run), 'environment': dict(os.environ),
        })
        runtime.write_json(run / 'start.json', {})
        runtime.log_line(run, 'isolated test')
        output = (run / 'host.log').open('wb')
        self.addCleanup(output.close)
        startup = subprocess.STARTUPINFO()
        startup.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        startup.wShowWindow = subprocess.SW_HIDE
        host = subprocess.Popen([sys.executable, '-u', '-c', HOST,
                                 str(Path(runtime.__file__).parent), str(run)],
                                stdout=output, stderr=subprocess.STDOUT,
                                creationflags=subprocess.CREATE_NEW_CONSOLE, startupinfo=startup)
        self.addCleanup(self.close_host, host, run)
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            if (run / 'ready').exists() and runtime.read_json(run / 'process.json').get('child'):
                port = int((run / 'ready').read_text())
                spec = runtime.read_json(run / 'run.json')
                spec['spec']['port'] = port
                runtime.write_json(run / 'run.json', spec)
                return run, host, runtime.read_json(run / 'process.json')['child'], port
            if host.poll() is not None:
                self.fail((run / 'host.log').read_text(encoding='utf-8', errors='replace'))
            time.sleep(0.05)
        self.fail('测试 JVM 没有就绪')

    @staticmethod
    def close_host(host, run):
        runtime.force_stop(runtime.read_json(run / 'process.json').get('child'), time.time() + 5)
        if host.poll() is None:
            subprocess.run(['taskkill.exe', '/PID', str(host.pid), '/T', '/F'],
                           capture_output=True, timeout=5, creationflags=subprocess.CREATE_NO_WINDOW)
        host.wait(timeout=5)

    def test_stop_executes_hook_releases_port_and_does_not_signal_another_console(self):
        run, host, child, port = self.launch('graceful', hook_delay=250)
        other_run, other_host, other_child, other_port = self.launch('unrelated')
        started = time.monotonic()
        runtime.discard(run, time.time() + 15)
        self.assertLess(time.monotonic() - started, 3)
        self.assertTrue((run / 'hook-finished').is_file())
        self.assertFalse((run / 'retr.tmp').exists())
        self.assertFalse(runtime.process_alive(child))
        self.assertFalse(any(item['port'] == port for item in runtime.listeners()))
        self.assertTrue(runtime.process_alive(other_child))
        self.assertIsNone(other_host.poll())
        self.assertFalse((other_run / 'hook-started').exists())
        self.assertTrue(any(item['port'] == other_port for item in runtime.listeners()))
        runtime.discard(other_run, time.time() + 15)
        self.assertTrue((other_run / 'hook-finished').exists())

    def test_short_operation_budget_still_stops_the_owned_process(self):
        run, host, child, port = self.launch('short-budget', hook_delay=30000)
        started = time.monotonic()
        runtime.discard(run, time.time() + 2)
        self.assertLess(time.monotonic() - started, 3)
        self.assertFalse(runtime.process_alive(child))
        self.assertFalse(any(item['port'] == port for item in runtime.listeners()))

    def test_hung_shutdown_is_forced_after_one_ten_second_window(self):
        run, host, child, port = self.launch('hung', hook_delay=30000)
        started = time.monotonic()
        runtime.discard(run, time.time() + 30)
        elapsed = time.monotonic() - started
        self.assertGreaterEqual(elapsed, 9.8)
        self.assertLess(elapsed, 12)
        self.assertTrue((run / 'hook-started').is_file())
        self.assertFalse((run / 'hook-finished').exists())
        self.assertFalse(runtime.process_alive(child))
        self.assertFalse(any(item['port'] == port for item in runtime.listeners()))
        self.assertEqual(runtime.read_json(run / 'process.json')['phase'], 'stopped')


if __name__ == '__main__':
    unittest.main()
