---
name: impeccable
description: 显式调用 Impeccable 的设计、批评、审计与润色工具；保持上游完整能力，按请求选择命令。
disable-model-invocation: true
---

# Impeccable

用户明确调用本技能时，读取 `~/.pi/upstreams/impeccable/.pi/skills/impeccable/SKILL.md`，按其请求对应的上游命令执行。脚本和引用以该上游技能目录为基准。

这是全局可用的显式入口，不自动认领前端任务。整页／大型设计的隐式协作由Folio负责。用户选择Impeccable时不叠加Folio的角色与收尾流程。

上游实现、脚本及专用角色保持原样；此入口只改变自动调用方式，不复制或改写上游设计规则。
