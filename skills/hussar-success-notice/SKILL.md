---
name: hussar-success-notice
description: use when 安排前后端启动与联调、应用后端改动、搭车等待新实例，或按需启停服务。
---

# Hussar 本地服务

本技能负责 `.hussar/dev.json`，仅在[初始化](references/install.md)（`init`）时写入，日常操作只读。应用配置由项目管理：后端改 `application*.yml`，前端改对应的 `.env*`。

```bash
python "<技能目录>/scripts/dev.py" <操作> [服务] [--async]
python "<技能目录>/scripts/dev.py" wait <operation_id>
```

| 操作 | 用途 |
| --- | --- |
| `ensure backend` / `ensure frontend` / `ensure all` | 启动或复用服务，正在启动则加入等待 |
| `apply backend` | 热更新 Java 和资源改动；运行中不启停，未运行则启动 |
| `piggyback backend` / `piggyback frontend` | 搭车：阻塞等待其他调用发起的新启动就绪，自身不启停 |
| `restart backend` / `restart frontend` | 重启受管服务 |
| `stop backend` / `stop frontend` | 执行明确的停止请求 |

## 启动时机

**尽早发起，尽晚等待。** 按下一次联调需要，把本轮需加载的改动一并准备好，随即发起服务操作。

- **有独立工作**：`ensure`、`restart`、`apply` 加 `--async`（如 `restart backend --async`）。返回 `pending` 后继续推进不依赖结果的工作；需要使用服务或独立工作做完时，在同一项目执行 `wait <operation_id>`，一次阻塞取得最终结果。
- **只剩等待**：直接同步执行。搭车始终阻塞等待。

`pending` 只表示已受理，附 `operation_id`；直接返回 `ready` 等终态时按结果继续，`ready` 附服务地址。

## 改动生效与验证

使用已有工具执行 SQL，不为执行 SQL 而重启后端或搭车。

Hussar 后端重启需要 10 分钟以上。优先 `apply backend` 热更；返回 `ready`／`compiled` 后，以受影响的接口或业务行为验证改动是否生效。依据运行结果或明确的加载机制判断是否需要新进程。

**必须由新进程加载时：**
1. **主线驱动**：后续实施或联调依赖新实例，直接 `restart`，次数不限。
2. **孤立收尾**：改动已就绪、无紧迫下游依赖，仅需最终运行验收，调用 `piggyback` 静默搭车。

用户明确要求重启时，按请求执行。编译失败、账号、数据、外部依赖等其他阻塞，按实际原因处理，不以搭车代替。搭车返回后完成业务验收再结束任务，不以“尚未加载／未运行验证”为尾注提前交付。

搭车无等待超时，只等待**调用登记后发起**的受管新启动就绪；已运行的旧实例和登记前已发起的启动均不算搭车成功。其他会话通过同一服务入口启动或重启即可带上所有等待者。

验证失败修复后，按当前改动重新判断，可以二次搭车。

Pi 直接用 bash 调用，不设工具 timeout、不套 Codemode，每次读到该命令返回的 JSON。宿主分段返回而调用仍在运行时，接续原调用；用户中断等待后，按其新指令行动，不自动恢复搭车。Codex 使用[调用模板](references/codex.md)。

仅在本技能脚本自身异常或后端启动失败时，读取[启动排障](references/backend-repair.md)，先认领再排障。
