# Native playback ticket progression

The owner authorized automatic continuation and fresh implementation threads on 2026-11-28. The sequence is #24, #25, #26, #63, then #57. GitHub #57 owns the current order and native issue dependencies.

1. Continue the active ticket through implementation and criterion-specific verification. Use its real user-facing playback surface and preserve required owner listening decisions.
2. After review, integration and all ticket criteria pass, close the ticket with evidence and read back its state. Refresh the ticket snapshot and run the ticket-execution boundary checker.
3. Release GPU/browser ownership and submit the verified completion receipt through the native workflow procedure below. Complete the ticket goal, finish the turn and stop editing after successful submission.
4. The native workflow independently verifies the receipt and prior writer's actual idle state before launching the next sole owner in a fresh worktree from freshly fetched origin/main. The prior writer does not launch or follow the successor.

A design thread can hand an unfinished ticket back to a fresh implementation thread bound to the existing worktree. Include all unpublished commits and dirty document paths. The prior writer stops before the new writer edits.

## Native runtime and sole launcher

Owner rule added 2026-11-28: open a fresh T3 thread when the current thread exceeds 250,000 tokens. Continue the same unfinished ticket in its existing worktree, preserving every unpublished commit and user edit. This is a context rollover, not ticket closure or authorization to skip gates. Check usage during sustained work and prepare the handoff before another long phase.

For #24's first rollover, the previous version 2 run `fbc5e43bd2e53aea753c14557ad6a632` was still waiting and received no receipt. It was cancelled solely to replace its pinned owner. The same unchanged version 2 definition now runs as `794edae25fd145f78fec49b06789f6af`, bound to the fresh #24 owner below. No successor issue was launched. Do not signal or resume either cancelled prior run.

If another rollover is needed while a specialized workflow is waiting for the current owner, create the new thread idle in the same worktree first. Read the native run before changing ownership. Replace only that waiting run, using the unchanged definition and the new owner's actual thread ID; keep exactly one active queue run. Update this document and the handoff with its actual run ID/key before starting the new writer. Never use a false completion receipt to transfer ownership. Verify the new sole owner's acknowledgment, then stop the older writer. If a receipt is already submitted or the sequence has advanced, inspect the real workflow boundary instead of resetting it.

T3 Workflows is enabled on DESKTOP-Q20UUVD. Workflow `beatsmaxxer-playback`, version 2, concurrency 1, owns run `794edae25fd145f78fec49b06789f6af`, with deduplication key `playback-24-25-26-63-57-20261128-v2-context2`. It is waiting at `issue-24-complete` for the existing #24 owner, T3 thread `mcp:launch:250d41d4ddbce07ac0c1aab4a07c3c0363bc1059646b5739e88473811cbea9e2`, in `C:/Users/Gordo/.t3/worktrees/beatsmaxxer-pro/t3-a70cffb5-fd6ee0294777458f`.

The native workflow is the sole successor launcher. This replaces the earlier agent-launched handoff instructions: do not also call `t3_thread_launch`, start a second workflow run, or launch successors from the old Cursor hook. The saved `.cursor/hooks.json` stop hook is not a T3 completion trigger. #76 and shader auditions remain deferred.

Canonical definition: [proxmox-home workflow](C:/Users/Gordo/Documents/Github/proxmox-home/infra/t3/workflows/beatsmaxxer-playback.ts). Installed identical copy: [desktop workflow](C:/Users/Gordo/.t3/workflows/beatsmaxxer-playback.ts). Operational source: [Windows GPU access](C:/Users/Gordo/Documents/Github/proxmox-home/docs/windows-gpu-access.md), section “T3 playback progression — November 28, 2026”. Keep version 2 registered while this run is unfinished. Version 1's run was cancelled for setup replacement without a completion signal or successor launch; all signal/cancel operations target version 2's run above. Version 2 uses asynchronous child processes for same-server CLI checks.

## Existing #24 owner's goal and receipt

Maintain a goal scoped to finishing #24 and releasing ownership. Preserve user edits, unrelated `opencode.json`, and the unsent UI draft. Retain resident-aware browser QA, export picture-timing correction/verification, final native/soak checks, current-head review/integration, every original criterion, closure read-backs and actual owner listening approval before the PR gate. A goal does not supply that approval.

The active harness goal remains scoped to #24. Its original objective text names the cancelled version 1 run; the available goal API supports status updates but cannot edit an active objective. This run-reference correction governs execution: finish #24, release hardware, signal only version 2 run `794edae25fd145f78fec49b06789f6af`, then complete the goal and stop this writer. Do not complete/recreate the unfinished goal merely to change its wording.

After legitimate completion, refresh the full selected-ticket snapshot including real native blockers, record exact criterion evidence in the boundary plan, and pass the ticket-execution checker. The snapshot must be less than ten minutes old at handoff. Boundary paths must be absolute, exist inside this owning worktree, and reflect real tracker state.

Prepare the definition's Receipt JSON: `issue` (24), `threadId` (actual T3 owner above), `commit` (full 40-character SHA on origin/main), `trackerReceipt` (GitHub #24 evidence-comment URL), `boundaryPlan`, `boundarySnapshot`, `evidence` (nonempty string), `ownerListeningApproved` and `hardwareReleased` (booleans). The harness goal identifier is separate from the T3 thread identifier. Set approval true only after actual approval and hardware release true only after releasing GPU/browser ownership. Never signal unfinished work.

Use the direct executable and a structured JSON argument; the `.cmd` wrapper loses JSON quotes. For a verified receipt saved inside this worktree:

```powershell
$receiptPlayback = Get-Content -Raw 'C:/absolute/owning-worktree/receipt.json'
& 'C:/Users/Gordo/.t3/runtime/versions/0.1.13/t3.exe' workflow signal $receiptPlayback --run 794edae25fd145f78fec49b06789f6af --wait issue-24-complete
```

After successful signaling, complete the #24 goal, finish the current turn and stop editing. The workflow waits for actual idle state with no pending requests, then independently checks closure, ownership acknowledgment, boundary validation and merged ancestry before launching #25. It alone launches #25, #26, #63 and #57 as sequential agent/worktree steps using project defaults. Successors create ticket-scoped goals and return the same Receipt schema through their agent step; they do not send the #24 signal or launch another writer.

## Stops and verification limits

On explicit owner STOP, cancel the native run as well as stopping the owning goal. The goal API exposes `paused`, not `cancelled`; record the stop using `update_goal(status: "paused")` without claiming completion. Cancel the run with:

```powershell
& 'C:/Users/Gordo/.t3/runtime/versions/0.1.13/t3.exe' workflow cancel 794edae25fd145f78fec49b06789f6af --reason 'Owner stopped playback progression'
```

A pending product/listening decision holds the current ticket without a completion receipt. If verification pauses, inspect and correct real evidence before resuming the existing run. Preserve gates; do not reset state or create competing runs. Cancellation requires a newly authorized plan before a replacement run.

The version 2 read-only probe `653658c26e91ecdf7fdd7e9298a28fcb` verifies durable wait/signal, live GitHub reading and real T3 thread-state RPC calls. Production is waiting at #24. Actual #24 → #25 closure and agent launch remain untested until legitimate completion; no fake receipt or listening approval may test that boundary.

An explicit user stop or a pending owner product/listening decision holds the sequence at the current ticket. Completion of this sequence ends automatic continuation.
