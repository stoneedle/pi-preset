"""共享本地启动；同一项目串行操作，其他调用加入等待。"""

from pathlib import Path
import time
import uuid

# 等待者给 worker 写回终态和清理留余量，不改变 worker 的运行预算。
WAIT_SLACK_SECONDS = 20


class Blocked(RuntimeError):
    def __init__(self, code, message, diagnostics=None):
        super().__init__(message)
        self.code = code
        self.diagnostics = diagnostics or []


class Cancelled(Blocked):
    def __init__(self, message='操作已取消'):
        super().__init__('operation_cancelled', message)


def check_operation(operation):
    if (operation / 'cancel-request.json').exists():
        raise Cancelled()


def record_path(runtime, service):
    return runtime.STATE_DIR / f'{service}.json'


def record(runtime, service):
    return runtime.read_json(record_path(runtime, service))


def current(runtime, service):
    value = record(runtime, service).get('current')
    return Path(value) if value else None


def inspect(runtime, service):
    entry = record(runtime, service)
    run = Path(entry['current']) if entry.get('current') else None
    state = runtime.inspect_instance(service, run)
    state.setdefault('generation', run.name if run else 'none')
    state.update(service=service, project_dir=str(runtime.ROOT))
    operation = runtime.read_json(Path(entry['operation']) / 'operation.json') if entry.get('operation') else {}
    if operation:
        state['operation'] = {key: operation[key] for key in ('id', 'action', 'phase')}
        if operation.get('result'):
            state['operation']['status'] = operation['result']['status']
    return state


def result(runtime, service, status, *, state=None, action='none', code=None, message=None, **fields):
    state = state if state is not None else inspect(runtime, service)
    value = {'schema': 1, 'status': status, 'service': service,
             'project_dir': str(runtime.ROOT), 'action': action,
             'generation': state['generation'], 'current':
             {key: val for key, val in state.items()
              if key not in ('service', 'project_dir', 'operation')}, **fields}
    if code:
        value['code'] = code
    if message:
        value['message'] = message
    return value


def refresh_result(runtime, service, answer, state=None):
    observed = result(runtime, service, answer['status'], state=state)
    return {**answer, 'generation': observed['generation'], 'current': observed['current']}


def wait_operation(runtime, service, operation, deadline):
    def failure(status, code, message):
        return {'status': status, 'service': service, 'code': code,
                'message': message, 'operation_id': operation.name}

    path = operation / 'operation.json'
    while True:
        entry = runtime.read_json(path)
        if entry.get('result'):
            return entry['result']
        if time.time() >= deadline:
            return failure('timeout', 'wait_timeout', '等待已超时；不终止共享 worker 或服务')
        owner = entry.get('owner')
        if owner and not runtime.process_alive(owner):
            # 进程可能在读取记录和检查进程之间刚好写完结果退出。
            return runtime.read_json(path).get('result') or failure(
                'failed', 'controller_exited', '服务操作未完成：执行进程已退出')
        if not owner and time.time() - entry.get('requested_at', time.time()) > 15:
            return failure('failed', 'controller_not_started', '启动 worker 未启动')
        time.sleep(min(0.25, max(0, deadline - time.time())))


def piggyback(runtime, service):
    """只读等待登记后发起的新启动；等待者不持锁、不创建服务操作。"""
    since = time.time()
    while True:
        entry = record(runtime, service)
        operation = Path(entry['operation']) if entry.get('operation') else None
        op = runtime.read_json(operation / 'operation.json') if operation else {}
        # 用启动请求时间证明构建晚于本次改动；不认领已经开始的构建。
        eligible = (op.get('action') in ('ensure', 'restart') and
                    op.get('requested_at', 0) >= since)
        answer = op.get('result')
        if eligible and answer and answer['status'] == 'ready':
            state = inspect(runtime, service)
            observed = state.get('operation', {})
            if (state['generation'] == answer['generation'] and state['readiness'] == 'ready' and
                    observed.get('id') == op['id'] and observed.get('phase') == 'finished'):
                return result(runtime, service, 'ready', state=state, action='piggybacked')
        time.sleep(1)


def wait(runtime, operation_id):
    """按本项目的原操作取结果，不跟随当前实例，也不重新发起请求。"""
    if len(operation_id) != 32 or any(c not in '0123456789abcdef' for c in operation_id):
        raise Blocked('invalid_operation', '请使用 --async 返回的 operation_id')
    operation = runtime.STATE_DIR / 'operations' / operation_id
    entry = runtime.read_json(operation / 'operation.json')
    if not entry:
        raise Blocked('operation_not_found', '当前项目没有这次操作')
    return wait_operation(runtime, entry['service'], operation, entry['deadline'] + WAIT_SLACK_SECONDS)


def pending(operation):
    if isinstance(operation, Path):
        return {'status': 'pending', 'operation_id': operation.name}
    return operation


def request(runtime, action, service, *, expected=None, timeout=None, background=False):
    deadline = time.time() + (timeout or runtime.service_timeout(service) + WAIT_SLACK_SECONDS)
    if action == 'stop':
        with runtime.service_lock(service, deadline=deadline):
            entry = record(runtime, service)
            active = Path(entry['operation']) if entry.get('operation') else None
            active_record = runtime.read_json(active / 'operation.json') if active else {}
            if active_record and not active_record.get('result'):
                runtime.write_json(active / 'cancel-request.json', {'at': time.time()})
            else:
                active = None
        if active:
            answer = wait_operation(runtime, service, active, deadline)
            if answer.get('cleanup_error') or answer.get('code') in (
                    'controller_exited', 'controller_not_started', 'wait_timeout'):
                return answer
    with runtime.service_lock(service, deadline=deadline):
        previous = record(runtime, service).get('operation') if action == 'ensure' else None
        if action != 'ensure' and expected is None:
            expected = inspect(runtime, service)['generation']
        decision = request_locked(runtime, action, service, expected, deadline)
    if background:
        if decision is None:
            decision = enqueue(runtime, 'wait_existing', service, deadline)
        return pending(decision)
    if isinstance(decision, Path):
        answer = wait_operation(runtime, service, decision, deadline)
        if previous == str(decision) and answer['status'] == 'ready':
            return {**answer, 'action': 'joined'}
        return answer
    if decision is None:
        return wait_existing(runtime, service, deadline)
    return decision


def request_locked(runtime, action, service, expected, deadline):
    entry = record(runtime, service)
    operation = Path(entry['operation']) if entry.get('operation') else None
    pending = runtime.read_json(operation / 'operation.json') if operation else {}
    if pending and not pending.get('result'):
        if pending.get('owner') and not runtime.process_alive(pending['owner']):
            return result(runtime, service, 'blocked', code='controller_exited',
                          message='服务操作未完成：执行进程已退出', operation_id=operation.name)
        if action != 'ensure' and (pending['action'] != action or pending['expected'] != expected):
            return result(runtime, service, 'blocked', code='operation_in_progress',
                          message='另一项操作正在执行', operation_id=operation.name)
        return operation

    state = inspect(runtime, service)
    if action != 'ensure' and expected is not None and state['generation'] != expected:
        if (pending.get('action') == action and pending.get('expected') == expected and pending.get('result') and
                (pending['result']['status'] != 'ready' or state['readiness'] == 'ready')):
            return refresh_result(runtime, service, pending['result'], state)
        return result(runtime, service, 'blocked', state=state, code='generation_changed',
                      message='实例轮次已改变；未停止新实例', expected_generation=expected)
    if action == 'ensure':
        if state['readiness'] == 'ready':
            return result(runtime, service, 'ready', state=state, action='reused')
        if state.get('code') == 'occupied':
            return result(runtime, service, 'blocked', state=state, code='occupied', message=state['message'])
        if state['process'] == 'running':
            if state['compile'] == 'failed':
                return result(runtime, service, 'blocked', state=state, code='compile_error',
                              message='开发编译失败；修复后由 HMR 恢复', diagnostics=state.get('diagnostics', []))
            return None
        if state['process'] == 'starting':
            return None
    if state.get('code') == 'occupied':
        return result(runtime, service, 'blocked', state=state, code='occupied', message=state['message'])

    if action != 'stop':
        runtime.validate_launch(service)
    return enqueue(runtime, action, service, time.time() + runtime.service_timeout(service),
                   expected=state['generation'])


def enqueue(runtime, action, service, deadline, *, expected=None):
    operation = runtime.STATE_DIR / 'operations' / uuid.uuid4().hex
    op = {'id': operation.name, 'service': service, 'action': action,
          'requested_at': time.time(), 'deadline': deadline, 'phase': 'queued'}
    # 只有持服务锁登记的实例变更才占用服务槽。组合调用和只读等待不覆盖它。
    if expected is not None:
        op['expected'] = expected
    runtime.write_json(operation / 'operation.json', op)
    if expected is not None:
        runtime.write_json(record_path(runtime, service), {**record(runtime, service), 'operation': str(operation)})
    try:
        runtime.spawn_operation(service, operation)
    except Exception as error:
        op.update(phase='finished', result={'status': 'failed', 'service': service,
                                            'code': 'launcher_failed', 'message': str(error)})
        runtime.write_json(operation / 'operation.json', op)
        return op['result']
    return operation


def wait_existing(runtime, service, deadline):
    while time.time() < deadline:
        state = inspect(runtime, service)
        if state['readiness'] == 'ready':
            return result(runtime, service, 'ready', state=state, action='joined')
        if state['compile'] == 'failed' or state['process'] == 'exited' or state['readiness'] == 'failed':
            return result(runtime, service, 'failed', state=state, code='service_failed',
                          diagnostics=state.get('diagnostics', []))
        time.sleep(min(0.5, max(0, deadline - time.time())))
    return result(runtime, service, 'timeout', code='readiness_timeout')


def execute(runtime, service, operation, run_task=None):
    path = operation / 'operation.json'
    op = runtime.read_json(path)
    op['owner'] = runtime.self_identity()
    runtime.write_json(path, op)
    if 'expected' in op:
        answer = transition(runtime, service, operation, op)
    else:
        try:
            if op['action'] == 'wait_existing':
                answer = wait_existing(runtime, service, op['deadline'])
            else:
                answer = run_task(op['action'], service)
        except Blocked as error:
            answer = {'status': 'blocked', 'code': error.code, 'message': str(error)}
        except Exception as error:
            answer = {'status': 'timeout' if isinstance(error, TimeoutError) else 'failed',
                      'code': getattr(error, 'code', 'controller_error'), 'message': runtime.error_reason(error)}
    answer['operation_id'] = op['id']
    op.update(phase='finished', result=answer)
    runtime.write_json(path, op)
    return answer


def transition(runtime, service, operation, op):
    path = operation / 'operation.json'
    deadline = op['deadline']
    run = None

    def phase(value):
        check_operation(operation)
        op['phase'] = value
        runtime.write_json(path, op)

    try:
        with runtime.service_lock(service, deadline=deadline):
            if record(runtime, service).get('operation') != str(operation):
                raise Blocked('operation_changed', '当前操作已改变')
            old = current(runtime, service)
            generation = old.name if old else 'none'
            if generation != op['expected']:
                raise Blocked('generation_changed', '实例轮次已改变')
        spec = runtime.validate_launch(service) if op['action'] != 'stop' else None
        phase('stopping')
        if old and op['action'] in ('restart', 'stop'):
            runtime.discard(old, deadline)
        with runtime.service_lock(service, deadline=deadline):
            entry = record(runtime, service)
            runtime.write_json(record_path(runtime, service), {
                **entry, 'current': None, 'last_run': str(old) if old else entry.get('last_run'),
            })
        if op['action'] == 'stop':
            return result(runtime, service, 'stopped', action='stopped')
        phase('starting')
        runtime.require_free_port(service)
        run = runtime.STATE_DIR / 'runs' / f'{service}-{uuid.uuid4().hex}'
        run.mkdir(parents=True)
        op['run'] = str(run)
        runtime.write_json(path, op)
        runtime.write_json(run / 'run.json', {
            'service': service, 'generation': run.name, 'operation': str(operation), 'spec': spec,
        })
        with runtime.service_lock(service, deadline=deadline):
            runtime.write_json(record_path(runtime, service), {**record(runtime, service), 'current': str(run)})
        runtime.begin_run(service, run, deadline)
        runtime.start(service, run, deadline)
        phase('waiting')
        state = runtime.wait_ready(service, run, deadline)
        check_operation(operation)
        answer = result(runtime, service, 'ready', state=state,
                        action='restarted' if op['action'] == 'restart' else 'started')
    except Exception as error:
        cleanup_error = None
        if run:
            try:
                runtime.discard(run, max(deadline, time.time() + 3))
            except Exception as cleanup:
                cleanup_error = str(cleanup)
        code = error.code if isinstance(error, Blocked) else (
            'operation_timeout' if isinstance(error, TimeoutError) else 'startup_failed')
        answer = result(runtime, service, 'stopped' if isinstance(error, Cancelled) else 'failed',
                        action='cancelled' if isinstance(error, Cancelled) else 'none',
                        code=code, message=str(error), diagnostics=getattr(error, 'diagnostics', []))
        if run:
            answer['log_file'] = str(run / 'console.log')
        if cleanup_error:
            answer['cleanup_error'] = cleanup_error
    return answer
