#!/usr/bin/env python3
"""Windows 本地增量编译、进程托管与就绪观测。"""

import ctypes
from ctypes import wintypes
from contextlib import contextmanager
from datetime import datetime
import hashlib
import json
import math
import os
from pathlib import Path
from xml.sax.saxutils import escape
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import zipfile

from lifecycle import Blocked, Cancelled, check_operation
ASSETS = Path(__file__).resolve().parents[1] / 'assets'

MAIN_CLASS = 'com.jxdinfo.hussar.example.HussarApplication'
SUCCESS_MARKER = 'HussarApplication is success'
BACKEND_TIMEOUT_SECONDS = 1800
STOP_GRACE_SECONDS = 10
FORCE_STOP_SECONDS = 3
PROJECT_SETTINGS = Path('.hussar/dev.json')
MODULE_DEFAULTS = {'backend': 'hussar-web', 'frontend': 'hussar-front'}
CONFIG_KEYS = frozenset(('backend_main_class', 'backend_jvm_options', 'backend_success_marker',
                         'frontend_heap_mib', 'frontend_node', 'java_home', 'maven_home', 'jrebel_enabled', 'startup_jar_gate_enabled',
                         'process_environment', 'terminal',
                         'jrebel_agent', 'jrebel_plugin')) | {
    f'{service}_{key}' for service in MODULE_DEFAULTS for key in ('module', 'timeout_seconds')}
SERVICES = {
    'backend': {'port': 8280},
    'frontend': {'port': 8081, 'ready_path': '/index.html'},
}
SYSTEM_ENVIRONMENT_KEYS = ('SYSTEMROOT', 'WINDIR', 'SYSTEMDRIVE', 'COMSPEC', 'TEMP', 'TMP',
                           'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'PROGRAMFILES',
                           'PROGRAMFILES(X86)', 'PROGRAMW6432', 'USERNAME', 'USERDOMAIN', 'PATHEXT', 'OS')


def error_reason(error):
    if isinstance(error, subprocess.CalledProcessError):
        captured = [str(value).strip() for value in (error.stdout, error.stderr) if value]
        if captured:
            return f'{error}: ' + '\n'.join(captured)
    return str(error)


def emit(value):
    print(json.dumps(value, ensure_ascii=False, separators=(',', ':')), flush=True)


def read_json(path):
    try:
        return json.loads(path.read_text(encoding='utf-8'))
    except FileNotFoundError:
        return {}


def write_json(path, value):
    # 每份状态由其执行者写入；读者直接读取原子替换后的文件。
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix('.tmp')
    temp.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding='utf-8')
    deadline = time.monotonic() + 1
    while True:
        try:
            temp.replace(path)
            return
        except PermissionError as error:
            # Windows 文件扫描可能短暂持有未共享 DELETE 的句柄。
            if error.winerror not in (5, 32, 33) or time.monotonic() >= deadline:
                raise
            time.sleep(0.01)


@contextmanager
def service_lock(service, *, project_scoped=True, deadline=None):
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.CreateMutexW.argtypes = [wintypes.LPVOID, wintypes.BOOL, wintypes.LPCWSTR]
    kernel.CreateMutexW.restype = wintypes.HANDLE
    kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    kernel.ReleaseMutex.argtypes = [wintypes.HANDLE]
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    name = f'hussar-success-notice-{PROJECT_KEY}-{service}' if project_scoped else f'hussar-success-notice-{service}'
    handle = kernel.CreateMutexW(None, False, f'Local\\{name}')
    if not handle:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        seconds = 30 if deadline is None else max(0, deadline - time.time())
        code = kernel.WaitForSingleObject(handle, min(0xFFFFFFFE, int(seconds * 1000)))
        if code == 0x102:
            raise TimeoutError(f'timed out waiting for {service} lock')
        if code not in (0, 0x80):
            raise ctypes.WinError(ctypes.get_last_error())
        try:
            yield
        finally:
            kernel.ReleaseMutex(handle)
    finally:
        kernel.CloseHandle(handle)


def terminal_profile():
    fragment = read_json(Path(__file__).with_name('terminal-profile.json'))
    local_app_data = Path(os.environ['LOCALAPPDATA'])
    destination = local_app_data / 'Microsoft/Windows Terminal/Fragments/hussar-success-notice/profile.json'
    with service_lock('terminal-profile', project_scoped=False):
        if read_json(destination) != fragment:
            write_json(destination, fragment)
            settings = local_app_data / 'Packages/Microsoft.WindowsTerminal_8wekyb3d8bbwe/LocalState/settings.json'
            if settings.exists():
                os.utime(settings, None)
                time.sleep(1)
    return fragment['profiles'][0]['guid']


def launch_tab(command, title):
    spec = read_json(Path(command[-1]) / 'run.json')['spec']
    environment = build_environment(spec)
    terminal = spec['terminal']
    if not terminal:
        raise RuntimeError('Windows Terminal (wt.exe) is required')
    # 当前 worker 已脱离调用方 Job，直接打开 Terminal，不再另建启动代理。
    subprocess.run([terminal, '-w', TERMINAL_WINDOW, 'new-tab', '-p', terminal_profile(),
                    '--title', title, '--suppressApplicationTitle', '-d', str(ROOT), *command],
                   cwd=ROOT, capture_output=True, text=True, errors='replace', check=True,
                   env=environment, timeout=15, creationflags=subprocess.CREATE_NO_WINDOW)


def tail(path, lines=40):
    if not path.exists():
        return ''
    with path.open('rb') as file:
        file.seek(max(0, path.stat().st_size - 32768))
        return '\n'.join(file.read().decode('utf-8', errors='replace').splitlines()[-lines:])


def listeners():
    """直接读取 IPv4／IPv6 监听归属，不启动 PowerShell。"""
    class Tcp4Row(ctypes.Structure):
        _fields_ = [(name, wintypes.DWORD) for name in
                    ('state', 'local_address', 'local_port', 'remote_address', 'remote_port', 'pid')]

    class Tcp6Row(ctypes.Structure):
        _fields_ = [('local_address', ctypes.c_ubyte * 16), ('local_scope', wintypes.DWORD),
                    ('local_port', wintypes.DWORD), ('remote_address', ctypes.c_ubyte * 16),
                    ('remote_scope', wintypes.DWORD), ('remote_port', wintypes.DWORD),
                    ('state', wintypes.DWORD), ('pid', wintypes.DWORD)]

    get_table = ctypes.WinDLL('iphlpapi').GetExtendedTcpTable
    get_table.argtypes = [wintypes.LPVOID, ctypes.POINTER(wintypes.DWORD), wintypes.BOOL,
                         wintypes.ULONG, ctypes.c_int, wintypes.ULONG]
    get_table.restype = wintypes.DWORD
    rows = []
    for family, row_type in ((socket.AF_INET, Tcp4Row), (socket.AF_INET6, Tcp6Row)):
        size = wintypes.DWORD()
        code = get_table(None, ctypes.byref(size), False, family, 3, 0)
        while code == 122:
            buffer = ctypes.create_string_buffer(size.value)
            code = get_table(buffer, ctypes.byref(size), False, family, 3, 0)
        if code:
            raise ctypes.WinError(code)
        count = wintypes.DWORD.from_buffer_copy(buffer).value
        for index in range(count):
            row = row_type.from_buffer_copy(buffer, 4 + index * ctypes.sizeof(row_type))
            rows.append({'port': socket.ntohs(row.local_port & 0xFFFF), 'pid': row.pid})
    return rows


def require_free_port(service):
    port = configured_port(service)
    if any(item['port'] == port for item in listeners()):
        raise Blocked('occupied', f'端口 {port} 已被占用；未停止其他进程')


def http_ready(port, path):
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(f'http://127.0.0.1:{port}{path}', timeout=3) as response:
            return response.status == 200 and b'<html' in response.read(4096).lower()
    except (OSError, urllib.error.URLError):
        return False


def project_root(directory):
    start = Path(directory).resolve()
    for candidate in (start, *start.parents):
        if (candidate / PROJECT_SETTINGS).is_file() or (candidate / MODULE_DEFAULTS['backend'] / 'pom.xml').is_file():
            return candidate
        if (candidate / '.git').exists():
            break
    raise Blocked('project_not_found',
                  f'当前目录不属于已识别的 Hussar 项目：{start}。从项目目录运行；自定义布局在项目根放 .hussar/dev.json。')


def project_key(project_dir):
    identity = os.path.normcase(str(project_dir.resolve()))
    return hashlib.sha256(identity.encode('utf-8')).hexdigest()[:12]


def project_state_dir(project_dir):
    environment = read_json(project_dir / PROJECT_SETTINGS).get('process_environment', {})
    temporary = environment.get('TEMP') or environment.get('TMP') or tempfile.gettempdir()
    return Path(temporary) / 'hussar-success-notice' / project_key(project_dir)


def configure_project(directory):
    global ROOT, PROJECT_KEY, STATE_DIR, TERMINAL_WINDOW, SETTINGS
    ROOT = project_root(directory)
    PROJECT_KEY = project_key(ROOT)
    STATE_DIR = project_state_dir(ROOT).resolve() / 'controller'
    TERMINAL_WINDOW = f'hussar-{ROOT.name}-{PROJECT_KEY}'
    SETTINGS = None


def settings():
    global SETTINGS
    if SETTINGS is None:
        SETTINGS = read_json(ROOT / PROJECT_SETTINGS)
    return SETTINGS


def module_dir(service):
    value = Path(settings().get(service + '_module', MODULE_DEFAULTS[service]))
    directory = (ROOT / value).resolve()
    if value.is_absolute() or not directory.is_relative_to(ROOT):
        raise ValueError(f'{service}_module must be a path within the project')
    return directory


def success_marker():
    value = settings().get('backend_success_marker', SUCCESS_MARKER)
    if not isinstance(value, str) or not value.strip():
        raise ValueError('backend_success_marker must be a nonempty string')
    return value


def configured_tool(values, key, executable):
    value = values.get(key)
    if value is None:
        return shutil.which(executable), None
    directory = Path(value).expanduser()
    binary = directory / 'bin' / executable
    if not directory.is_absolute() or not binary.is_file():
        raise Blocked('toolchain_missing', f'{key} must contain bin/{executable}: {directory}')
    return str(binary), str(directory)


def system_environment():
    return {key.upper(): value for key, value in os.environ.items() if key.upper() in SYSTEM_ENVIRONMENT_KEYS}


def maven_command(spec, *arguments):
    # CMD needs an outer quote pair around the entire batch command. Passing an
    # argv list lets Python quote for an EXE, which breaks when both paths contain spaces.
    shell = subprocess.list2cmdline([spec['environment']['COMSPEC'], '/d', '/s', '/c'])
    batch = subprocess.list2cmdline([spec['maven'], *arguments])
    return shell + ' "' + batch + '"'


def build_environment(spec):
    if not isinstance(spec.get('environment'), dict):
        raise Blocked('init_required', '服务尚未固定运行环境，请执行 init')
    return dict(spec['environment'])


def initialize_environment(service, spec):
    baseline = settings().get('process_environment')
    if not isinstance(baseline, dict):
        raise Blocked('init_required', '请先执行 init，环境保存在项目 .hussar/dev.json')
    env = dict(baseline)
    directories = [str(Path(spec['node']).parent)] if service == 'frontend' else [
        str(Path(spec['java']).parent), str(Path(spec['maven']).parent)]
    env['PATH'] = os.pathsep.join([*directories, baseline.get('PATH', '')])
    env.update(PYTHONUTF8='1', PYTHONIOENCODING='utf-8', FORCE_COLOR='0')
    if service == 'backend':
        env['JAVA_HOME'] = spec['java_home']
        env['MAVEN_OPTS'] = '-Dfile.encoding=UTF-8'
        env['MAVEN_SKIP_RC'] = '1'
    else:
        env['NODE_OPTIONS'] = f"--max-old-space-size={spec['heap_mib']}" if spec['heap_mib'] else ''
        env['VUE_APP_DEV_SERVER_OPEN'] = ''
    return env


def launch_spec(service):
    spec = configured_spec(service)
    spec['environment'] = initialize_environment(service, spec)
    spec['terminal'] = settings().get('terminal')
    return spec


def jrebel_options():
    result = []
    for key, prefix in (('jrebel_agent', '-agentpath:'), ('jrebel_plugin', '-Drebel.plugins=')):
        value = settings().get(key)
        if not isinstance(value, str) or not value or not (path := Path(value)).is_absolute() or not path.is_file():
            raise Blocked('jrebel_setup_required', f'请通过 init backend --profile 配置有效的 {key}')
        result.append(prefix + str(path.resolve()))
    return result


def initialize(service, profile, jrebel_dir=None):
    global SETTINGS
    overrides = {}
    if profile is not None:
        if not profile.is_file():
            raise ValueError(f'配置文件不存在：{profile}')
        overrides = read_json(profile)
        if not isinstance(overrides, dict) or set(overrides) - CONFIG_KEYS:
            raise ValueError('配置必须是 JSON 对象，且仅包含安装参考列出的字段')
    if jrebel_dir is not None:
        if service == 'frontend':
            raise ValueError('--jrebel-dir is only used by the backend')
        directory = jrebel_dir.resolve()
        installation = read_json(directory / 'config.json')
        overrides.update(jrebel_agent=str(directory / installation['agent']),
                         jrebel_plugin=str(directory / installation['plugin']), jrebel_enabled=True)
    previous = settings()
    SETTINGS = {**previous, **overrides}
    SETTINGS.setdefault('process_environment', {**system_environment(), 'PATH': os.environ.get('PATH', '')})
    SETTINGS.setdefault('terminal', shutil.which('wt.exe', path=SETTINGS['process_environment']['PATH']))
    services, prepared = [], {}
    for name in SERVICES if service == 'all' else (service,):
        spec = configured_spec(name, initializing=True)
        if name == 'backend':
            if not spec['java'] or not spec['maven']:
                raise Blocked('toolchain_missing', 'init backend 需要 JDK 和 Maven')
            spec['java_home'] = str(Path(spec['java']).resolve().parent.parent)
            if not (Path(spec['java_home']) / 'bin' / 'javac.exe').is_file():
                raise Blocked('toolchain_missing', 'init backend 需要完整 JDK（包含 javac.exe）')
        elif not spec['node']:
            raise Blocked('toolchain_missing', 'init frontend 需要 Node')
        for key in ('node',) if name == 'frontend' else ('java', 'maven'):
            spec[key] = str(Path(spec[key]).resolve())
        spec['environment'] = initialize_environment(name, spec)
        spec['terminal'] = SETTINGS['terminal']
        validate_spec(name, spec)
        tool = spec['java'] if name == 'backend' else spec['node']
        subprocess.run([tool, '-version' if name == 'backend' else '--version'],
                       env=build_environment(spec), capture_output=True, check=True, timeout=15)
        if name == 'backend':
            subprocess.run(maven_command(spec, '-version'),
                           env=build_environment(spec), capture_output=True, check=True, timeout=15)
        prepared[name] = spec
        services.append({'status': 'ok', 'service': name, 'module': spec['module'], 'port': spec['port']})
    tools = {}
    if 'backend' in prepared:
        tools.update(java_home=prepared['backend']['java_home'],
                     maven_home=str(Path(prepared['backend']['maven']).parent.parent))
    if 'frontend' in prepared:
        tools['frontend_node'] = prepared['frontend']['node']
    with service_lock('configuration'):
        merged = {**read_json(ROOT / PROJECT_SETTINGS), **SETTINGS, **tools}
        SETTINGS = {key: value for key, value in merged.items() if key in CONFIG_KEYS}
        write_json(ROOT / PROJECT_SETTINGS, SETTINGS)
    return {'status': 'ok', 'services': services, 'message': '配置已保存到项目 .hussar/dev.json'}


def configured_port(service):
    module = module_dir(service)
    port = SERVICES[service]['port']
    if service == 'frontend':
        from dotenv import dotenv_values
        for name in ('.env.development.local', '.env.development', '.env.local', '.env'):
            value = dotenv_values(module / name, interpolate=False).get('VUE_APP_HUSSAR_FRONT_PORT')
            if value:
                return int(value)
        return port

    import yaml
    resources = module / 'src/main/resources'

    def documents(path):
        if path.is_file():
            for doc in yaml.safe_load_all(path.read_text(encoding='utf-8-sig')):
                if not doc:
                    continue
                yield doc
                source = doc.get('spring', {}).get('config', {}).get('import')
                if isinstance(source, str) and source.startswith('classpath:'):
                    yield from documents(resources / source.removeprefix('classpath:').lstrip('/'))

    layers = list(documents(resources / 'application.yml'))
    profile = next((d['spring']['profiles']['active'] for d in layers
                    if d.get('spring', {}).get('profiles', {}).get('active')), None)
    if profile:
        layers.extend(documents(resources / f'application-{profile}.yml'))
    layers.extend(documents(ROOT / 'config/application.yml'))
    if profile:
        layers.extend(documents(ROOT / f'config/application-{profile}.yml'))
    for doc in layers:
        active = doc.get('spring', {}).get('config', {}).get('activate', {}).get('on-profile')
        if active and profile not in (active if isinstance(active, list) else [active]):
            continue
        port = doc.get('server', {}).get('port', port)
    return int(port)


def service_timeout(service):
    value = settings().get(service + '_timeout_seconds', 300 if service == 'frontend' else BACKEND_TIMEOUT_SECONDS)
    if not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value) or value <= 0:
        raise ValueError('service timeout must be positive')
    return float(value)


def configured_spec(service, *, initializing=False):
    values = settings()
    required = ('frontend_node',) if service == 'frontend' else ('java_home', 'maven_home')
    if not initializing and any(not values.get(key) for key in required):
        raise Blocked('init_required', f'请通过 init {service} 在项目 .hussar/dev.json 固定工具链')
    spec = {'port': configured_port(service), 'module': str(module_dir(service))}
    if service == 'frontend':
        heap = values.get('frontend_heap_mib')
        if heap is not None and (type(heap) is not int or heap <= 0):
            raise ValueError('frontend_heap_mib must be a positive integer')
        node = values.get('frontend_node')
        if node is not None:
            if not isinstance(node, str) or not Path(node).is_absolute():
                raise ValueError('frontend_node must be an absolute path to node.exe')
            if not Path(node).is_file():
                raise Blocked('toolchain_missing', f'frontend_node does not exist: {node}')
        else:
            node = shutil.which('node.exe')
        spec.update(heap_mib=heap, node=node)
    else:
        options = values.get('backend_jvm_options', read_json(ASSETS / 'jvm.config.json')['backend_jvm_options'])
        if not isinstance(options, list) or not all(isinstance(item, str) for item in options):
            raise ValueError('backend_jvm_options must be an array of strings')
        gate = values.get('startup_jar_gate_enabled', False)
        if type(gate) is not bool:
            raise ValueError('startup_jar_gate_enabled must be a boolean')
        rebel = values.get('jrebel_enabled', False)
        if type(rebel) is not bool:
            raise ValueError('jrebel_enabled must be a boolean')
        if rebel:
            if any(option.startswith(('-agentpath:', '-Drebel.plugins=')) for option in options):
                raise ValueError('jrebel_enabled 与手写 -agentpath/-Drebel.plugins 不可同时配置')
            options = [*options, *jrebel_options()]
        java_values = dict(values)
        if not java_values.get('java_home') and os.environ.get('JAVA_HOME'):
            java_values['java_home'] = os.environ['JAVA_HOME']
        java, java_home = configured_tool(java_values, 'java_home', 'java.exe')
        maven, _ = configured_tool(values, 'maven_home', 'mvn.cmd')
        main = values.get('backend_main_class', MAIN_CLASS)
        if not isinstance(main, str) or not re.fullmatch(r'[\w$]+(?:\.[\w$]+)+', main):
            raise ValueError('backend_main_class 必须是 Java 全限定类名')
        spec.update(jvm_options=options, java=java, maven=maven, java_home=java_home,
                    main_class=main, jrebel_enabled=rebel, startup_jar_gate_enabled=gate, success_marker=success_marker())
    return spec


def validate_launch(service):
    spec = launch_spec(service)
    validate_spec(service, spec)
    return spec


def validate_spec(service, spec):
    if not spec.get('terminal') or not Path(spec['terminal']).is_file():
        raise Blocked('toolchain_missing', 'Windows Terminal (wt.exe) is required')
    module = Path(spec['module'])
    if service == 'backend':
        if not (module / 'pom.xml').is_file():
            raise Blocked('unsupported_layout', f'未找到 Maven 模块：{module / "pom.xml"}')
        if not spec['java'] or not spec['maven']:
            raise Blocked('toolchain_missing', '后端需要 Java 和 Maven')
    elif not spec['node'] or not (module / 'node_modules' / '@vue' / 'cli-service' / 'package.json').is_file():
        raise Blocked('unsupported_layout', f'前端需要 Node 和已安装的 Vue CLI 模块：{module}')
    return spec


def process_creation(pid):
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.GetProcessTimes.argtypes = [wintypes.HANDLE] + [ctypes.POINTER(wintypes.FILETIME)] * 4
    kernel.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    handle = kernel.OpenProcess(0x1000, False, pid)
    if not handle:
        return None
    try:
        code = wintypes.DWORD()
        times = [wintypes.FILETIME() for _ in range(4)]
        if not kernel.GetExitCodeProcess(handle, ctypes.byref(code)) or code.value != 259:
            return None
        if not kernel.GetProcessTimes(handle, *(ctypes.byref(value) for value in times)):
            return None
        ticks = (times[0].dwHighDateTime << 32) | times[0].dwLowDateTime
        return (ticks - 116444736000000000) / 10000000
    finally:
        kernel.CloseHandle(handle)


def process_alive(identity):
    if not identity:
        return False
    created = process_creation(identity['pid'])
    return created is not None and abs(created - datetime.fromisoformat(identity['created']).timestamp()) < 0.00001


def process_identity(pid):
    created = process_creation(pid)
    if created is None:
        return None
    return {'pid': pid, 'created': datetime.fromtimestamp(created).astimezone().isoformat()}


def self_identity():
    return process_identity(os.getpid())


def spawn_operation(service, operation):
    env = settings().get('process_environment', system_environment())
    write_json(operation / 'environment.json', env)
    command = [sys.executable, str(Path(__file__).with_name('dev.py')), '_operate', service, str(operation)]
    line = subprocess.list2cmdline(command).replace("'", "''")
    directory = str(ROOT).replace("'", "''")
    # WMI 只用于创建脱离调用方 Job 的共享 worker；调用方取消等待不会结束它。
    script = f"""
$ErrorActionPreference = 'Stop'
$startup = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{{ShowWindow=[uint16]0}}
$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{{
    CommandLine='{line}'; CurrentDirectory='{directory}'; ProcessStartupInformation=$startup
}}
if ($r.ReturnValue -ne 0) {{ throw "Startup worker creation failed: $($r.ReturnValue)" }}
"""
    powershell = str(Path(env['SYSTEMROOT']) / 'System32/WindowsPowerShell/v1.0/powershell.exe')
    subprocess.run([powershell, '-NoProfile', '-NonInteractive', '-Command', script],
                   env=env, capture_output=True, text=True, check=True, timeout=15,
                   creationflags=subprocess.CREATE_NO_WINDOW)


def remaining(deadline):
    value = deadline - time.time()
    if value <= 0:
        raise TimeoutError('启动操作超过总等待预算')
    return value


def log_line(run, message):
    with (run / 'console.log').open('ab', buffering=0) as log:
        log.write(f'[{datetime.now():%H:%M:%S}] {message}\n'.encode('utf-8'))


def check_run(run, deadline):
    remaining(deadline)
    operation = read_json(run / 'run.json').get('operation')
    if operation:
        check_operation(Path(operation))
    if (run / 'cancelled.json').exists():
        raise Cancelled()
    process = read_json(run / 'process.json')
    if process.get('helper') and not process_alive(process['helper']):
        raise Cancelled('日志 Terminal 已关闭')


def begin_run(service, run, deadline):
    write_json(run / 'environment.json', build_environment(read_json(run / 'run.json')['spec']))
    write_json(run / 'launch-request.json', {'deadline': deadline})
    write_json(run / 'process.json', {'phase': 'queued'})
    log_line(run, f'{ROOT.name} {service}: 开始本地启动')
    command = [sys.executable, str(Path(__file__).with_name('dev.py')), '_serve', service, str(run)]
    launch_tab(command, f'{ROOT.name} {service} {run.name[-6:]}')
    host_deadline = min(deadline, time.time() + 20)
    while time.time() < host_deadline:
        value = read_json(run / 'process.json')
        if value.get('helper'):
            if value.get('phase') == 'failed' or not value.get('terminal_session'):
                raise Blocked('terminal_unavailable', value.get('message', '服务没有连接到 Windows Terminal'))
            return
        check_run(run, deadline)
        time.sleep(0.1)
    raise Blocked('terminal_unavailable', 'Terminal 未建立日志宿主')


def start_service(run, deadline):
    check_run(run, deadline)
    write_json(run / 'start.json', {'at': time.time()})
    while remaining(deadline):
        check_run(run, deadline)
        value = read_json(run / 'process.json')
        if value.get('child'):
            return
        if value.get('phase') in ('failed', 'stopped'):
            raise RuntimeError('服务进程退出：' + clean_log(tail(run / 'console.log', 12)))
        time.sleep(0.1)


def run_command(command, cwd, env, run, deadline, *, reload=False):
    log_line(run, f'Maven {"热更新" if reload else "增量编译"} {cwd.name}')
    if not reload:
        write_json(run / 'compile.json', {'state': 'compiling'})
    with (run / 'console.log').open('ab', buffering=0) as log:
        process = subprocess.Popen(command, cwd=cwd, env=env, stdin=subprocess.DEVNULL,
                                   stdout=log, stderr=subprocess.STDOUT,
                                   creationflags=subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW)
        identity = process_identity(process.pid)
        if identity and not reload:
            write_json(run / 'compile-process.json', identity)
        try:
            while process.poll() is None:
                check_run(run, deadline)
                time.sleep(0.25)
            code = process.wait()
        except BaseException:
            subprocess.run(['taskkill.exe', '/PID', str(process.pid), '/T', '/F'], capture_output=True,
                           timeout=10, creationflags=subprocess.CREATE_NO_WINDOW)
            process.wait(timeout=10)
            raise
        if not reload:
            write_json(run / 'compile.json', {'state': 'failed' if code else 'succeeded'})
        return code


def classpath_jar(output, run, *, jrebel_enabled=False):
    dependencies = (output / 'runtime-classpath.txt').read_text(encoding='utf-8-sig').strip().split(os.pathsep)
    classes = output / 'classes'
    paths = [classes.as_uri() + '/']
    if jrebel_enabled and not (classes / 'rebel.xml').is_file():
        resources = run / 'resources'
        resources.mkdir(exist_ok=True)
        template = (ASSETS / 'rebel.xml').read_text(encoding='utf-8')
        (resources / 'rebel.xml').write_text(template.replace('{{classes}}', escape(str(classes), {'"': '&quot;'})),
                                            encoding='utf-8')
        paths.append(resources.as_uri() + '/')
    paths.extend(Path(value).as_uri() for value in dependencies if value)
    value = ('Class-Path: ' + ' '.join(paths)).encode('ascii')
    chunks = [value[:70]]
    value = value[70:]
    while value:
        chunks.append(b' ' + value[:69])
        value = value[69:]
    jar = run / 'runtime-classpath.jar'
    with zipfile.ZipFile(jar, 'w', zipfile.ZIP_DEFLATED) as archive:
        archive.writestr('META-INF/MANIFEST.MF', b'Manifest-Version: 1.0\r\n' + b'\r\n'.join(chunks) + b'\r\n\r\n')
    return jar


def start(service, run, deadline):
    spec = read_json(run / 'run.json')['spec']
    env = build_environment(spec)
    if service == 'frontend':
        node = spec['node']
        if not node:
            raise Blocked('toolchain_missing', 'node.exe 必须已安装并在 PATH 中')
        command = [node, str(Path(__file__).with_name('frontend.cjs')), spec['module'],
                   str(run), str(spec['port'])]
        write_json(run / 'launch.json', {'command': command, 'cwd': spec['module'],
                   'environment': env})
    else:
        backend = Path(spec['module'])
        env = build_environment(spec)
        output = backend / 'target'
        maven, java = spec['maven'], spec['java']
        if not maven or not java:
            raise Blocked('toolchain_missing', 'java.exe 和 mvn.cmd 必须已安装并在 PATH 中')
        arguments = ['-f', str(backend / 'pom.xml'), '-B', '-ntp', '-Dmaven.test.skip=true', 'compile']
        classpath = output / 'runtime-classpath.txt'
        poms = [backend / 'pom.xml', ROOT / 'pom.xml']
        if not classpath.exists() or any(p.exists() and p.stat().st_mtime_ns > classpath.stat().st_mtime_ns for p in poms):
            arguments.extend(['org.apache.maven.plugins:maven-dependency-plugin:3.6.1:build-classpath',
                              '-DincludeScope=runtime', '-Dmdep.outputFile=target/runtime-classpath.txt'])
        if run_command(maven_command(spec, *arguments), backend, env, run, deadline):
            raise Blocked('compile_error', 'Maven 编译失败',
                          [{'message': clean_log(tail(run / 'console.log', 12))}])
        options = startup_jvm_options(spec, env, run, deadline)
        classpath = classpath_jar(output, run, jrebel_enabled=spec['jrebel_enabled'])
        command = [java, *options, '-classpath', str(classpath),
                   spec['main_class']]
        write_json(run / 'launch.json', {'command': command, 'cwd': str(ROOT),
                   'environment': env,
                   'agent_in_environment': any(env.get(key) for key in ('JAVA_TOOL_OPTIONS', 'JDK_JAVA_OPTIONS', '_JAVA_OPTIONS'))})
    require_free_port(service)
    start_service(run, deadline)


def startup_jvm_options(spec, env, run, deadline):
    options = list(spec['jvm_options'])
    if spec.get('startup_jar_gate_enabled', False):
        tool = ASSETS.parent / 'startup-classpath'
        # Shared target is serialized across projects, independent of business compilation.
        with service_lock('startup-jar-gate', project_scoped=False, deadline=deadline):
            build = maven_command(spec, '-f', str(tool / 'pom.xml'),
                                  '-B', '-ntp', '-Dmaven.test.skip=true', 'package')
            if run_command(build, tool, env, run, deadline):
                raise Blocked('compile_error', 'Startup JAR Gate 构建失败')
        options.append('-javaagent:' + str(tool / 'target' / 'startup-classpath-agent.jar'))
    return options


def mirror_console(run, stopped):
    with (run / 'console.log').open('rb') as log:
        while True:
            chunk = log.read(65536)
            if chunk:
                sys.stdout.buffer.write(chunk)
                sys.stdout.buffer.flush()
            elif stopped.is_set():
                return
            else:
                stopped.wait(0.1)


def force_stop(identity, deadline):
    if not process_alive(identity):
        return
    killed = subprocess.run(['taskkill.exe', '/PID', str(identity['pid']), '/T', '/F'],
                            capture_output=True, timeout=min(FORCE_STOP_SECONDS, remaining(deadline)),
                            creationflags=subprocess.CREATE_NO_WINDOW)
    if killed.returncode and process_alive(identity):
        raise RuntimeError(f"无法停止受管进程 {identity['pid']}")


def wait_backend_exit(process, identity, run):
    """在本实例独立控制台发送 Ctrl+C，让 JVM 执行退出钩子。"""
    stop_deadline = None

    def interrupt(signum, frame):
        nonlocal stop_deadline
        if stop_deadline is None:
            stop_deadline = time.monotonic() + STOP_GRACE_SECONDS

    previous = signal.signal(signal.SIGINT, interrupt)
    try:
        while process.poll() is None:
            cancelled = read_json(run / 'cancelled.json')
            if cancelled and stop_deadline is None:
                # 与控制器共用同一次停止请求的预算，不从宿主观察到请求时重新计时。
                budget = max(0, min(STOP_GRACE_SECONDS,
                                   cancelled['at'] + STOP_GRACE_SECONDS - time.time()))
                stop_deadline = time.monotonic() + budget
                kernel = ctypes.WinDLL('kernel32', use_last_error=True)
                kernel.GenerateConsoleCtrlEvent.argtypes = [wintypes.DWORD, wintypes.DWORD]
                kernel.GenerateConsoleCtrlEvent.restype = wintypes.BOOL
                if not kernel.GenerateConsoleCtrlEvent(0, 0):
                    log_line(run, f'无法发送 Ctrl+C：{ctypes.WinError(ctypes.get_last_error())}')
                    stop_deadline = time.monotonic()
            if stop_deadline is not None and time.monotonic() >= stop_deadline:
                force_stop(identity, time.time() + FORCE_STOP_SECONDS)
                return process.wait(timeout=FORCE_STOP_SECONDS)
            try:
                return process.wait(timeout=0.05)
            except subprocess.TimeoutExpired:
                pass
        return process.wait()
    finally:
        signal.signal(signal.SIGINT, previous)


def serve(service, run):
    os.environ.update(read_json(run / 'environment.json'))
    host = {'helper': self_identity(), 'phase': 'preparing', 'terminal_session': os.environ.get('WT_SESSION')}
    if not host['terminal_session'] or not sys.stdout.isatty():
        write_json(run / 'process.json', {**host, 'phase': 'failed', 'message': '日志宿主没有连接 Windows Terminal'})
        return 1
    write_json(run / 'process.json', host)
    stopped = threading.Event()
    mirror = threading.Thread(target=mirror_console, args=(run, stopped), daemon=True)
    mirror.start()
    monitor = None
    try:
        deadline = read_json(run / 'launch-request.json')['deadline']
        while not (run / 'start.json').exists():
            check_run(run, deadline)
            time.sleep(0.1)
        launch = read_json(run / 'launch.json')
        env = dict(launch['environment'])
        log_file = run / 'console.log'
        log_offset = log_file.stat().st_size
        with log_file.open('ab', buffering=0) as log:
            if service == 'backend':
                # 清除可能从启动者继承的 Ctrl+C 忽略标志，再让 Java 继承。
                kernel = ctypes.WinDLL('kernel32', use_last_error=True)
                kernel.SetConsoleCtrlHandler.argtypes = [wintypes.LPVOID, wintypes.BOOL]
                kernel.SetConsoleCtrlHandler.restype = wintypes.BOOL
                if not kernel.SetConsoleCtrlHandler(None, False):
                    raise ctypes.WinError(ctypes.get_last_error())
            # Java 必须继承本实例控制台的 Ctrl+C；新进程组会禁用它。
            process = subprocess.Popen(launch['command'], cwd=launch['cwd'], env=env, stdin=subprocess.DEVNULL,
                                       stdout=log, stderr=subprocess.STDOUT,
                                       creationflags=0 if service == 'backend' else subprocess.CREATE_NEW_PROCESS_GROUP)
            identity = process_identity(process.pid)
            if not identity:
                write_json(run / 'process.json', {**host, 'phase': 'failed', 'exit_code': process.wait()})
                return 1
            write_json(run / 'process.json', {**host, 'child': identity, 'phase': 'running'})
            if service == 'backend':
                monitor = threading.Thread(target=observe_backend, args=(run, identity, log_offset, stopped), daemon=True)
                monitor.start()
            if service == 'backend':
                code = wait_backend_exit(process, identity, run)
            else:
                try:
                    code = process.wait()
                except KeyboardInterrupt:
                    process.send_signal(signal.CTRL_BREAK_EVENT)
                    try:
                        code = process.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        subprocess.run(['taskkill.exe', '/PID', str(process.pid), '/T', '/F'], capture_output=True,
                                       timeout=10, creationflags=subprocess.CREATE_NO_WINDOW)
                        code = process.wait(timeout=10)
            write_json(run / 'process.json', {**host, 'child': identity, 'phase': 'stopped', 'exit_code': code})
            return code
    except (Cancelled, TimeoutError) as error:
        log_line(run, str(error))
        write_json(run / 'process.json', {**host, 'phase': 'stopped'})
        return 1
    finally:
        stopped.set()
        mirror.join(timeout=2)
        if monitor:
            monitor.join(timeout=2)


def observe_backend(run, identity, offset, stopped):
    marker = read_json(run / 'run.json')['spec']['success_marker']
    pending = ''
    with (run / 'console.log').open('r', encoding='utf-8', errors='replace') as log:
        log.seek(offset)
        while not stopped.is_set():
            chunk = log.read()
            if chunk:
                pending += chunk
                success = pending.rfind(marker)
                failure = max(pending.rfind('APPLICATION FAILED TO START'), pending.rfind('Application run failed'))
                if max(success, failure) >= 0:
                    state = 'ready' if success > failure else 'failed'
                    write_json(run / 'backend.json', {'state': state, 'child': identity,
                               'diagnostics': [] if state == 'ready' else [{'message': clean_log(pending[-2500:])}]})
                pending = pending[-16384:]
            stopped.wait(0.2)


def clean_log(value):
    return re.sub(r'\x1b\[[0-9;]*[A-Za-z]', '', value).replace('\r', '').strip()


def unmanaged_listener(base, port):
    if any(item['port'] == port for item in listeners()):
        return {**base, 'code': 'occupied',
                'message': f'端口 {port} 已被非本入口受管的进程占用；未接管或停止。请释放端口或使用独立端口。'}
    return base


def inspect_instance(service, run):
    config = {**SERVICES[service], 'port': configured_port(service)}
    if run:
        config = {**config, 'port': read_json(run / 'run.json').get('spec', {}).get('port', config['port'])}
    base = {'process': 'absent', 'compile': 'unknown', 'readiness': 'down',
            'source': 'managed' if run else 'none', 'url': f"http://localhost:{config['port']}"}
    if run:
        record = read_json(run / 'process.json')
        child = record.get('child')
        compilation = read_json(run / 'compile.json')
        base.update(log_file=str(run / 'console.log'), generation=run.name,
                    process='running' if process_alive(child) else 'exited',
                    compile=compilation.get('state', 'unknown'), diagnostics=compilation.get('diagnostics', []))
        if base['process'] != 'running':
            if record.get('phase') in ('preparing', 'queued') and process_alive(record.get('helper')):
                return {**base, 'process': 'starting'}
            return unmanaged_listener(base, configured_port(service))
        base.update(pid=child['pid'], created=child['created'])
        if service == 'frontend':
            network = read_json(run / 'listener.json')
            ready = (compilation.get('state') == 'succeeded' and network.get('port') == config['port'] and
                     http_ready(config['port'], config['ready_path']))
            base['readiness'] = 'ready' if ready else 'not_ready'
        else:
            evidence = read_json(run / 'backend.json')
            same_child = evidence.get('child') == child
            ready = same_child and evidence.get('state') == 'ready'
            failed = same_child and evidence.get('state') == 'failed'
            port_owned = ready and any(item['port'] == config['port'] and item['pid'] == child['pid'] for item in listeners())
            base.update(compile='succeeded', readiness='ready' if port_owned else 'not_ready')
            if failed:
                base.update(readiness='failed', diagnostics=evidence.get('diagnostics', []))
        return base
    return unmanaged_listener(base, config['port'])


def wait_ready(service, run, deadline):
    while remaining(deadline):
        check_run(run, deadline)
        state = inspect_instance(service, run)
        if state['readiness'] == 'ready':
            return state
        if state['process'] == 'exited' or state['compile'] == 'failed' or state['readiness'] == 'failed':
            raise RuntimeError(f"服务未就绪：{state.get('diagnostics') or state['process']}")
        time.sleep(min(0.25, remaining(deadline)))


def discard(run, deadline):
    requested_at = time.time()
    write_json(run / 'cancelled.json', {'at': requested_at})
    process = read_json(run / 'process.json')
    spec = read_json(run / 'run.json')
    if spec.get('service') == 'backend':
        # 总操作预算很短时，先为必要的强制终止保留执行时间。
        graceful_until = min(deadline - FORCE_STOP_SECONDS, requested_at + STOP_GRACE_SECONDS)
        while (process_alive(process.get('child')) and process_alive(process.get('helper')) and
               time.time() < graceful_until):
            time.sleep(min(0.05, max(0, graceful_until - time.time())))
    identities = [read_json(run / 'compile-process.json'), process.get('helper'), process.get('child')]
    for identity in identities:
        force_stop(identity, deadline)
    port = spec.get('spec', {}).get('port')
    child_pid = (process.get('child') or {}).get('pid')
    # taskkill 返回不代表进程退出和本轮监听撤销已完成。
    while any(process_alive(identity) for identity in identities) or (
            child_pid and any(row['port'] == port and row['pid'] == child_pid for row in listeners())):
        time.sleep(min(0.05, remaining(deadline)))
    write_json(run / 'process.json', {**process, 'phase': 'stopped'})
