# 我的 Pi 定制

两台 Windows 共用一套 Pi 定制：仓库保存自制与修改过的内容，原版技能和插件固定引用上游。Git 通过 HTTPS 传递变更，Pi 直接使用仓库本体，不另做文件同步。

## 来源与入口

| 内容 | 权威来源 |
|---|---|
| 系统提示词 | [通用追加](APPEND_SYSTEM.md)、[按模型追加](model-system-prompt/) |
| Pi 偏好、模型与插件安装声明 | [settings.json](settings.json) |
| 原生快捷键 | [keybindings.json](keybindings.json) |
| 角色、参考约定 | [agents/](agents/)、[references/](references/) |
| 自制／修改过的技能 | [skills/](skills/) |
| 单文件扩展、完整插件源码 | [extensions/](extensions/)、[packages/](packages/) |
| 插件的共享偏好 | [plugin-config/](plugin-config/) |
| 链接关系、原版技能来源与 commit | [preset.json](preset.json) |
| Pi 启动入口与运行时预加载 | [bin/](bin/)、[scripts/pi.mjs](scripts/pi.mjs) |

本地维护版本保留可直接运行的完整组件，不在安装时重新拼装零散改动。原创内容使用 [LICENSE](LICENSE)；收录的第三方内容遵循 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。上游安装目录不属于本仓库。

## 按模型追加系统提示词

通用规则继续维护在 `APPEND_SYSTEM.md`。要给 GPT‑6.2 Sol 补充规则，编辑 [`model-system-prompt/gpt-6.2-sol.md`](model-system-prompt/gpt-6.2-sol.md)。留空则不追加；不用复制通用规则。插件在每轮开始时按模型 ID 的最长文件名前缀选一份，没有匹配就不追加。仓库只收录插件的运行时代码，不安装上游附带的预设。

## 集中阅读与编辑

用 Typora 直接打开本仓库 `~/.pi/preset`。`docs/` 保存维护目标、各 skill 的 GOAL 和复盘；`skills/` 保存技能正文，`agents/` 保存角色，`references/` 保存原则与参考材料，`model-system-prompt/` 保存按模型追加的提示词，包内文档在 `packages/`。

目录外保留：安装在外部目录的原版第三方 skill、npm 插件文档、各业务项目文档，以及本机凭据、配置和 session。包内第三方文档保留其原有归属；集中可读不代表可以自行接管维护。依赖中的 Markdown 仍按第三方内容处理。

## 维护与调试资料

[失败模式复盘](docs/agent-debugging/failure-modes.md)用于人工复盘与明确指定的 agent 调试，不属于运行约定，也不纳入 agent 的常规读取路径。

[环境维护目标与写作原则](docs/GOAL.md)供明确维护时读取。`docs/skills/<skill-name>/GOAL.md` 同时记录技能目标并标识自主维护身份，供设计与维护时使用，不进入运行时上下文；维护操作见[维护约定](references/preset-maintenance.md)。

## 首次安装

需要 Node.js 22.19+、Pi、Git for Windows、Go 1.26+、GNU Make，并加入 PATH。Gemini 协作另需自行安装、登录 agy CLI。账号、Chrome/MCP 服务、代理和远程访问均由各电脑自己配置。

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

preset 管理的定制技能和固定上游技能逐项链接到 `~/.agents/skills/`；Pi 和 Codex 从该全局目录发现。Antigravity 的全局技能目录不由 preset 管理，也不向其中分发技能；Gemini 协作所需材料由任务交接提供。旧 `~/.pi/agent/skills` 只有在确认是本仓库的旧链接时才移除。共享参考约定直接从 `~/.pi/preset/references/` 读取；skill 专用参考资料放在其自身 `references/` 中。Pi 扩展和本地包仍由共享设置加载；软件包自带技能不迁移。项目技能仍按宿主信任规则加载。

## 日常维护

在任意工作目录授权 agent 维护或发布 Pi 定制时，按[维护约定](references/preset-maintenance.md)执行；不需要切到配置仓库再发起任务。

日常维护复用现有安装与检查入口，按改动范围执行；首次安装使用 `setup.ps1`。发布和多端同步按用户授权分别处理。新会话使用新资源；已有会话通过 `/reload` 更新，不强制中断运行中的任务。

## 子代理工具

原生子代理按模型族管理为 `luna`、`terra`、`sol`、`astra`，每份档案可兼任调查、实现、验证、评审或咨询等职责；分工与现有技能接入见[模型路由](references/subagent-routing.md)。精确模型、Fast、思考等级、工具和继承策略由 `agents/` 中各档案管理；公共扩展加载由 `settings.json` 的 `subagents.defaultExtensions` 管理，不加载整套主会话扩展。四者均可操作本地文件与命令、检索、操作浏览器及联系主代理，实际操作范围由本次任务限定，不构成系统级沙箱。

浏览器操作默认通过 bash 使用微软官方 `playwright-cli` 技能，原版 skill 与参考资料在 `preset.json` 固定上游 commit；CLI 优先复用已安装命令或项目 Playwright，不在 skill 安装时创建 MCP 服务。命名会话隔离、复用与关闭沿用 `APPEND_SYSTEM.md` 的约定，现有 Playwright Test 回归入口保持不变。Chrome DevTools MCP 不再是角色的默认工具；各机如已配置，在 `~/.pi/agent/mcp.json` 设置该服务的 `enabled: false`，已有会话通过 `/reload` 更新。数据库、嵌套委派、Goal、图像生成及其他提供者由具体任务另行配置，工具名单不改变项目规则和技能的继承策略。

Impeccable 的三个角色由 `extensions/impeccable-agents.ts` 按需注册，契约直接读取已安装的上游技能，不增加常驻广告。documenter 与 asset-producer 使用共享设置中的模型覆盖；finish-reviewer 通过 agy 执行。它们只加载各自所需工具，权限与材料交接见[接入说明](references/impeccable-agents.md)。

修改后在主会话执行 `/reload`，新启动的子代理使用新配置；已运行的子代理不自动换配置。

## Folio · 展页

用户显式使用或双方就大型界面规划达成合意后，由 [folio](skills/folio/SKILL.md) 接入 designer，作为整体方案、文案、交互与视觉顾问；主 session 整理规格、自主实现并验证业务行为，实施阶段不设原则阅读或逐项合规流程。按规模、用户倾向与授权交设计稿、执行 imagegen 或直接实施。正式实现强制一次 fresh 全面 UI/UX review，完整应用全局原则与项目 coding standards，找全范围内有据缺陷；不裁定业务规则，不代表不审用户可感知的行为。全部错误修完并确认整体后交链接，不以“修一轮”代替完成。

[Folio 扩展](extensions/folio.ts) 自动收集角色、原则与设计完成度入口。[统一执行层](skills/folio/scripts/execution-job.mjs) 供 Folio 与独立 designer 共用，按 `settings.json` 的 `folio.designer`、`folio.reviewer` 分别选择 `pi` 或 `agy`；Pi 使用已注册的供应商、模型与凭证，agy 使用既有 CLI 接入。失败直接报告，不自动换后端或模型；续聊固定沿用原配置与会话。[审阅 provider](skills/folio/scripts/review-job.mjs) 在同一个 fresh 会话内先只给图片保存第一印象，再续接目标、全部规范、源码、运行入口与检查结果，审查完整交互和动态状态；截图首读不限制后续范围。Designer 与 reviewer 自主选择内容和形式，不设 JSON、固定章节或报告模板；宿主原样保存回复与产物链接。原则有价值才交独立文档及链接，必要时主 agent 忠实落盘；文档供用户看，主 agent 不必读。审阅未派发取消不消耗本轮，已派发故障保留现场而不自动重派。收到 HTML 源码时忠实保存、打开确认后交付。安装验证不调用商业模型或生成图片。

切换时只修改对应角色的执行配置，再 `/reload`；当前选择见 [settings.json](settings.json)。`pi` 配置形如 `{ "backend": "pi", "model": "provider/modelId", "thinking": "high" }`，`model` 与 Pi `/model` 中的 ID 一致。`agy` 配置形如 `{ "backend": "agy", "model": "gemini-4-hydrogen-xhigh" }`，ID 以 `agy models` 为准；省略 `model` 使用 agy 适配器默认模型，`thinking` 仅适用于 Pi。两种接入都保留 30 分钟执行上限，后端或模型不可用时不会转派。审阅所选 Pi 模型须支持图片；只注册为文本输入的模型不能读取截图像素。

审阅标准可独立调整：[设计输入](skills/folio/references/facts.md)、[品味](skills/folio/references/taste.md)、[设计稿完成度](skills/folio/references/design-quality.md)、[视觉底线](skills/folio/references/visual-baseline.md)、[全局原则](references/frontend-principles.md)、[原则建议写作](references/design-principle-writing.md)和[交接接口](skills/folio/references/protocol.md)。候选原则由用户另行决定，不进入本轮修复。改动 /reload 后生效，已运行任务保持原契约；实际环境变更须告知用户。

Impeccable仍全局可用，[本地显式入口](skills/impeccable/SKILL.md)只关闭自动调用，原版技能与角色继续使用固定上游。准备脚本在有同名本地入口时不再重复加载上游入口，不修改上游源码。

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

## 长程 Goal

[`packages/pi-goal/`](packages/pi-goal/README.md) 是基于 npm 0.1.7 的本地维护版本，只有这一份加载来源。续跑按有结束条件的一批成果推进；在批末验证、更新已有成果入口，完成前仍按真实产物判断。Goal 起草技能随包加载。自动用量统计保留为原始运行状态，不要求 agent 再写过程记录。

## Fast 与手机速度控制

`extensions/codex-fast-shortcut.ts` 提供 Alt+Shift+F，并处理 Windows Tabby 的按键编码。

Fast 仍按共享设置从 npm 安装，不在这里分发完整源码。Pi Web 需要的本地适配由 `packages/pi-web/scripts/enable-fast-state.mjs` 维护，初始化时应用：

- 向网页提供当前速度、可用速度与切换接口。
- 将选择记录在当前 Pi 会话中，恢复会话时恢复速度。
- 终端与网页切换均只记录当前会话，不改其他会话的速度，也不写全局默认值；升级前已保存的会话选择继续有效。
- 模型支持与服务档位完全沿用已固定版本的上游名单；本地适配只负责会话接口，不添加模型或改变默认速度。

Pi Web 的服务、构建、更新和数据边界见 [包说明](packages/pi-web/README.md)；Gemini 协作见 [适配器说明](packages/agy-gemini/README.md)。

## 验证

```powershell
npm test
node scripts/setup.mjs check
```

`setup.mjs check` 同时校验系统提示词、本地 skill 与参考文档的链接及 preset 文档指针，以实际加载路径解析相对链接，避免 junction 外跳造成断链。

测试在系统临时目录验证真实链接读写、运行路径下的文档链接、Pi 设置持久化、原版技能的固定版本与资源发现。子代理工具验收使用真实 Pi SDK、实际联网扩展及隔离的 MCP 替身，覆盖模型档案的工具可用性、codemode 调用、数据库隔离、本地读写、能力上限与 bash 超时检查；不会调用模型或接触真实账号、会话。文件符号链接测试在权限不足时明确跳过，可在有权限的终端复验。

仓库不保存公司项目专属内容、凭证、会话、数据库、缓存和机器配置。外部工具自带的技能保持其工具自身的安装责任，不复制进本仓库。
