# Handoff: stopped on 2026-12-22, continue on 2026-12-23

The operator asked to stop for the day. No agent was started, and no upstream PR is open yet.

## Do this first

1. Read this file, then `STATE.md`, `AGENT_BRIEF.md` and `SPECS/K4.md`.
2. `git fetch upstream` once. Check `git worktree list`: every branch below has its own worktree.
3. Start **one agent per issue** for K1, K2, K3 and K5, together, with the prompts at the end of this file. The operator asked for this ("can we run parallel agent for each issue if so do it").
4. While they work, continue **K4 at Task 2** yourself.
5. When an agent reports: read its whole diff, re-run its tests, then rebase and open its PR. Agents may not open PRs.

## Where each issue stands

Worktrees are in `D:\Projects\paperclipai\.claude\worktrees\`.

| Issue, in the operator's words | State | Branch | Worktree | Next step |
| --- | --- | --- | --- | --- |
| K1 "for all new comment it is creating new branch" | **Reopened.** The cause found earlier is fixed by open PR #24188, but a second branch was never seen on unmodified code, and the operator reported it again. | `fix/task-branch-reuse-on-comments`, no commits | `task-branch-reuse` | Start its agent |
| K2 "only main task will go in review after all sub task completed" | Not started | `fix/parent-review-after-subtasks`, no commits | `parent-review-gating` | Start its agent |
| K3 comment box missing in the web view, also when a status change needs a comment | Not started. A strong lead is in its prompt. | `fix/status-change-comment-box`, no commits | `status-change-comment` | Start its agent |
| K4 "marking done some tasks without human review" | **Task 1 of 6 done,** commit `9b4c466839`, pushed | `fix/review-policy-guards-completion` | `k1-workspace-reuse` (old folder name) | Task 2: headless paths |
| K5 "priority setting is not there" | Not started | `feat/task-priority-ui`, no commits | `task-priority` | Start its agent |

The four new branches were cut from `upstream/master` at `7729c354ee` and exist only on this computer. K4 was cut from the older `6dfa6a5952`, so rebase it before its PR.

## K4 so far

An agent could close a task that needs human approval by going straight from `in_progress` to `done`. This is now refused at the final write in the task service. The new tests failed on the old code and pass now.

**Checks on commit `9b4c466839`:** ten test files, 730 tests, all passed (31 of them are the guard's own file), and the server type-check passed. Not run yet: `pnpm verify`, the UI type-check, the build and any live demo scenario. Those belong to Task 6.

Three rules changed while building it. `SPECS/K4.md` has the details and the facts needed for Tasks 2 to 5.

- Under `not_creator`, a reviewer who did not send the task for review may close it after checking it out.
- An approval ends as soon as any log entry shows the task entering or leaving a closed status.
- An agent may change a review policy only if it could close the task under that policy. Otherwise it could drop the policy and then close.

**Still open until Tasks 2 to 5 are done:** headless completion, headless status updates, native runs and the log entry for refusals. Do not call K4 fixed before that.

## Rules the operator set on 2026-12-22

- One branch and one upstream PR per issue. Nothing is committed to `main`, which stays at `93797fe7d4`.
- One parallel agent per issue.
- These five issues come first, before any other audit work.
- No windows on the desktop, no AI attribution in commits or PRs, no check-in questions during the loop.

## This computer

- 16 cores, but only 6 to 8 GB of free memory. One type-check plus two test processes used all of it. Run every heavy command through `bin/heavy.mjs`; `AGENT_BRIEF.md` shows how. Its own tests: `node --test .autonomous/bin/heavy.test.mjs`, 6 of 6.
- `--fsModuleCache` cuts a repeated test run from 26 to 12 seconds with the same tests.
- All four new worktrees are installed and the runner is built in each. Setting them up together took 88 seconds.

## Prompts for the agents

Use agent type `general-purpose`, with no model or effort override. Send all four in one message. Put this line before each prompt:

> Read `D:/Projects/paperclipai/.claude/worktrees/main/.autonomous/AGENT_BRIEF.md` first and follow it exactly. It holds the operator's words, the hard limits, the shared queue and the report format. Everything marked "lead" below was read in the code and not reproduced: check it before you rely on it.

### K1

> You own K1. Worktree `D:/Projects/paperclipai/.claude/worktrees/task-branch-reuse`, branch `fix/task-branch-reuse-on-comments`. Read `SPECS/K1.md` too.
>
> The operator reports, for the second time: "for all new comment it is creating new branch". Earlier work found one cause on Windows, where a failed run makes the task lose its workspace, and open PR #24188 fixes that. A second branch was never seen, so the operator's case may be another one. Find every way a follow-up comment ends up on a new branch, reproduce it on unmodified code, and fix what #24188 does not cover.
>
> Leads: (1) In the default shared workspace Paperclip creates no branch, so the agent picks one. Does the follow-up prompt tell it which branch the task already uses, and to stay on it? (2) A comment can make an agent create a sub-task, and each sub-task gets its own branch. (3) A comment that reopens a finished task whose workspace was archived. (4) Settings that ask for a new workspace, and a change of assignee.
>
> Accept when: three or more comments in a row, sent by API and by UI, and several at once, stay on one task branch; a new task still gets its first branch; a deleted or stale worktree recovers onto the same branch.

### K2

> You own K2. Worktree `D:/Projects/paperclipai/.claude/worktrees/parent-review-gating`, branch `fix/parent-review-after-subtasks`.
>
> The operator reports: "only main task will go in review after all sub task completed as sub tasks are creating the issue which task first will go in production". Keep sub-tasks out of the final production review. The main task enters `in_review` atomically, only after all sub-tasks, including nested ones, are finished. The order is deterministic. Handle two last sub-tasks finishing at once, a reopened sub-task, and failed, blocked and cancelled sub-tasks.
>
> Upstream candidates: #2496, #3532, #1280. Also search `"subtask" "in_review"` and `"parent" "review"`.
>
> Leads: `getWakeableParentAfterChildCompletion` in `server/src/services/issues.ts` looks only at direct children and only wakes the parent's assignee; it changes no status. `blockParentUntilDone` exists on child creation. Not checked: whether anything stops a parent from entering review while sub-tasks are open, and how existing workflows depend on sub-tasks having their own review. Do not break those: prefer the smallest rule that gives the operator what they ask for, and say how it applies to existing tasks.
>
> Another branch (`fix/review-policy-guards-completion`) adds a review policy check in `issueService.update`, right before `assertQualityReviewPolicyMutation`. Keep your logic in its own module and your call site small, so that both PRs merge.
>
> Accept when, live: three sub-tasks finish out of order and at the same time, none enters the production review before the parent, the parent enters `in_review` once, only after the last one, and reopening a sub-task puts the parent into a correct state.

### K3

> You own K3. Worktree `D:/Projects/paperclipai/.claude/worktrees/status-change-comment`, branch `fix/status-change-comment-box`.
>
> The operator reports two things: "comments are added through api only it should be added in web view from the text box" and "on change status it is showing comment is necessary but in web view it is not showing any box to do comment". Fix the second one first; it is the concrete bug. Then check every task and review view in the web UI for missing, hidden or broken commenting.
>
> Upstream candidates: #12325, #3921, #23179, #9049, #25976, #15496, and PRs #13986 and #10277.
>
> Leads: the server refuses a status change on a review stage without a comment (`server/src/services/issue-execution-policy.ts:859` and `:923`). `ui/src/components/ExecutionStageDecisionCard.tsx` already has a comment box and sends status and comment together, but `getPendingExecutionStageForUser` shows it only to the person the stage names. The normal status control (`IssueProperties.tsx`, around line 2315, and the lists and board) sends the status alone, so the person sees the error and no box.
>
> Accept when, in a real browser: a person who changes the status and needs a comment gets a box, can send both together, sees loading, validation and error states, and keeps the text after a failure; ordinary comments can be written and are still there after a reload; the API behaves as before.

### K5

> You own K5. Worktree `D:/Projects/paperclipai/.claude/worktrees/task-priority`, branch `feat/task-priority-ui`.
>
> The operator reports: "priority setting is not there". Bring priority back from end to end: set it when creating and editing a task, show it, filter and sort by it, and run the queue in a deterministic order that does not starve low priority.
>
> Upstream candidates: #11547, #15387, #11024. Read the maintainers' intent first: `ui/src/lib/ui-flags.ts:22` hides priority on purpose with `SHOW_TASK_PRIORITY_UI = false` (PAP-411), and says the data, API and filters still work. A setting that the operator can turn on may fit that intent better than a changed constant. Feature PRs that were not discussed may be closed, so link the matching issue and keep the change small.
>
> Paperclip has `critical`, `high`, `medium` and `low`; there is no `urgent`. Check how the queue orders work today before you change it.
>
> Accept when, in a real browser and through the API: tasks are created and edited with each priority, lists and board filter and sort by it, and a mixed queue runs in the documented order with every low-priority task still running.
