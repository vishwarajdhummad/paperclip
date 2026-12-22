# Demo Company environment

A real Paperclip server with synthetic data, for reproducing bugs and checking
fixes. It never touches another Paperclip instance and makes no model calls.
Everything it writes is in `<checkout>/tmp/demo/`, which git ignores.

```sh
node .autonomous/bin/provision-worktree.mjs <worktree>          # once per new worktree
node .autonomous/demo-seed/demo.mjs reset --checkout <worktree> # wipe, start and seed
node .autonomous/demo-seed/demo.mjs status --checkout <worktree>
node .autonomous/demo-seed/demo.mjs sql "select identifier, status from issues" --checkout <worktree>
node .autonomous/demo-seed/demo.mjs down --checkout <worktree>
```

`--checkout` selects whose server code runs; the default is the checkout that holds
these scripts. `up` starts without wiping, and `seed` adds only what is missing.
Add `--ui dev` to serve the board. The server stops itself after 60 minutes;
`--minutes <n>` changes that. Starting takes a little over a minute.

## Tests

```sh
node --test .autonomous/demo-seed/guards.test.mjs   # safety guards, under a second
node --test .autonomous/demo-seed/windows.test.mjs  # opens no windows on Windows
node --test .autonomous/demo-seed/smoke.test.mjs    # live server and a real agent run
node --test .autonomous/demo-seed/ui.test.mjs       # the board in Chrome
```

Set `DEMO_CHECKOUT` to test another worktree. Run the last two one at a time: they
share ports 3310 and 54410 and need about 2 GB of memory.

## Data

- **Company:** Demo QA Labs, with one project bound to a local bare git repository.
- **People:** `local-board` is the human reviewer. Demo Builder and Demo Tester are
  scripted agents (`worker.mjs`).
- **Tasks:** every status and priority, a parent with three sub-tasks and one nested
  task, a task with comments, and one that needs human review. Paperclip has no
  `urgent` priority, so the brief's `urgent` is `critical`.

To make an agent act, create a task assigned to it. Each run commits one line on the
task's branch and reports the branch in a comment. `demo-finish: done` in the
description also makes it set that status.
