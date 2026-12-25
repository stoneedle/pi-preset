---
name: code-review
description: "Review a branch, PR, working changes or changes since a commit, tag or merge base. Run independent Standards and Spec reviews in parallel."
---

# 代码评审

## 固定范围

优先采用委托给出的基点、目标和文件范围。工作区评审用 `git rev-parse --verify "<base>^{commit}"` 确认基点，查看 `git diff --merge-base <base>`、`git ls-files --others --exclude-standard` 中相关新文件的正文和 `git log <base>..HEAD --oneline`。比较两个版本时用 `git diff <base>...<target>` 和相应提交范围，通过 `git show <target>:<path>` 查目标版本的规范与调用链，不混入工作区。按任务开始时的现场排除同文件中的无关修改。

缺少决定范围的基点时询问。引用无效或范围为空时直接说明，不启动评审。

## 准备独立材料

- 取用户原始需求、已确认的取舍和指定规格。缺少时按项目约定查关联 Issue、MR、分支规格和相关对话，仍有缺口再问用户。区分明确没有规格与材料暂时不可访问。
- 按改动涉及的模块查找项目规范，包括适用的 AGENTS.md、CODING_STANDARDS.md、CONTRIBUTING.md 和它们指向的专项规则。
- 两轴各用新的只读上下文，并行工作。双方都收到变更范围、可复现的比较方法、提交列表和原始需求依据。不要把实现者自评或另一轴结论作为交接前提。向 Standards 提供本技能下三份正文的绝对路径及项目规范入口；派发前确认材料可读。

## Standards · 工程质量

要求评审者完整读取并应用以下正文及适用的项目规范。无项目规范也执行全局评审。

1. [减法审查](references/subtractive-review.md)：逐项判断新增责任是否成立。
2. [工程判断](references/engineering-principles.md)：先对照同类路径和已有扩展点审查一致性，再审查设计的正确性、职责、成本与可验证性。
3. [代码味道](references/code-smells.md)：沿线索调查结构问题，对照项目约定确认具体实现。

涉及新增或改道的行为，结论简述实际对照的入口和分流依据。找不到或无法验证先例时标明查证范围。

每项发现给出位置、依据、实际影响和最简单的处理方式。区分明确违约和判断建议，引用相关规范或代码证据。机械问题复用已有检查的实际结果。

## Spec · 需求符合性

对照每项原始要求追到用户可观察的结果。检查遗漏、部分实现、越界行为，以及形式符合但结果不对的实现。每项发现引用对应要求与代码位置。这里的规格是本次任务的依据，不是评审技能自身的维护规格。

没有规格时仅运行 Standards，明确注明 Spec 未评；缺部分依据时说明哪些结论受限。

## 汇总

分别以 Standards、Spec 报告结果，保留各轴的证据、判断和未核实范围。缺少必要性审查或适用的路径对照时让原评审者补齐；发现漏项时复查同一前提影响的全部路径。以各轴发现数量和最重要的问题收尾，两轴结论互不抵消。
