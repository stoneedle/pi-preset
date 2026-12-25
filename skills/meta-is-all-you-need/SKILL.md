---
name: meta-is-all-you-need
description: "Use when creating, changing, reviewing or diagnosing the agent environment: persistent instructions, knowledge, permissions, tools or workflows that shape how future agents work, including project docs used as rules."
---

# 维护 agent 环境

按用途判断范围。后续 agent 据以决定怎样工作、能做什么或怎样验收的持久材料与机制都算，包括项目约定、记忆、技能、角色、系统提示和工具接线。普通文档中承担这些职责的部分也算。仅被 agent 读过的业务材料、临时产物和会话记录本身不算。

1. 从宿主或项目提供的维护入口找到生效来源，核对本次授权。维护已有技能先读包内 `SPEC.md`，再对照运行入口。没有规格时从用户决定和来源确认维护归属。
2. 按任务读取下列材料。仅调研时交付发现和建议；明确委托修改时，在授权范围内直接实施，默认事后给差异。用户指定预审时先交对照；新增权限或超出委托的取舍先取得同意。
3. 修改前记录本次文件的当前状态。修改后从实际入口验证，用下方脚本交付一份可直接打开的 HTML。说明对后续行为的影响、验证范围和仍需用户决定的事项。

## 按需读取

- 设计或调整规则、技能和工作流：[维护与写作原则](references/principles.md)。自主维护的技能在 `SKILL.md` 旁维护 `SPEC.md`，新建或明确接管时建立。
- 复盘失败或研究行为改进：[复盘方法](references/retro.md)。

## 交付离线差异审阅页

使用 Node 和 npm。首次在新环境生成时，在技能的 `scripts` 目录执行 `npm ci --ignore-scripts`。将下例的 `SKILL_DIR` 设为本文件所在目录的绝对路径。进入目标仓库，列出本次文件，新增文件也列出，移动列出两端。输出目录由脚本生成。

```bash
review="$SKILL_DIR/scripts/review.mjs"
session=$(node "$review" start AGENTS.md docs/workflow.md)
# 完成修改和验证后
node "$review" finish "$session" <<'JSON'
{
  "title": "让文档作者更容易找到预览方法",
  "why": "写文档时常要核对排版。现在从项目入口就能找到本地预览步骤。",
  "points": ["以前需要在仓库里找启动命令；现在从 AGENTS.md 进入预览指南，复制命令即可。"],
  "files": {
    "AGENTS.md": "在文档任务下加入预览指南的链接。",
    "docs/workflow.md": "补充启动命令和预览地址。"
  },
  "check": "按指南启动本地预览，确认修改标题后页面同步更新。"
}
JSON
```

审阅页默认展示逐行差异，包含本次开始前和结束时的完整 UTF-8 文本或链接目标，不依赖 HEAD。先检查两版全文是否适合披露，含凭据的文件单独交付可披露的对照。文件名相对启动目录，用 / 分隔。移动同时修改时，在 JSON 的 moves 中用旧路径映射到新路径；内容完全相同的唯一配对自动识别。

用 title 标明本次范围。why、points 和 check 放在说明里，写明动机、实际行为变化、验证和未决事项。需要解释某个文件的取舍时用 files 添加旁注。返回生成的 file:/// 链接。

核对实际变更与审阅页，区分同文件并行改动；范围扩大时先记录新增范围的基线。非文本变更、权限或加载关系另列具体前后差别。只向用户交付适合披露的内容，凭据不进入文稿。交付后保留 HTML，清理临时基线。
