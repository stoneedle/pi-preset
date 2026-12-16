# 启动排障

本入口只协调本技能脚本自身异常和后端启动失败，不承接已启动应用的业务请求异常。先从项目目录认领，再查对应脚本、启动日志和配置；启动封装本身不内置诊断或修复。

```bash
python "<技能目录>/scripts/backend_repair.py" claim
```

- `claimed`：你负责本次启动排障，保留返回的 `claim`。定位脚本异常或启动失败的根因，修复后验证原失败的脚本或启动操作；服务操作仍用 `dev.py`。需要新进程加载时按主文选择 `ensure`／`restart`，不搭车等待别人完成自己负责的修复。
- `busy`：返回的 `owner.session` 正在启动排障。保留其 `claim`，不重复修改该故障涉及的脚本、配置、代码或启停服务。先做独立工作；需要此次启动恢复才能继续时，阻塞等待：

```bash
python "<技能目录>/scripts/backend_repair.py" wait --claim "<claim>"
```

等待结束后先检查原失败的脚本或启动操作：已恢复就回到原任务；仍失败则重新认领。`blocked` 只表示负责人留下了未解决原因，不代表启动恢复；`abandoned` 表示负责人进程退出，`changed` 表示认领已变化，均不授予修改权。

负责人可用 `scripts/diagnose.py inspect backend`／`logs backend` 读取受管状态和日志；需要完整异常时沿实际日志继续定位。

负责人以实际结果结束认领：

```bash
python "<技能目录>/scripts/backend_repair.py" finish --claim "<claim>" --result "<修复内容及原失败脚本或启动操作的实际验证结果>"
```

确有权限、外部依赖或业务决定阻断，且无可推进的授权修复路径时，加 `--blocked` 并写明解除条件。失败本身不是停止理由。结束认领不会自动结束业务任务。

认领保存在项目 `.hussar/backend-repair/owner.json`，目录自行排除 Git。并发认领由项目级互斥保护；仅当前会话可结束自己的认领。负责人由 agent 进程的 PID 与创建时间识别，进程退出可重新认领；不因等待时间长抢占，不占用服务启停锁。这里只保存当前认领及最近结果，不累计排障流水。
