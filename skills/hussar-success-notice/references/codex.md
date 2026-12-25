# Codex 调用

从项目工作目录在沙箱外执行；替换 `cmd` 为所需操作。每次执行到该命令退出；`--async` 返回 `pending` 后按技能正文安排独立工作，后续 `wait <operation_id>` 另用同一模板执行。

```javascript
// @exec: {"yield_time_ms": 1800000, "max_output_tokens": 2000}
let result = await tools.exec_command({
  cmd: "python \"<技能目录>/scripts/dev.py\" ensure backend",
  sandbox_permissions: "require_escalated",
  justification: "在沙箱外操作 Hussar 本地服务。",
  yield_time_ms: 30000,
  max_output_tokens: 2000
});
let output = result.output || "";
while (result.session_id !== undefined) {
  result = await tools.write_stdin({
    session_id: result.session_id,
    chars: "",
    yield_time_ms: 60000,
    max_output_tokens: 2000
  });
  output += result.output || "";
}
text(JSON.stringify({ exit_code: result.exit_code, output }));
```

外层返回运行中的 cell 时，以 `functions.wait` 接续同一 cell，`yield_time_ms: 1800000`。单条命令分段返回时接续原 session／cell。用户中断等待后按其新指令行动，不自动恢复搭车。
