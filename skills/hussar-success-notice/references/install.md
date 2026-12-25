# 首次接入

安装 Windows Python（`pip install PyYAML python-dotenv`）、Windows Terminal、项目所需 JDK／Maven／Node 和前端依赖。从项目目录执行：

```bash
python "<技能目录>/scripts/dev.py" init [backend|frontend|all]
```

## 配置归属

`init` 校验工具链并写入项目的 `.hussar/dev.json`，不启停服务。调整启动设置用 `init --profile "<JSON 文件>"` 按键更新，见[启动配置模板](../assets/project.config.json)。

应用自行加载配置。启动器只读取就绪检查所需的端口：后端取 `application.yml`、当前 profile 及其 classpath 导入的 `server.port`，前端取 Vue 开发环境的 `VUE_APP_HUSSAR_FRONT_PORT`。

## 工具链与环境

- `java_home`：项目 JDK 根目录，包含 `bin/java.exe` 与 `bin/javac.exe`。
- `maven_home`：Maven 根目录，包含 `bin/mvn.cmd`。
- `frontend_node`：Node 可执行文件绝对路径。
- `terminal`：init 固定的 Windows Terminal 可执行文件。
- `process_environment`：init 保存的 OS 必需环境及辅助工具 PATH。

首次 init 可从 JAVA_HOME／PATH 解析缺少的工具链，并将实际路径写回配置。init 实际执行 Java、Maven、Node 版本检查；失败不写入新配置。已有路径失效时明确报错，不换用其他工具。

日常构建、启动、热更新均读取固定路径与环境，忽略调用 shell 的 JAVA_HOME、PATH、Java agent 注入、MAVEN_OPTS、MAVEN_ARGS、NODE_OPTIONS、NODE_PATH 和业务环境变量。Maven 禁用用户 mavenrc 注入。Terminal 转交后的应用进程仍使用同一完整环境。

## JVM 内存

[默认 JVM 参数](../assets/jvm.config.json)提供 `-Xms2g -Xmx4g` 和 UTF-8。`backend_jvm_options` 整体替换默认数组。

Xmx 仅限制 Java 堆，不是进程总内存上限。修改供下一次启动使用，不自动重启当前实例。

## JRebel

通过 `init --profile` 设置 `jrebel_enabled`，并用 `jrebel_agent`、`jrebel_plugin` 指向已安装的 agent 与 MyBatis-Plus 插件文件。运行时只读取这两个路径；许可证由 JRebel 客户端管理。init 的 `--jrebel-dir` 可一次性导入既有安装目录的路径配置，导入后仍只以项目文件为准。

Codex 权限规则可从项目目录运行 `python "<技能目录>/scripts/install_rules.py"` 安装；调用方式见[模板](codex.md)。
