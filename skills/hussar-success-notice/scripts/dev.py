#!/usr/bin/env python3
"""Hussar 共享服务入口；省略命令和服务时 ensure backend。"""

import argparse
import os
import re
from pathlib import Path
import subprocess
import sys
import time

import lifecycle
import local_runtime as runtime


BUILD_GOALS = ('-DskipTests', 'compile')

def parser():
    value = argparse.ArgumentParser(description=__doc__)
    value.set_defaults(action='ensure', service='backend', background=False)
    actions = value.add_subparsers(dest='action', metavar='{ensure,apply,piggyback,restart,stop,wait,init}')
    for action in ('ensure', 'apply', 'piggyback', 'restart', 'stop', 'init'):
        command = actions.add_parser(action, help={
            'ensure': '启动或复用服务；默认后端',
            'apply': '应用后端改动；运行中不启停',
            'piggyback': '搭车等待其他调用发起的新启动就绪；自身不启停，无等待超时',
            'init': '校验并保存项目 .hussar/dev.json，不启停服务',
            'restart': '停止受管实例后重新启动',
            'stop': '停止受管启动和实例；已停止则成功',
        }[action])
        choices = ('backend',) if action == 'apply' else tuple(runtime.SERVICES)
        if action in ('ensure', 'init'):
            choices += ('all',)
        command.add_argument('service', nargs='?', default='backend', choices=choices)
        if action in ('ensure', 'restart', 'apply'):
            command.add_argument('--async', dest='background', action='store_true',
                                 help='有等待时返回 operation_id，稍后用 wait 取得最终结果')
        if action == 'init':
            command.add_argument('--profile', type=Path, help='导入配置 JSON，合并到项目 .hussar/dev.json')
            command.add_argument('--jrebel-dir', type=Path, help='本机 JRebel 安装目录')
    wait = actions.add_parser('wait', help='阻塞取得本项目指定异步操作的最终结果')
    wait.add_argument('operation_id')
    for action in ('_operate', '_serve'):
        command = actions.add_parser(action, help=argparse.SUPPRESS)
        command.add_argument('service', choices=(*runtime.SERVICES, 'all') if action == '_operate' else runtime.SERVICES)
        command.add_argument('directory', type=Path)
    actions._choices_actions[:] = [choice for choice in actions._choices_actions if not choice.dest.startswith('_')]
    return value


def feedback(answer):
    """服务操作的唯一公共结果边界；进程与协调信息留在内部。"""
    if answer['status'] == 'pending':
        return {'status': 'pending', 'operation_id': answer['operation_id']}
    value = {key: answer[key] for key in ('status', 'service', 'code', 'message')
             if answer.get(key) is not None}
    if 'services' in answer:
        value['services'] = [feedback(item) for item in answer['services']]
    current = answer.get('current', {})
    if answer['status'] in ('ready', 'compiled'):
        url = answer.get('url') or current.get('url')
        if url:
            value['url'] = url
    if answer['status'] not in ('ready', 'compiled', 'stopped', 'ok'):
        diagnostics = answer.get('diagnostics') or current.get('diagnostics') or []
        cause = next((item['message'] for item in diagnostics if item.get('message')), None)
        if cause:
            value['message'] = (value.get('message', '') + '\n' + str(cause)[-1800:]).strip()
        if answer.get('cleanup_error'):
            value['message'] = (value.get('message', '') + '\n清理失败：' + answer['cleanup_error']).strip()
    return value


LICENSE_EVENT = re.compile(
    rb'JRebel:[ \t]+(?i:(?P<acquired>license acquired from license server)|'
    rb'(?:error )?failed to (?:acquire a seat|obtain seat|update seat)|'
    rb'(?:your |jrebel )*license (?:has expired|is (?:expired|invalid)|expired))'
)


def reload_available(state):
    return reload_blocker(state) is None


def reload_blocker(state):
    unverified = ('reload_unverified', '当前实例无法应用热更新；服务保持运行')
    if state['source'] != 'managed' or state['readiness'] != 'ready' or not state.get('log_file'):
        return unverified
    run = lifecycle.current(runtime, 'backend')
    if run is None:
        return unverified
    spec = runtime.read_json(run / 'run.json').get('spec', {})
    path = Path(spec.get('module') or runtime.module_dir('backend')) / 'target' / 'classes'
    markers = [f"Directory '{path}' will be monitored for changes.".casefold()]
    markers.append('ready config jrebel mybatisplus plugin')
    try:
        with Path(state['log_file']).open('rb') as stream:
            startup = stream.read(256 * 1024)
            stream.seek(0)
            licensed = None
            for line in stream:
                event = LICENSE_EVENT.search(line)
                if event:
                    licensed = bool(event['acquired'])
            startup = startup.decode('utf-8', errors='replace').casefold()
    except OSError:
        return unverified
    if licensed is False:
        return 'jrebel_license_unavailable', 'JRebel 授权不可用，当前实例无法热更新；未编译，服务保持运行'
    if not all(marker in startup for marker in markers):
        return unverified
    return None


def apply_backend():
    ready = lifecycle.request(runtime, 'ensure', 'backend')
    if ready['status'] != 'ready' or ready.get('action') == 'started':
        return ready
    return reload_backend(argparse.Namespace(if_generation=ready['generation']))


def reload_backend(args):
    service = 'backend'
    deadline = time.time() + runtime.service_timeout(service)
    with runtime.service_lock(service, deadline=deadline):
        state = lifecycle.inspect(runtime, service)
        response = {key: state[key] for key in ('service', 'generation', 'pid', 'url', 'log_file') if key in state}
        if state['generation'] != args.if_generation:
            return {**response, 'status': 'blocked', 'code': 'generation_changed', 'message': '目标轮次已改变'}
        if state.get('operation', {}).get('phase', 'finished') != 'finished':
            return {**response, 'status': 'blocked', 'code': 'operation_in_progress', 'message': '等待现有服务操作完成后重试'}
        blocker = reload_blocker(state)
        if blocker:
            code, message = blocker
            return {**response, 'status': 'blocked', 'code': code, 'message': message}
        run = lifecycle.current(runtime, service)
        spec = runtime.launch_spec(service)
        maven = spec['maven']
        if not maven:
            return {**response, 'status': 'blocked', 'code': 'toolchain_missing', 'message': '未配置 Maven，且 PATH 中没有 mvn.cmd'}
        backend = Path(spec.get('module') or runtime.module_dir(service))
        env = runtime.build_environment(spec)
        command = runtime.maven_command(spec, '-B', '-ntp', *BUILD_GOALS)
        runtime.remaining(deadline)
        if runtime.run_command(command, backend, env, run, deadline, reload=True):
            return {**response, 'status': 'failed', 'code': 'compile_error', 'message': '后端改动编译失败',
                    'diagnostics': [{'message': runtime.clean_log(runtime.tail(run / 'console.log', 12))}]}
        updated = lifecycle.inspect(runtime, service)
        identity = ('generation', 'pid', 'created')
        if updated['readiness'] != 'ready' or any(updated.get(key) != state.get(key) for key in identity):
            return {**response, 'status': 'failed', 'code': 'instance_changed', 'message': '原实例不再就绪或进程已改变'}
        return {**response, 'status': 'compiled', 'action': 'reload',
                'message': '后端改动已编译；请验证业务效果'}


def run_task(action, service, background=False):
    if action != 'apply' and service != 'all':
        return lifecycle.request(runtime, action, service, background=background)

    if action == 'apply' and not background:
        return apply_backend()

    # 组合操作由同一 worker 串行推进，wait 只收结果。apply 可能先等后端启动，再执行热更。
    steps = ('backend', 'backend') if action == 'apply' else tuple(runtime.SERVICES)
    deadline = time.time() + sum(runtime.service_timeout(s) + lifecycle.WAIT_SLACK_SECONDS for s in steps)
    if background:
        return lifecycle.pending(lifecycle.enqueue(runtime, action, service, deadline))
    answers = []
    for name in steps:
        answer = lifecycle.request(runtime, 'ensure', name, timeout=max(0.001, deadline - time.time()))
        answers.append(answer)
        if answer['status'] != 'ready':
            break
    return {'status': answer['status'], 'services': answers}


def main():
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')
    cli = parser()
    args = cli.parse_args()
    args.action = args.action or 'ensure'
    if os.name != 'nt':
        runtime.emit({'status': 'blocked', 'code': 'unsupported_platform', 'message': 'Windows local services only'})
        return 2
    try:
        runtime.configure_project(Path.cwd())
        if args.action == '_serve':
            return runtime.serve(args.service, args.directory)
        if args.action == '_operate':
            os.environ.update(runtime.read_json(args.directory / 'environment.json'))
            with (args.directory / 'worker.log').open('a', encoding='utf-8') as log:
                sys.stdout = log
                sys.stderr = log
                answer = lifecycle.execute(runtime, args.service, args.directory, run_task)
            return 0 if answer['status'] in ('ready', 'stopped', 'compiled') else 1
        if args.action == 'init':
            answer = runtime.initialize(args.service, args.profile, args.jrebel_dir)
        elif args.action == 'wait':
            answer = lifecycle.wait(runtime, args.operation_id)
        elif args.action == 'piggyback':
            answer = lifecycle.piggyback(runtime, args.service)
        else:
            answer = run_task(args.action, args.service, args.background)
        runtime.emit(feedback(answer))
        return 0 if answer['status'] in ('ready', 'stopped', 'ok', 'compiled', 'pending') else 1
    except KeyboardInterrupt:
        runtime.emit({'status': 'cancelled', 'message': '等待已中断；未请求停止服务'})
        return 130
    except lifecycle.Blocked as error:
        runtime.emit({'status': 'blocked', 'code': error.code, 'message': str(error)})
        return 1
    except (ValueError, OSError, RuntimeError, subprocess.SubprocessError) as error:
        runtime.emit({'status': 'timeout' if isinstance(error, TimeoutError) else 'failed',
                      'code': getattr(error, 'code', 'controller_error'), 'message': runtime.error_reason(error)})
        return 2


if __name__ == '__main__':
    sys.exit(main())
