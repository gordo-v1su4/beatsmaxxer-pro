# Automatic playback ticket progression

The owner authorized automatic continuation and fresh implementation threads on 2026-11-28. The sequence is #24, #25, #26, #63, then #57. GitHub #57 owns the current order and native issue dependencies.

1. Continue the active ticket through implementation and criterion-specific verification. Use its real user-facing playback surface and preserve required owner listening decisions.
2. After review, integration and all ticket criteria pass, close the ticket with evidence and read back its state. Refresh the ticket snapshot and run the ticket-execution boundary checker.
3. Launch the next approved, unblocked ticket with T3 `t3_thread_launch`. Use a fresh worktree based on freshly fetched main. Include the live issue, verified base, design decisions, artifacts, outstanding criteria and hardware ownership in the first message.
4. Read the launched thread and verify it acknowledged sole ownership and began its first check. Record its returned link in the handoff. Release the prior thread's GPU/browser session and stop the prior writer.

A design thread can hand an unfinished ticket back to a fresh implementation thread bound to the existing worktree. Include all unpublished commits and dirty document paths. The prior writer stops before the new writer edits.

The project stop hook at `.cursor/hooks/playback-continuation.mjs` requests a continuation in hosts that support `.cursor/hooks.json`. It checks live GitHub issue states and emits a follow-up after a completed turn. T3 Codex uses the explicit thread handoff above because its available tools expose thread launch and read operations without a completion-hook registration API. A saved Cursor hook alone does not verify a T3 handoff.

An explicit user stop or a pending owner product/listening decision holds the sequence at the current ticket. Completion of this sequence ends automatic continuation.
