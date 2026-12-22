# Bootstrap: loop state and the Demo Company environment

Status: self-approved under section 8 of the loop brief (2026-12-22).

## Intent

Every later item has to be reproduced and verified against a real Paperclip
server, with real git branches and real database rows, without touching the
operator's own instances. This spec covers that environment, the worktree setup
it depends on, and the state files that let an iteration resume.

## Constraints found on this machine

- `~/.paperclip/instances/default` is the operator's real instance. A second,
  development instance is running from the primary checkout on ports 3100, 13100
  and 54329. Neither may be read, migrated, restarted or stopped.
- `PAPERCLIP_HOME` does not isolate everything:
  `server/src/services/plugin-local-folders.ts:595` and
  `packages/adapter-utils/src/acpx-engine/execute.ts:1383` use `os.homedir()`.
  The demo server therefore gets its own `HOME` and `USERPROFILE` as well.
- Stopping the server on Windows can orphan its embedded Postgres, even through
  `startServer()`'s own `shutdown()`. The demo therefore runs its own cluster with
  the bundled `pg_ctl` and gives the server a connection string.
- `scripts/link-plugin-dev-sdk.mjs:96` needs symlink rights that this machine
  does not grant, so `pnpm install` exits 1 after installing everything.
- Memory is limited. Run one heavy step at a time.

## Approaches

1. `paperclipai test-drive` or `worktree init`. Needs a provider key or writes to
   `~/.paperclip-worktrees`, and has no scripted agents. Rejected.
2. Only the Playwright e2e harness. Its database is thrown away after each run, so
   there is nothing to inspect between steps. Rejected as the main environment.
3. **Chosen:** a thin wrapper around the checkout's own `startServer()`, seeded
   through the public API, with a scripted `process` agent. This is the pattern in
   `tests/e2e/workspace-base-ref`, made persistent and resettable.

## Design

- State lives in `<checkout>/tmp/demo/`, which git ignores. Each checkout has its
  own database, so a topic branch's migrations never leak into another's.
- `demo.mjs up | seed | status | sql | down | reset`, each with an optional
  `--checkout <path>` that selects whose server code runs.
- `seed` creates what is missing and leaves the rest alone. `reset` wipes the demo
  directory and seeds again.
- The server stops itself after 60 minutes, so a dead session cannot leave it behind.
- The human reviewer is `local-board`, the user that `local_trusted` mode assigns to
  every request without an agent token. It is the only human in that mode.
- Paperclip has no `urgent` priority. The brief's `urgent` maps to `critical`.

## Plan

**Files**

| File (under `.autonomous/`) | Responsibility |
| --- | --- |
| `demo-seed/lib.mjs` | paths, safety guards, API, SQL and git helpers |
| `demo-seed/server.mjs` | runs one checkout's server and stops it cleanly |
| `demo-seed/database.mjs` | the demo's own Postgres cluster |
| `demo-seed/demo.mjs` | command line |
| `demo-seed/seed.mjs` | the Demo Company dataset |
| `demo-seed/worker.mjs` | the scripted agent |
| `demo-seed/guards.test.mjs` | safety guards, no server needed |
| `demo-seed/smoke.test.mjs` | the whole environment against a live server |
| `demo-seed/ui.test.mjs` | the board renders the seeded data in a browser |
| `bin/provision-worktree.mjs` | dependencies, SDK links and SDK build for a worktree |

**Test matrix**

| Behaviour | Test |
| --- | --- |
| Refuses the operator's ports and any path outside `<checkout>/tmp/demo` | guards |
| Never deletes a directory it did not create | guards |
| Passes no provider keys, tokens or `PAPERCLIP_*` values to the server | guards |
| Boots, reports healthy, keeps its data inside the demo directory | smoke |
| Seeds every status and priority, a nested tree, comments and review policies | smoke |
| Seeding twice returns the same ids and adds nothing | smoke |
| An agent run creates one real branch and worktree in the fixture repository | smoke |
| `down` leaves no process, listener or lock file | smoke |
| The board shows the seeded tasks | ui |

**Rollback:** delete `tmp/demo/`. Nothing outside it is written.

## Verification log

See `PROGRESS_LOG.md`, iteration 1.
