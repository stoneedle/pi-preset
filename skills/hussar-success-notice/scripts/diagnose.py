#!/usr/bin/env python3
"""Hussar 只读维护入口；不执行服务操作。"""

import argparse
import os
from pathlib import Path
import re
import sys

from dev import reload_available
import lifecycle
import local_runtime as runtime


def parser():
    cli = argparse.ArgumentParser(description=__doc__)
    actions = cli.add_subparsers(dest='action', required=True)
    inspect = actions.add_parser('inspect', help='读取实例与操作状态')
    inspect.add_argument('service', nargs='?', default='backend', choices=(*runtime.SERVICES, 'all'))
    inspect.add_argument('--effective-config', action='store_true')
    logs = actions.add_parser('logs', help='读取受管日志')
    logs.add_argument('service', nargs='?', default='backend', choices=runtime.SERVICES)
    logs.add_argument('--lines', type=int, default=20)
    logs.add_argument('--operation', help='指定状态中的 operation.id')
    return cli


def inspect_state(service, effective_config=False):
    state = lifecycle.inspect(runtime, service)
    value = {'status': 'ok', **state}
    if service == 'backend':
        value['reload_available'] = reload_available(state)
    if effective_config:
        value['effective_config'] = {**runtime.launch_spec(service),
                                     'timeout_seconds': runtime.service_timeout(service)}
    return value


def read_logs(args):
    entry = lifecycle.record(runtime, args.service)
    if args.operation:
        if not re.fullmatch('[0-9a-f]{32}', args.operation):
            raise ValueError('--operation 必须是状态中的 operation.id')
        operation = runtime.STATE_DIR / 'operations' / args.operation
        if runtime.read_json(operation / 'operation.json').get('service') != args.service:
            raise ValueError('operation 不属于所请求服务')
    else:
        operation = Path(entry['operation']) if entry.get('operation') else None
    metadata = runtime.read_json(operation / 'operation.json') if operation else {}
    run = metadata.get('run') or entry.get('current') or entry.get('last_run')
    if not run:
        return {'status': 'blocked', 'code': 'no_managed_logs', 'message': '没有受管日志'}
    path = Path(run) / 'console.log'
    return {'status': 'ok', 'service': args.service, 'log_file': str(path),
            'lines': runtime.clean_log(runtime.tail(path, args.lines)).splitlines()}


def main(argv=None):
    cli = parser()
    args = cli.parse_args(argv)
    if args.action == 'logs' and not 1 <= args.lines <= 500:
        cli.error('--lines must be between 1 and 500')
    if os.name != 'nt':
        runtime.emit({'status': 'blocked', 'code': 'unsupported_platform', 'message': 'Windows local services only'})
        return 2
    try:
        runtime.configure_project(Path.cwd())
        if args.action == 'logs':
            answer = read_logs(args)
        elif args.service == 'all':
            answer = {'status': 'ok', 'services': [inspect_state(service, args.effective_config)
                                                 for service in runtime.SERVICES]}
        else:
            answer = inspect_state(args.service, args.effective_config)
        runtime.emit(answer)
        return 0 if answer['status'] == 'ok' else 1
    except (ValueError, OSError, RuntimeError) as error:
        runtime.emit({'status': 'failed', 'code': getattr(error, 'code', 'diagnostic_error'),
                      'message': runtime.error_reason(error)})
        return 1


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')
    sys.exit(main())
