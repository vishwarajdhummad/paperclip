# Backlog

Statuses: `todo`, `in_progress`, `pr_open`, `merged`, `covered_by_open_pr`, `resolved_upstream`, `blocked`.
Phase 1 runs in parallel, one agent per issue, since 2026-12-22 on the operator's request. See `HANDOFF.md`.

Candidate numbers come from the loop brief. Only K1's have been read.
Run section 3 of the brief for an item before designing it.

| ID | Phase | Type | Priority | Status | Upstream issue(s) | Audited open PR(s) | Raised PR URL | Branch | Retries | Summary and acceptance criteria | Verification evidence |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| K1 | 1 | bug | P0 | todo | No exact match. Nearest: #20469, #10497, #16638 (see `SPECS/K1.md`) | #24188 fixes one cause; verified live. #20490, #24240, #26416, #11914 read in summary only | - | `fix/task-branch-reuse-on-comments` | 0 | **Reopened on 2026-12-22:** the operator reported it again, and a second branch was never seen on unmodified code. A new branch is created for every comment. Follow-up comments reuse the task's branch and worktree; a fresh task still gets its first branch; concurrent comments and stale or deleted worktrees are handled. | #24188 merged into `main` as `447a80a5a4`. 7 of 7 live scenarios, 67 unit tests. See `SPECS/K1.md`. |
| K4 | 1 | bug / safety | P0 | in_progress | #13744 (exact match, open) | No PR addresses it. #25035, #15811, #21750 and #18603 read; see `SPECS/K4.md` | - | `fix/review-policy-guards-completion` | 0 | Agents set `done` without the review the task's `reviewPolicy` requires. One guard at every final write; refusals are logged. | Task 1 of 6: `9b4c466839`. See `HANDOFF.md`. |
| K4b | 1 | feature | P1 | todo | to be searched | none yet | - | - | 0 | Company default for the review policy, and a UI control for it. No UI file uses `reviewPolicy` today. Depends on K4. | - |
| K4c | 1 | bug / safety | P1 | todo | to be searched | none yet | - | - | 0 | Headless completion skips configured review stages (`executionPolicy.stages`). Found by reading the code during K4; not reproduced yet. | - |
| K2 | 1 | bug / workflow | P0 | todo | Candidates: #2496, #3532, #1280 | none yet | - | `fix/parent-review-after-subtasks` | 0 | Sub-tasks enter review ahead of the parent. The parent enters `in_review` atomically, only after all descendants finish; reopened, failed and cancelled sub-tasks are handled. Depends on K4's guard. | - |
| K3 | 1 | gap / feature | P1 | todo | Candidates: #12325, #3921, #23179, #9049 | none yet | - | `fix/status-change-comment-box` | 0 | Commenting gaps in the UI, including review-stage comments. View, write and submit with loading, validation and error states. Depends on K1 and K4. | - |
| K5 | 1 | feature | P1 | todo | Candidates: #11547, #15387, #11024 | none yet | - | `feat/task-priority-ui` | 0 | Priority cannot be set in the UI. Operator-configurable controls, filtering, sorting and a queue order that does not starve lower bands. | - |

## Starting points found during bootstrap

Read from the code at `b412ef4716`; line numbers will drift.

- **K1:** `realizeExecutionWorkspace` in `server/src/services/workspace-runtime.ts:3496` creates task branches and worktrees.
- **K4:** `ISSUE_REVIEW_POLICIES` (`anyone`, `not_creator`, `human_only`) already exists at `packages/shared/src/constants.ts:227`, next to `executionPolicy.stages`. Find out why these do not cover the reported cases before adding a guard.
- **K4:** in `local_trusted` mode, any request without an agent token acts as the human `local-board` (`server/src/middleware/auth.ts:352`). Decide whether that counts as a bypass.
- **K2:** child creation accepts `blockParentUntilDone` (`packages/shared/src/validators/issue.ts:1061`). Agents may create only one level of children; board users have no limit.
- **K5:** the priority UI is hidden on purpose by `SHOW_TASK_PRIORITY_UI = false` (`ui/src/lib/ui-flags.ts:22`). Data, API and filters are intact.

## Phase 2 leads

Seen while building the demo. Not yet searched upstream, so they have no ids.

- **Stopping the server on Windows can orphan a Postgres worker that keeps the port.** Observed once: the postmaster was gone but its `io_worker` child still held the listening socket and `postmaster.pid` remained. `embedded-postgres` stops with `taskkill /f /t`, called from `server/src/embedded-postgres-supervisor.ts:89`.
- **`pnpm install` exits 1 on Windows without symlink rights.** `scripts/link-plugin-dev-sdk.mjs:96` creates a `dir` symlink where a junction would work. It also deletes an existing junction before failing. Reproduced on every install.
