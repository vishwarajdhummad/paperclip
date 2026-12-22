# Progress log

Append only. Newest entry last.

## 2026-12-22, iteration 1: bootstrap

- **Item:** bootstrap (loop state, fork, Demo Company environment)
- **Upstream verdict:** not applicable. No issue or PR was searched or audited in this iteration.
- **Base:** `upstream/master` at `b412ef4716`
- **Commands and results:**
  - `node --test .autonomous/demo-seed/guards.test.mjs`: 6 of 6 passed.
  - `node --test .autonomous/demo-seed/smoke.test.mjs`: first run 6 of 7. `down` left a Postgres worker holding port 54410. The demo now runs its own cluster with `pg_ctl`; a run from an empty directory then passed 7 of 7.
  - `node --test .autonomous/demo-seed/ui.test.mjs`: 2 of 2 passed in Chrome.
  - `node .autonomous/bin/provision-worktree.mjs <worktree>`: ran twice; all 11 plugin SDK links present.
  - `pnpm exec vitest run packages/shared/src/issue-activity-identity.test.ts`: 14 of 14 passed. This only shows that the repository's test setup works here.
- **Demo Company scenario:** a task assigned to the scripted agent was picked up, produced exactly one new branch in the fixture repository with one commit, and reached `done`. Seeding twice returned the same ids and added no rows.
- **Not run:** `pnpm verify`, typecheck, build and the repository's own e2e suite. No product code changed.
- **PR:** none
- **`origin/main`:** the commit that adds this entry
- **Next item:** K1

## 2026-12-22, iteration 2: K1 (in progress)

- **Upstream verdict:** no issue reports K1's symptom. #24170 has the same root cause; open PR #24188 targets it.
- **Demo Company:** baseline measured on unmodified `53b3338254`; table in `SPECS/K1.md`. K1's second branch was not observed.
- **Automated:** `guards.test.mjs` 6 of 6. No product code changed, so no repository tests were run.
- **PR:** none. **Merged to `main`:** loop files only.
- **Next:** test PR #24188 live.

## 2026-12-22, iteration 3: K1 (covered_by_open_pr)

- **Upstream verdict:** open PR #24188 fixes the root cause. No duplicate PR opened.
- **Demo Company:** `k1.scenarios.mjs` 7 of 7 on `5bf308cfc6` plus the PR. An earlier run failed 5 of 7 because the
  checkout was given as `d:` instead of `D:`; the demo scripts now normalise the drive letter.
- **Automated:** the PR's three test files, 67 passed and 1 skipped, before and after the merge.
  `guards.test.mjs` 7 of 7, `windows.test.mjs` 1 of 1.
- **Demo fix:** the server opened console windows on the desktop. It now has one hidden console. A watcher saw no new
  window during a full scenario run.
- **Typecheck:** `pnpm --filter @paperclipai/server typecheck` passed on `main`.
- **Not run:** `pnpm verify`, build, `smoke.test.mjs`, `ui.test.mjs`.
- **PR:** none. **`origin/main`:** upstream synced to `5bf308cfc6`, then #24188 merged as `447a80a5a4`.
- **Next:** K4

## 2026-12-22: history rewritten at the operator's request

- The co-author line was removed from the 8 loop commits on `main`. Content, authors and dates are unchanged, and
  commits from upstream and from PR #24188 keep their ids. Ids cited above were updated.
- This was a one-time exception to the brief's rule against rewriting pushed history.

## 2026-12-22, iteration 4: K4 (in progress), parallel work prepared

- **Upstream verdict:** #13744 matches K4 exactly and is open; no PR addresses it.
- **K4 Task 1:** the task service refuses an agent that closes a task against its review policy. Commit `9b4c466839`, pushed. 23 of the 25 new tests failed on the old code; the other two pin what must stay allowed.
- **Checks on that commit:** ten test files, 730 tests, all passed (31 of them are the guard's own file), and the server type-check passed. Not run yet: `pnpm verify`, the UI type-check, the build and any live demo scenario. Those belong to Task 6.
- **K1 reopened:** the operator reported it again.
- **Prepared, not started:** four worktrees and branches for K1, K2, K3 and K5, the shared brief and the shared queue (`heavy.test.mjs`: 6 of 6).
- **Not run:** `pnpm verify`, UI type-check, build, any Demo Company scenario for K4.
- **PR:** none. **`main`:** unchanged at `93797fe7d4`.
- **Next:** `HANDOFF.md`.
