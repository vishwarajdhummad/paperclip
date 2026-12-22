# Loop state

- **current_phase:** `phase_1_known_issues`
- **iteration_count:** 3
- **active_item:** none. Next is K4: start with section 3 of the brief. The provisioned worktree `.claude/worktrees/k1-workspace-reuse` has no changes and can be reused for it.
- **last_merged:** K1, upstream PR #24188, as `447a80a5a4`
- **counters:** todo 4, in_progress 0, merged 0, covered_by_open_pr 1, resolved_upstream 0, blocked 0

## Repository

- **upstream_default_branch:** `master`
- **`upstream`:** `paperclipai/paperclip`, fetch only. Its push URL is set to an invalid address on purpose.
- **`origin`:** the authenticated fork. It was created with the default branch only.
- **`main`** is checked out in the worktree `.claude/worktrees/main`, relative to the primary checkout. The primary checkout stays on `master`: the operator runs a dev server from it, and switching its branch would restart that server.
- **Topic branches** each get a worktree:
  `git worktree add --no-track -b fix/<slug> .claude/worktrees/<slug> upstream/master`, then
  `node .autonomous/bin/provision-worktree.mjs .claude/worktrees/<slug>`.

## Working rules decided so far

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
