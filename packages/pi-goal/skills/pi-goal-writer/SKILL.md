---
name: pi-goal-writer
description: Draft or review a long-running Pi goal with executable outcomes, verification, boundaries, batch closure and a genuine blocked-stop condition.
---

# Pi Goal Writer

Write a completion contract that survives continuation and compaction. Read the originating request and relevant live artifacts before drafting; distinguish user decisions from historical observations. A draft or review does not authorize starting or replacing a goal.

## Contract

Include:

- **Outcome:** actual deliverables and observable completion conditions, not effort or record counts.
- **Verification:** the real artifacts, interactions and targeted checks needed to establish correctness. Reuse established evidence while its relevant dependencies remain unchanged; repeat only affected checks.
- **Constraints and boundaries:** preserve the user's scope, quality requirements, permissions and forbidden approaches. Do not decide business trade-offs or acceptance tolerances without authorization.
- **Batch:** one class or finite set of related outputs with a checkable end condition. Complete its implementation or repairs continuously, then verify and report the batch outcome once, using an existing result entry if available or the reply otherwise. Immediate diagnostic checks remain available to guide repairs.
- **Iteration:** use failures to choose and execute the next repair, without requiring a separate report, checklist or evidence bundle for each failure or version. Raw tool logs need no manual duplication. Preserve only the minimal identity and response state needed to avoid repeating an uncertain write.
- **Stop:** at completion, retain effective outcomes, reusable conclusions and remaining work. At a genuine blocker, continue unaffected work first; when no useful authorized path remains, pause with a reproducible failure, established boundary and the input or decision that unlocks progress. Do not require exhaustive theoretical attempts or label a blocked goal successful.

Use existing ledgers and result entries when the task has them; otherwise report directly without inventing one. Current state replaces obsolete state rather than accumulating a chronological work log. Do not build tracking or verification infrastructure unless it is itself part of the requested outcome or closes a demonstrated recurring correctness gap.

## Delivery

Return one pasteable `/goal <contract>` with no invented budget. Ask only about unknown decisions that materially change the contract. When the user requests a draft only, deliver it without calling `create_goal`.

Example:

```text
/goal Fix the affected checkout failures while preserving the public checkout contract. Work through the finite failing scenarios as one batch; diagnose and repair each using existing logs, then verify the affected user flows and shared consumers. Reuse valid unaffected results and report the outcome at batch close, updating an existing issue only if there is one. Complete only when those scenarios work with the intended behavior. If an external dependency or missing product decision prevents further authorized progress, finish unaffected repairs and pause with the minimal reproduction and unlock condition.
```
