---
name: hussar-success-notice
description: use when 运行验收前应用后端改动、搭车等待新实例，或按需启停前后端。
---

# Hussar 本地服务

首次接入先按[接入说明](references/install.md)执行 `init`。

```bash
python "<技能目录>/scripts/dev.py" <操作> [backend|frontend]
```

| 操作 | 用途 |
| --- | --- |
| `ensure backend` / `ensure frontend` / `ensure all` | 启动或复用服务，正在启动则加入等待 |
| `apply backend` | 热更新 Java 和资源改动；运行中不启停，未运行则启动 |
| `piggyback backend` / `piggyback frontend` | 搭车：阻塞等待其他调用发起的新启动就绪，自身不启停 |
| `restart backend` / `restart frontend` | 执行明确的重启请求 |
| `stop backend` / `stop frontend` | 执行明确的停止请求 |

## 改动生效与验证

Hussar 重启需要 10 分钟以上，优先 `apply backend` 热更；返回 `ready`／`compiled` 后验证受影响接口或业务路径，确认本次改动确已生效。编译成功本身不是生效证据。

**在 `apply` 无法热更、必须新进程加载时：**
1. **主线驱动（后续任务或联调急需新接口生效才能继续推进）：直接 `restart`，不设限。**
2. **孤立收尾（改动已就绪、无紧迫下游依赖，仅需最终运行验收）：调用 `piggyback` 静默搭车。**

用户明确要求重启时，按请求执行。编译失败、账号、数据、外部依赖等其他阻塞，按实际原因处理，不以搭车代替。搭车返回后完成业务验收再结束任务，不以“尚未加载／未运行验证”为尾注提前交付。

搭车无等待超时，只等待**调用登记后发起**的受管新启动就绪；已运行的旧实例和登记前已发起的启动均不算搭车成功。其他会话通过同一服务入口启动或重启即可带上所有等待者。

验证失败修复后，按当前改动重新判断，可以二次搭车。

Pi 直接用 bash 调用，不设工具 timeout、不套 Codemode，等待最终 JSON。宿主分段返回而调用仍在运行时，接续原调用；用户中断等待后，按其新指令行动，不自动恢复搭车。Codex 使用[调用模板](references/codex.md)。

`ready` 返回服务地址。服务操作失败时报告返回原因，不自动重试、重启或转入排错流程；`apply` 明确返回当前实例无法热更时，按上述分界继续处理新进程加载。

## 初始化与 JVM 配置

首次接入或调整本机配置时读取[接入说明](references/install.md)。后端未显式配置 JVM 参数时使用[默认 JVM 模板](assets/jvm.config.json)（`-Xms512m -Xmx2g`）；通过 `init backend --profile` 导入项目本地配置。已有 `backend_jvm_options` 整体覆盖默认数组，调整时保留业务自定义参数。Xmx 只限制 Java 堆，不是进程总内存上限；修改只在下次启动生效，`init` 不重启服务。
