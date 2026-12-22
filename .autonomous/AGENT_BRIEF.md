# Brief for an agent that owns one issue

You own **one** issue of Paperclip (`paperclipai/paperclip`), from research to a
pushed branch. Other agents work on other issues at the same time, on the same
computer. The coordinator started you, reviews your branch and opens the PR.

Work on your own to the end. Do not ask questions. When something is unclear,
choose what fits the operator's words below best, and say so in your report.

## The operator's list, in their words

- for all new comment it is creating new branch *(K1)*
- only main task will go in review after all sub task completed as sub tasks are creating the issue which task first will go in production *(K2)*
- comments are added through api only it should be added in web view from the text box *(K3)*
- on change status it is showing comment is necessary but in web view it is not showing any box to do comment *(K3)*
- paperclip is marking done some tasks without human review *(K4)*
- priority setting is not there *(K5)*

## Hard limits

1. **Stay in your own worktree.** Read other checkouts if it helps, but change nothing there. The two exceptions are the files named under "Where notes go". Never switch the branch of any checkout.
2. **Never touch the operator's own Paperclip:** ports 3100, 13100 and 54329, and the folder `~/.paperclip`. Do not read their data either.
3. **Git:** commit only on your branch and push only that branch, with `git push origin <branch>`. Never push to `upstream` or to `main`. No force-push, no `git stash` (all worktrees share it), no `git fetch` (the coordinator does it).
4. **GitHub is read-only for you.** Do not open pull requests, comment, react or label.
5. **Commit identity:** `git -c user.email="$(gh api user -q '"\(.id)+\(.login)@users.noreply.github.com"')" commit -m "..."`. The configured address is private and the fork is public. Never put a personal name or address in a request, file or message.
6. **No AI attribution** in commits: no `Co-Authored-By` line and no "Generated with" line.
7. **No windows on the operator's desktop.** Browsers run headless. Background programs start through `.autonomous/demo-seed/launch.mjs`, which the demo scripts already use.
8. **Stop only what you started,** by its process id or its own stop command. Leave nothing running at the end.
9. **Never** delete, skip or weaken a failing test to make it pass, and never report a result you did not see.
10. **Do not start other agents.**

## What belongs on your branch

The branch becomes an upstream PR, so it holds only the change and its tests.

- No `.autonomous/` files, demo scripts, logs or unrelated edits.
- **No code comments in the diff,** and no internal ids such as `K2`.
- A source file under 1,000 lines must not grow past 1,000.
- Follow `AGENTS.md`, `CONTRIBUTING.md` and the headers in `rules/*.mdc` that cover your files. Anything under `ui/` follows `DESIGN.md`: tokens only, and existing components first.
- Text that agents or people read uses plain words. Raw ids and internal codes go in separate fields (upstream PR #21081).
- Add tests to the existing test file of the module when there is one. No sleeps over one second.

## How to work

Use the matching Superpowers skill at each stage; you have the Skill tool.

1. **Research.** Search open and closed upstream issues, and open PRs. Read the matching ones in full. For a PR, read the diff and judge whether it fixes the root cause in every path, handles races, has real tests, and still applies. A PR that solves everything means no duplicate: verify it, write that down, and stop there.
2. **Reproduce** on your unmodified worktree. A failing automated test is best. If you cannot reproduce it, say what you tried.
3. **Spec and plan** in one short document (see "Where notes go"): root cause with file and line, upstream audit, what changes, what stays the same, edge cases, test list.
4. **Tests first.** Watch each one fail for the right reason, then write the smallest change that passes.
5. **Verify:** affected test files, type-checks of the packages you changed, then a live run on the Demo Company.
6. **Review your own diff** (`git diff upstream/master...HEAD`) as a strict maintainer would: races, company boundaries, permissions, missed paths, needless code.
7. **Commit in small steps and push after each finished step.**

Stop after three real attempts at the same failure and report it as blocked, with the evidence.

## Heavy commands go through the queue

Memory is short. Run tests, type-checks, builds and demo servers only like this, from your worktree:

```sh
H=D:/Projects/paperclipai/.claude/worktrees/main/.autonomous/bin/heavy.mjs
node $H "tests::pnpm exec vitest run --fsModuleCache path/a.test.ts path/b.test.ts"
node $H "types@4::pnpm --filter @paperclipai/server exec node scripts/typecheck-layers.mjs"
node $H "server::pnpm exec vitest run --fsModuleCache server/src/x.test.ts" "ui::pnpm exec vitest run --fsModuleCache ui/src/y.test.tsx"
```

- It waits for free memory, runs independent jobs side by side, and prints only totals and failures. The full log path is shown on failure.
- `@4` is the memory in GB (default 2). Commands run in cmd.exe, so chain with `&&`.
- Split slow work into independent jobs and pass them together. Never drop a check to save time.
- A command can wait for its turn. Use the maximum tool timeout, or run it in the background and wait for the notice.
- Your worktree is already installed and the runner is built.

## Demo Company

A real server with synthetic data. Read `.autonomous/demo-seed/README.md` in the coordinator's worktree first; `k1.scenarios.mjs` and `ui.test.mjs` there are examples for API and browser checks.

Only one demo server may run at a time. Write one script that starts the server, checks, and always stops it (`try`/`finally`, using `up`, `seedDemo` and `down`), and run it with the `demo` lock:

```sh
node $H "demo@2.5+demo::node D:/Projects/paperclipai/.claude/worktrees/main/.autonomous/demo-seed/<id>.scenarios.mjs"
```

Give the checkout as `D:/...` with an upper-case drive letter, through `DEMO_CHECKOUT` or `resolveDemo({ checkout })`. The server takes over a minute to start, so put all scenarios in one run.

## Where notes go

In the coordinator's worktree, `D:/Projects/paperclipai/.claude/worktrees/main`:

- `.autonomous/SPECS/<ID>.md`: your spec, plan and results.
- `.autonomous/demo-seed/<id>.scenarios.mjs`: your demo script.

Write only these two. Do not commit there; the coordinator does.

## Your final report

At most 60 lines, plain English, no hype:

1. **Verdict:** `ready_for_pr`, `covered_by_open_pr`, `resolved_upstream` or `blocked`.
2. **Root cause,** with file and line.
3. **What changed,** by file, and what you left out on purpose.
4. **Upstream:** issues to close or reference, and what each audited PR gets right or misses.
5. **Evidence:** exact commands with real counts; for each demo scenario what was expected and what was seen; what you could not check.
6. **Branch and last commit,** and whether it is pushed.
7. **Risks** a maintainer should know, and anything the operator should decide.
