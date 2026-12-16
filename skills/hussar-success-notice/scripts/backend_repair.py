#!/usr/bin/env python3
"""项目内的启动排障认领；仅协调技能脚本异常或后端启动失败。"""

import argparse
import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import uuid

import local_runtime as runtime


class RepairLock:
    def __init__(self, project):
        self.directory = Path(project) / '.hussar' / 'backend-repair'
        self.path = self.directory / 'owner.json'
        self.mutex = 'backend-repair-' + runtime.project_key(Path(project))

    def guard(self):
        return runtime.service_lock(self.mutex, project_scoped=False)

    def write(self, state):
        self.directory.mkdir(parents=True, exist_ok=True)
        (self.directory / '.gitignore').write_text('*\n', encoding='utf-8')
        runtime.write_json(self.path, state)

    def claim(self, owner):
        with self.guard():
            state = runtime.read_json(self.path)
            if state.get('status') == 'repairing' and owner_alive(state['owner']):
                if state['owner'] == owner:
                    return {**state, 'status': 'claimed'}
                return {**state, 'status': 'busy'}
            state = {'claim': uuid.uuid4().hex, 'status': 'repairing', 'owner': owner}
            self.write(state)
            return {**state, 'status': 'claimed'}

    def finish(self, owner, claim, result, *, blocked=False):
        if not result.strip():
            raise ValueError('result 必须说明实际验证结果或阻塞原因')
        with self.guard():
            state = runtime.read_json(self.path)
            if state.get('claim') != claim or state.get('owner') != owner or state.get('status') != 'repairing':
                raise ValueError('仅当前认领者可以结束这次排障')
            state.update(status='blocked' if blocked else 'resolved', result=result.strip())
            self.write(state)
            return state

    def wait(self, claim):
        while True:
            with self.guard():
                state = runtime.read_json(self.path)
                if state.get('claim') != claim:
                    return {'status': 'changed', 'claim': claim}
                if state.get('status') != 'repairing':
                    return state
                if not owner_alive(state['owner']):
                    state.update(status='abandoned', result='排障会话进程已退出，可重新认领')
                    self.write(state)
                    return state
            time.sleep(1)


def owner_alive(owner):
    """PID 与创建时间共同识别会话；无法查证进程状态时不接管。"""
    created = runtime.process_creation(owner['pid'])
    if created is not None:
        return runtime.process_alive(owner)
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    handle = kernel.OpenProcess(0x100000, False, owner['pid'])
    if not handle:
        error = ctypes.get_last_error()
        if error == 87:  # ERROR_INVALID_PARAMETER：PID 已不存在。
            return False
        raise ctypes.WinError(error)
    try:
        state = kernel.WaitForSingleObject(handle, 0)
        if state == 0:
            return False
        raise RuntimeError('无法确认排障会话的进程身份；保留认领，不自动接管')
    finally:
        kernel.CloseHandle(handle)


def session_owner():
    session = os.environ.get('PI_SESSION_ID') or os.environ.get('CODEX_THREAD_ID')
    if not session:
        raise ValueError('需要从 Pi 或 Codex 会话调用排障认领')
    # 认领归属长驻 agent，而不是随工具调用结束的 Python／shell 进程。
    script = rf"""
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$all = @{{}}
Get-CimInstance Win32_Process | ForEach-Object {{ $all[[int]$_.ProcessId] = $_ }}
$current = {os.getpid()}
while ($all.ContainsKey($current)) {{
    $p = $all[$current]
    if ($p.Name -eq 'codex.exe' -or $p.CommandLine -match '@earendil-works[\\/]pi-coding-agent[\\/].*[\\/]cli\.js(?:[\s\"]|$)') {{
        [Console]::Write($p.ProcessId)
        exit 0
    }}
    $current = [int]$p.ParentProcessId
}}
throw 'Cannot identify the calling agent process'
"""
    powershell = str(Path(os.environ['SYSTEMROOT']) / 'System32/WindowsPowerShell/v1.0/powershell.exe')
    answer = subprocess.run([powershell, '-NoProfile', '-NonInteractive', '-Command', script],
                            capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=15, check=True,
                            creationflags=subprocess.CREATE_NO_WINDOW)
    identity = runtime.process_identity(int(answer.stdout.strip()))
    if identity is None:
        raise RuntimeError('调用会话进程已退出')
    return {'session': session, **identity}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest='action', required=True)
    actions.add_parser('claim', help='认领或返回当前负责人')
    wait = actions.add_parser('wait', help='阻塞等待指定认领结束；自身不取得认领')
    wait.add_argument('--claim', required=True)
    finish = actions.add_parser('finish', help='写入本次最终结果并释放认领')
    finish.add_argument('--claim', required=True)
    finish.add_argument('--result', required=True)
    finish.add_argument('--blocked', action='store_true')
    args = parser.parse_args(argv)
    try:
        if os.name != 'nt':
            raise ValueError('Windows local services only')
        runtime.configure_project(Path.cwd())
        lock = RepairLock(runtime.ROOT)
        if args.action == 'wait':
            answer = lock.wait(args.claim)
        else:
            owner = session_owner()
            answer = lock.claim(owner) if args.action == 'claim' else lock.finish(
                owner, args.claim, args.result, blocked=args.blocked)
        runtime.emit(answer)
        return 0
    except KeyboardInterrupt:
        runtime.emit({'status': 'cancelled', 'message': '等待已中断；未释放其他会话的认领'})
        return 130
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        runtime.emit({'status': 'failed', 'message': runtime.error_reason(error)})
        return 1


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')
    sys.exit(main())
