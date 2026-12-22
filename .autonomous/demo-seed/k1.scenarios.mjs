// K1 against a running demo server: which comments make a task leave its branch?
// Prints one line per scenario. Exits 1 when any task ends up with a second branch.
//
// Usage: node k1.scenarios.mjs [scenario ...]   (DEMO_CHECKOUT selects the server)
import fs from "node:fs";
import { api, git, resolveDemo, sql, waitFor } from "./lib.mjs";
import { seedDemo } from "./seed.mjs";

const demo = resolveDemo({ checkout: process.env.DEMO_CHECKOUT });
const seeded = await seedDemo(demo);
const RUN_TIMEOUT_MS = 60_000;

const branches = () => git(seeded.checkout, "for-each-ref", "refs/heads", "--format=%(refname:short)").split("\n").filter(Boolean);
const reports = async (issue) =>
  (await api(demo, `/issues/${issue.id}/comments`)).filter((comment) => /^Committed \w+ on branch /.test(comment.body));
const say = (issue, body, extra = {}) => api(demo, `/issues/${issue.id}/comments`, { method: "POST", body: { body, ...extra } });
const failures = (issue) => sql(demo, "select error_code, left(error, 160) as error from heartbeat_runs where context_snapshot->>'issueId' = $1 and status = 'failed' order by created_at", [issue.id]);
const waitForReports = async (issue, count, allowedFailures = 0) =>
  waitFor(`${issue.identifier} to report ${count} runs`, async () => {
    const failed = await failures(issue);
    if (failed.length > allowedFailures) throw new Error(`run failed: ${failed.at(-1).error_code}: ${failed.at(-1).error}`);
    return (await reports(issue)).length >= count;
  }, RUN_TIMEOUT_MS, 500);
const workspaceOf = async (issue) =>
  (await sql(demo, "select w.id, w.cwd, w.branch_name, w.status from issues i left join execution_workspaces w on w.id = i.execution_workspace_id where i.id = $1", [issue.id]))[0];

async function createTask(title, { agent = "builder", description = "", expectReport = true } = {}) {
  const issue = await api(demo, `/companies/${seeded.companyId}/issues`, {
    method: "POST",
    body: { title: `${title} ${Date.now()}`, description, status: "todo", projectId: seeded.projectId, assigneeAgentId: seeded.agents[agent] },
  });
  if (expectReport) await waitForReports(issue, 1);
  return issue;
}

async function commentInTurn(issue, count, extra) {
  const before = (await reports(issue)).length;
  const allowed = (await failures(issue)).length;
  for (let index = 1; index <= count; index += 1) {
    await say(issue, `Follow-up ${index}`, extra);
    await waitForReports(issue, before + index, allowed);
  }
}

const scenarios = {
  async sequential() {
    const issue = await createTask("K1 sequential");
    await commentInTurn(issue, 3);
    return issue;
  },
  async concurrent() {
    const issue = await createTask("K1 concurrent", { agent: "tester" });
    await Promise.all([1, 2, 3].map((index) => say(issue, `Concurrent ${index}`)));
    await waitForReports(issue, 2);
    return issue;
  },
  async reopened() {
    const issue = await createTask("K1 reopened", { description: "demo-finish: done" });
    await commentInTurn(issue, 3, { reopen: true });
    return issue;
  },
  async renamed() {
    const issue = await createTask("K1 renamed", { agent: "tester" });
    await api(demo, `/issues/${issue.id}`, { method: "PATCH", body: { title: `Completely different words ${Date.now()}` } });
    await commentInTurn(issue, 2);
    return issue;
  },
  async afterFailure() {
    const issue = await createTask("K1 after failure", { description: "demo-fail: first", expectReport: false });
    await waitFor(`${issue.identifier} to fail its first run`, async () =>
      (await sql(demo, "select 1 from heartbeat_runs where context_snapshot->>'issueId' = $1 and status = 'failed'", [issue.id])).length > 0, RUN_TIMEOUT_MS, 500);
    await commentInTurn(issue, 2);
    return issue;
  },
  async everyRunFails() {
    const issue = await createTask("K1 every run fails", { agent: "tester", description: "demo-fail: always", expectReport: false });
    for (const expected of [1, 2, 3]) {
      await waitFor(`${issue.identifier} to fail ${expected} runs`, async () => (await failures(issue)).length >= expected, RUN_TIMEOUT_MS, 500);
      if (expected < 3) await say(issue, `After failure ${expected}`);
    }
    return issue;
  },
  async deletedFolder() {
    const issue = await createTask("K1 deleted folder", { agent: "tester" });
    await waitFor("the first run to end", async () =>
      (await sql(demo, "select 1 from heartbeat_runs where context_snapshot->>'issueId' = $1 and status = 'succeeded'", [issue.id])).length > 0, RUN_TIMEOUT_MS, 500);
    fs.rmSync((await workspaceOf(issue)).cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    await commentInTurn(issue, 2);
    return issue;
  },
};

const wanted = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(scenarios);
const results = await Promise.all(wanted.map(async (name) => {
  let issue = null;
  let error = null;
  try {
    issue = await scenarios[name]();
  } catch (cause) {
    error = cause.message.slice(0, 200);
    issue = (await sql(demo, "select id, identifier from issues where title ilike $1 order by created_at desc limit 1", [`K1 ${name.replace(/[A-Z]/g, (letter) => ` ${letter}`)}%`]))[0] ?? null;
  }
  const own = issue ? branches().filter((name_) => name_.toLowerCase().includes(`${issue.identifier.toLowerCase()}-`)) : [];
  const rows = issue ? await sql(demo, "select status, branch_name, cwd from execution_workspaces where source_issue_id = $1 order by created_at", [issue.id]) : [];
  const runs = issue ? await sql(demo, "select status, count(*)::int as n from heartbeat_runs where context_snapshot->>'issueId' = $1 group by 1", [issue.id]) : [];
  return { scenario: name, task: issue?.identifier, branches: own, workspaces: rows.map((row) => `${row.status}:${row.branch_name}`), runs: runs.map((row) => `${row.status}=${row.n}`).join(" "), error };
}));

for (const result of results) console.log(JSON.stringify(result));
process.exit(results.some((result) => result.error || result.branches.length !== 1 || result.workspaces.length !== 1) ? 1 : 0);
