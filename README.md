# 我的 Pi 定制

两台 Windows 共用一套 Pi 定制：仓库保存自制与修改过的内容，原版技能和插件固定引用上游。Git 通过 HTTPS 传递变更，Pi 直接使用仓库本体，不另做文件同步。

## 来源与入口

| 内容 | 权威来源 |
|---|---|
| 系统提示词 | [所有模型共用](APPEND_SYSTEM.md) |
| Pi 偏好、模型与插件安装声明 | [settings.json](settings.json) |
| 原生快捷键 | [keybindings.json](keybindings.json) |
| 角色、参考约定 | [agents/](agents/)、[references/](references/) |
| 自制／修改过的技能 | [skills/](skills/) |
| 单文件扩展、完整插件源码 | [extensions/](extensions/)、[packages/](packages/) |
| 插件的共享偏好 | [plugin-config/](plugin-config/) |
| 链接关系、原版技能来源与 commit | [preset.json](preset.json) |
| Harborlog 桌面端、CLI 和随包技能 | [发行版本与 SHA-256](preset.json)、[安装器](scripts/harborlog.mjs) |
| Pi 启动入口与运行时预加载 | [bin/](bin/)、[scripts/pi.mjs](scripts/pi.mjs) |

本地维护版本保留可直接运行的完整组件，不在安装时重新拼装零散改动。原创内容使用 [LICENSE](LICENSE)；收录的第三方内容遵循 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。上游安装目录不属于本仓库。

## 系统提示词

各模型的工作原则统一维护在 [APPEND_SYSTEM.md](APPEND_SYSTEM.md)。[按模型追加目录](model-system-prompt/) 默认留空；插件只在模型 ID 匹配文件名前缀时追加匹配最长的一份 Markdown。

## 集中阅读与编辑

用 Typora 直接打开本仓库 `~/.pi/preset`。`docs/` 保存专题资料和复盘；`skills/` 按包保存技能正文与维护规格，`agents/` 保存角色，`references/` 保存原则与参考材料，`model-system-prompt/` 保存按模型追加的提示词，包内文档在 `packages/`。

目录外保留：安装在外部目录的原版第三方 skill、npm 插件文档、各业务项目文档，以及本机凭据、配置和 session。包内第三方文档保留其原有归属；集中可读不代表可以自行接管维护。依赖中的 Markdown 仍按第三方内容处理。

## 维护与调试资料

[失败模式复盘](docs/agent-debugging/failure-modes.md)用于人工复盘与明确指定的 agent 调试，不属于运行约定，也不纳入 agent 的常规读取路径。

[meta-is-all-you-need](skills/meta-is-all-you-need/SKILL.md) 提供通用维护原则、复盘方法和变更对照工具，默认事后交付 HTML 变更手记。自主维护的技能把 `SPEC.md` 和 `SKILL.md` 放在同一目录，前者供维护，后者供执行。分发整个技能目录即可带上规格。

## 首次安装

需要 Node.js 22.19+、Pi、Git for Windows、Go 1.26+、GNU Make，并加入 PATH。账号、Chrome/MCP 服务、代理和远程访问均由各电脑自己配置。

在 PowerShell 执行：

```powershell
git clone https://github.com/stoneedle/pi-preset.git "$HOME\.pi\preset"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$HOME\.pi\preset\setup.ps1"
```

脚本先在普通权限下准备上游和依赖，再连接 Pi 用户目录与共享技能入口；创建文件符号链接需要时会请求一次管理员确认。只有链接步骤提升权限，下载、依赖安装和 Pi Web 构建不以管理员身份运行。

已有 Pi 配置时先合并独有改动。脚本遇到不同的本机内容会停止。首次切换全局技能时，运行 `node scripts/setup.mjs link --migrate-skills` 可把旧同名实体目录移出发现路径，保存在 `~/.pi/old-global-skills-*`；其它来源的链接不覆盖。初始化后重新打开终端再运行 `pi`。

## 文件实际在哪里

```text
~/.pi/
├─ preset/       Git 仓库：个人定制本体
├─ upstreams/    按 preset.json 固定 commit 下载的原版技能
├─ bin/          pi 启动入口 → preset/bin
└─ agent/        Pi 用户目录
   ├─ 共享配置、角色 → 链接到 preset
   └─ 凭证、会话、npm 安装树、MCP、数据库、缓存等本机内容
```

preset 管理的定制技能和固定上游技能逐项链接到 `~/.agents/skills/`；Pi 和 Codex 从该全局目录发现。Antigravity 的全局技能目录不由 preset 管理，也不向其中分发技能。旧 `~/.pi/agent/skills` 只有在确认是本仓库的旧链接时才移除。共享参考约定直接从 `~/.pi/preset/references/` 读取；skill 专用参考资料放在其自身 `references/` 中。Pi 扩展和本地包仍由共享设置加载；软件包自带技能不迁移。项目技能仍按宿主信任规则加载。

## 日常维护

在任意工作目录授权 agent 维护或发布 Pi 定制时，从[仓库入口](AGENTS.md)读取[本地维护约定](references/preset-maintenance.md)；不需要切到配置仓库再发起任务。

日常维护复用现有安装与检查入口，按改动范围执行；首次安装使用 `setup.ps1`。发布和多端同步按用户授权分别处理。新会话使用新资源；已有会话通过 `/reload` 更新，不强制中断运行中的任务。

## Harborlog

首次安装随 `setup.ps1` 准备。已有 preset 在仓库根执行：

```powershell
node scripts/setup.mjs prepare
node scripts/setup.mjs link
node scripts/setup.mjs launcher
node scripts/setup.mjs check
```

重新打开终端后用 `hlog --version`，桌面端从开始菜单打开 Harborlog。配套 Skill 从同一发行包链接到全局目录，不要再单独运行发行包里的 Skill 安装脚本。新版只需要运行 `prepare` 和 `check`，有运行中的已安装版本时先关闭窗口。已打开的 Pi 会话用 `/reload`。

程序安装于 `~/.pi/tools/harborlog`。preset 不管理运维库、同步目录或口令。首次同步在 Harborlog「数据同步」中选择坚果云的本地专用目录；第一台新建，其他设备等快照下载后加入。不要同步本地 SQLite。

版本由 `preset.json` 的 `externalTools.harborlog` 固定。发布时将独立构建的 `Harborlog-win-x64.zip` 作为本仓库 GitHub Release `harborlog-v<版本>` 的附件，清单中的 SHA-256 对应这个 ZIP。离线安装可在当前终端设置 `HARBORLOG_ARCHIVE` 指向同一个 ZIP 再运行准备步骤；校验不通过不安装。

## 子代理工具

原生子代理按模型族管理为 `luna`、`terra`、`sol`、`astra`，每份档案可兼任调查、实现、验证、评审或咨询等职责；分工与现有技能接入见[模型路由](references/subagent-routing.md)。精确模型、Fast、思考等级、工具和继承策略由 `agents/` 中各档案管理；公共扩展加载由 `settings.json` 的 `subagents.defaultExtensions` 管理，不加载整套主会话扩展。四者均可操作本地文件与命令、检索、操作浏览器及联系主代理，实际操作范围由本次任务限定，不构成系统级沙箱。

浏览器操作默认通过 bash 使用微软官方 `playwright-cli` 技能，原版 skill 与参考资料在 `preset.json` 固定上游 commit；CLI 优先复用已安装命令或项目 Playwright，不在 skill 安装时创建 MCP 服务。命名会话隔离、复用与关闭沿用 `APPEND_SYSTEM.md` 的约定，现有 Playwright Test 回归入口保持不变。Chrome DevTools MCP 不再是角色的默认工具；各机如已配置，在 `~/.pi/agent/mcp.json` 设置该服务的 `enabled: false`，已有会话通过 `/reload` 更新。数据库、嵌套委派、图像生成及其他提供者由具体任务另行配置，工具名单不改变项目规则和技能的继承策略。

Impeccable 的三个角色由 `extensions/impeccable-agents.ts` 按需注册，契约直接读取已安装的上游技能，不增加常驻广告。三个角色均由原生 Pi 执行。它们只加载各自所需工具，权限与材料交接见[接入说明](references/impeccable-agents.md)。

修改后在主会话执行 `/reload`，新启动的子代理使用新配置；已运行的子代理不自动换配置。

## 设计、实施与评审

由用户选择工作流。可以直接讨论和修改；需要独立方案或原型时显式调用 [ex-design](skills/ex-design/SKILL.md)，需要完整交付时显式调用 [implement](skills/implement/SKILL.md)。两个入口都能接续当前对话，不要求先写规格。

[ex-review](skills/ex-review/SKILL.md) 可以单独审查已有产品；implement 在用户体验发生实质变化时将它与[code-review](skills/code-review/SKILL.md) 的 Standards、Spec 两轴并行组合。体验评审一次派发，评审者先从用户入口独立体验，再读取交接材料核对先例、源码和实际操作。有价值的原则建议由评审者另存 Markdown，交用户决定。

- [共享原则入口](skills/ex-review/references/principles/PRINCIPLES.md)决定各角色读哪些原则，沿表中链接直接修改正文。
- 调整独立角色的判断与交付：[设计者](skills/ex-design/references/designer.md)、[体验评审者](skills/ex-review/references/reviewer.md)。本机模型选择见[子代理路由](references/subagent-routing.md)。
- `ex-design` 和 `ex-review` 以同级目录一起分发，分别调用，设计者直接读取共享原则，不启动评审。`implement` 按名称组合 `code-review`、`ex-review` 和按需使用的 `tdd`，不限定它们的位置。
- Standards 先做[减法审查](skills/code-review/references/subtractive-review.md)，再结合[工程判断](skills/code-review/references/engineering-principles.md)、[代码味道](skills/code-review/references/code-smells.md)与项目规范审查实现。Spec 独立对照本次需求。
- [code-review](skills/code-review/SKILL.md)、[implement](skills/implement/SKILL.md)、[tdd](skills/tdd/SKILL.md)、[to-spec](skills/to-spec/SKILL.md) 以 Matt Pocock 上游 `0cf239c` 为本地定制基线。测试接缝由 agent 选择；其余原版技能的版本与选择见 [preset.json](preset.json)。

Impeccable 仍全局可用，[本地显式入口](skills/impeccable/SKILL.md)只关闭自动调用，原版技能与角色继续使用固定上游。准备脚本在有同名本地入口时不再重复加载上游入口，不修改上游源码。

## Codemode 图片输出

`pi` 启动器按当前 Node 的 npm 全局安装定位 Pi，在该进程树内预加载 [输出适配器](scripts/codemode-image-output.mjs)。适配器通过 Node 的 `registerHooks` 仅改变 codemode 运行时的内存源码，不修改安装文件、模型脚本、工具声明、提示词和原始调用记录，也不新增依赖。worker 和原生子代理继承预加载，不依赖子代理扩展名单；系统和用户级 `NODE_OPTIONS` 保持原样。

`text()`、`console` 和顶层 `return` 在输出序列化时分流 PNG／JPEG／GIF／WebP 类型化图片，覆盖数组、`Promise.allSettled` 和嵌套 MCP 结果。JSON 中只把图片数据替换成 `[Image N]` 引用，保留位置、文字、状态及图片元数据；同一次序列化内相同图片只传一次。图片仍经过原生校验、输出限额和文件保存。工具参数与 `store()` 不做转换；已序列化的字符串不再猜测或解码。

已有安装在仓库根执行一次，之后重新打开终端程序，再运行 `pi`：

```powershell
node scripts/setup.mjs link
node scripts/setup.mjs launcher
node scripts/setup.mjs check
```

`setup.ps1` 已包含上述接线。启动目录通过链接使用 preset 本体，用户 PATH 优先选择该入口；不绑定用户名或 NVM 版本目录。Node／Pi 升级后运行验证；输出实现不兼容时会明确阻止加载，不盲目应用。需要临时绕过适配器时，可在新终端直接启动原版 CLI：`node (Join-Path (npm root -g) '@earendil-works/pi-coding-agent/dist/cli.js')`。

## 离开时继续工作

显式调用 [i-sleep](skills/i-sleep/SKILL.md)：`/skill:i-sleep` 承接当前委托，也可在后面写目标和边界，或与 `/skill:implement` 组合。你离开后，agent 在原授权范围内主动寻找并验证值得做的改进，收益不足时收尾。仅对本次委托生效，不提供定时唤醒或跨重启续跑。

## Fast 与手机速度控制

`extensions/codex-fast-shortcut.ts` 提供 Alt+Shift+F，并处理 Windows Tabby 的按键编码。

Fast 仍按共享设置从 npm 安装，不在这里分发完整源码。Pi Web 需要的本地适配由 `packages/pi-web/scripts/enable-fast-state.mjs` 维护，初始化时应用：

- 向网页提供当前速度、可用速度与切换接口。
- 将选择记录在当前 Pi 会话中，恢复会话时恢复速度。
- 终端与网页切换均只记录当前会话，不改其他会话的速度，也不写全局默认值；升级前已保存的会话选择继续有效。
- 模型支持与服务档位完全沿用已固定版本的上游名单；本地适配只负责会话接口，不添加模型或改变默认速度。

Pi Web 的服务、构建、更新和数据边界见 [包说明](packages/pi-web/README.md)。

## 验证

```powershell
npm test
node scripts/setup.mjs check
```

`setup.mjs check` 同时校验系统提示词、本地 skill 与参考文档的链接及 preset 文档指针，以实际加载路径解析相对链接，避免 junction 外跳造成断链。

测试在系统临时目录验证真实链接读写、运行路径下的文档链接、Pi 设置持久化、原版技能的固定版本与资源发现。子代理工具验收使用真实 Pi SDK、实际联网扩展及隔离的 MCP 替身，覆盖模型档案的工具可用性、codemode 调用、数据库隔离、本地读写、能力上限与 bash 超时检查；不会调用模型或接触真实账号、会话。文件符号链接测试在权限不足时明确跳过，可在有权限的终端复验。

仓库不保存公司项目专属内容、凭证、会话、数据库、缓存和机器配置。外部工具自带的技能随工具本身安装，不复制进本仓库。
