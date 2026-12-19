---
name: implement
description: "Implement agreed work from the conversation, a spec or tickets, then review and verify it."
disable-model-invocation: true
---

Implement the work agreed in the conversation, spec or tickets. Record the starting commit and any pre-existing changes for review.

If the user passes a ticket reference, fetch it (and its spec, if any) from the issue tracker and state its title before starting. If the reference is ambiguous, ask.

For UI work, inspect the closest existing screen, its actions and native component behavior. Try it in the running product where possible. Preserve applicable patterns and existing capabilities unless the task calls for a change.

Use "tdd" where appropriate. Choose testing seams independently.

Choose checks based on the affected behavior and regression risk. Run the project's required checks and verify the final result through its actual use paths.

Once done, commit your work to the current branch.

Run "code-review" from the starting commit. If the conversation defines the requirements, pass them directly as the review spec. Give both reviewers the exact changes made for this task, excluding pre-existing and unrelated changes even within shared files.

For user-facing changes, also use the "ex-review" skill. Apply its criteria for implementation work and run the independent experience review in parallel with code review when applicable.

Wait for all reviews, fix confirmed issues, verify the result and commit fixes on top.
