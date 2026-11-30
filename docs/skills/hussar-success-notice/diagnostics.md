# 只读诊断维护入口

仅在明确排错时使用，不属于日常服务调用流程。实现位于 `skills/hussar-success-notice/scripts/diagnose.py`：

```bash
python "<技能目录>/scripts/diagnose.py" inspect [backend|frontend|all]
python "<技能目录>/scripts/diagnose.py" logs [backend|frontend] --lines 20
```

`inspect --effective-config` 显示生效配置，`logs --operation <operation.id>` 定位具体操作。配置和日志可能含敏感信息，转述前脱敏。

入口只读取配置、状态和日志，不启动、编译、重启或停止服务。日常 `SKILL.md`、`dev.py --help` 和操作返回值不引用此入口。
