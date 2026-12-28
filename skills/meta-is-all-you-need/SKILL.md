---
name: meta-is-all-you-need
description: "Use when designing, changing, reviewing or diagnosing persistent agent instructions, skills, tools or workflows, including project docs used as rules."
---

# 维护 Agent 环境

先看要改变的结果。业务任务中发现环境问题，说明它怎样影响当前工作即可。要改变后续 Agent 的做法，或查明环境为什么使它这样做，再进入维护流程。

## 按当前决定选路

- **修一处已知问题**（路径、命令、接线、表述与约定不符）：从宿主或项目入口定位生效来源，按下方流程核对和验证。
- **决定以后怎样做**：读[维护原则](references/principles.md)，按遇到的取舍选读案例。系统梳理元环境时，沿其中三篇文章通读实践来由。
- **从会话复盘**：按[复盘方法](references/retro.md)追溯现场，交付证据和候选改动。用户选定方案后再实施。

## 维护流程

1. 对照用户当前决定和实际入口。维护已有技能先读包内 `SPEC.md`，再看运行者读到什么。缺规格时查清来源和维护归属；新建或明确接管的技能把规格放在 `SKILL.md` 旁。
2. 实际改文件前，按[差异审阅](references/review.md)记录工作区基线。用户指定预审时先给对照；扩大范围或增加权限先确认。
3. 从使用者的入口重走受影响的任务，再看一个应保持原状的相邻任务。用同一基线生成离线 HTML，交付差异、行为变化和验证范围。
