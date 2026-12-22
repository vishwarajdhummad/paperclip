# Loop state

- **current_phase:** `phase_1_known_issues`
- **Resume from `HANDOFF.md`.** It was written on 2026-12-22 for the next day.
- **iteration_count:** 4, unfinished
- **active_item:** K4, `in_progress`, Task 1 of 6 done. Branch `fix/review-policy-guards-completion` in the worktree `.claude/worktrees/k1-workspace-reuse` (the folder keeps its old name). Spec and plan: `SPECS/K4.md`.
- **ready to start in parallel:** K1, K2, K3 and K5, each with its own branch and worktree. No agent has been started.
- **last_merged:** K1, upstream PR #24188, as `447a80a5a4`
- **counters:** todo 6 (K1, K2, K3, K5, K4b, K4c), in_progress 1, pr_open 0, covered_by_open_pr 0, resolved_upstream 0, blocked 0

## Repository

- **upstream_default_branch:** `master`
- **`upstream`:** `paperclipai/paperclip`, fetch only. Its push URL is set to an invalid address on purpose.
- **`origin`:** the authenticated fork. It was created with the default branch only.
- **`main`** gets no new commits or merges since 2026-12-22, on the operator's instruction. It stays at `93797fe7d4`.
- **`chore/autonomous-loop`** holds `.autonomous/`: state, specs and demo scripts. It is checked out in `.claude/worktrees/main`; only the folder name still says `main`. The primary checkout stays on `master`: the operator runs a dev server from it, and switching its branch would restart that server.
- **Topic branches** each get a worktree:
  `git worktree add --no-track -b fix/<slug> .claude/worktrees/<slug> upstream/master`, then
  `node .autonomous/bin/provision-worktree.mjs .claude/worktrees/<slug>`.

## Working rules decided so far

- **One branch and one upstream PR per issue.** The operator decided this on 2026-12-22: no work is committed to `main`. This replaces the brief's step of merging finished branches into it. A branch that needs an unmerged one is cut from that branch, and its PR says so.
- **`pr_open` counts as finished** for moving on: our upstream PR is open and its checks pass. This is the loop's reading of the instruction above, because nothing reaches `merged` through `main` any more.
- **One parallel agent per issue,** on the operator's request of 2026-12-22. Agents follow `AGENT_BRIEF.md`; the coordinator reviews every branch and opens the PRs.
- **Heavy commands** (tests, type-checks, builds, demo servers) run through `bin/heavy.mjs`. Without it, three processes used up all memory.
- **Commit email:** the git config address is a regular one and the fork is public. Commit with the account's GitHub noreply address instead:
  `git -c user.email="$(gh api user -q '"\(.id)+\(.login)@users.noreply.github.com"')" commit`
- **No AI attribution** in commits or PR footers: no `Co-Authored-By` line and no "Generated with" line. The operator
  decided this on 2026-12-22. The PR template's required "Model Used" section is still filled in truthfully.
- **Branch names:** `CONTRIBUTING.md` bans internal ticket ids in branch names, so branches that become upstream PRs drop the `k1-` style prefix.
- **Upstream PRs** must fill in every section of the PR template, contain no code comments, and not push a source file past 1,000 lines. Feature PRs that were not discussed first may be closed, which matters for K3 and K5.
- **Never open windows** on the operator's desktop. Start background programs through `demo-seed/launch.mjs`, not with `detached: true` alone.
- **Never touch** the operator's instances: ports 3100, 13100 and 54329, and `~/.paperclip`.

## Stack

- TypeScript in a pnpm 9.15.4 workspace, Node 24.11 or later. Express API, React and Vite UI, Drizzle on Postgres (embedded in development), a Rust runner.
- **Test:** `pnpm verify --base upstream/master` selects affected Vitest files. One file: `pnpm exec vitest run <path>`. Browser: `pnpm test:e2e`.
- **Typecheck:** `pnpm --filter <package> typecheck`, or `pnpm -r typecheck`.
- **Lint:** there is no root lint script. The closest checks are `pnpm check:token-gates` and `pnpm check:module-boundaries`.
- **Build:** `pnpm build`. **Dev:** `pnpm dev --data-dir ./tmp/paperclip-dev`.
- `scripts/agent-preflight.mjs` does not work on Windows here. Use `provision-worktree.mjs`.

## Demo environment

- **demo_env_status:** ready. See `demo-seed/README.md` for commands and `PROGRESS_LOG.md` for the last results.
- Loading the server's modules takes 60 to 70 seconds on this machine. Node's compile cache did not help (72 s without it, 61 to 67 s with it).

## Superpowers skills available (plugin 7.1.0)

`superpowers:brainstorming`, `superpowers:diagnosing-superpowers`, `superpowers:dispatching-parallel-agents`,
`superpowers:executing-plans`, `superpowers:finishing-a-development-branch`, `superpowers:receiving-code-review`,
`superpowers:requesting-code-review`, `superpowers:subagent-driven-development`, `superpowers:systematic-debugging`,
`superpowers:test-driven-development`, `superpowers:using-git-worktrees`, `superpowers:using-superpowers`,
`superpowers:verification-before-completion`, `superpowers:writing-plans`, `superpowers:writing-skills`

Every stage in section 1 of the brief has a matching skill, so none has to be done by hand.
