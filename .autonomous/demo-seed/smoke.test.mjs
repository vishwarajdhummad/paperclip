import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import test, { after, before } from "node:test";
import { api, git, isAlive, readState, resolveDemo, sql, waitFor } from "./lib.mjs";
import { down, up } from "./demo.mjs";
import { COMPANY_NAME, seedDemo } from "./seed.mjs";

const demo = resolveDemo({ checkout: process.env.DEMO_CHECKOUT });
let seeded;

const portIsOpen = (port) =>
  new Promise((resolve) => {
    const socket = net.connect({ port, host: "127.0.0.1" });
    socket.once("connect", () => { socket.destroy(); resolve(true); });
    socket.once("error", () => resolve(false));
  });

before(async () => {
  await up(demo);
  seeded = await seedDemo(demo);
});

after(async () => {
  await down(demo);
});

test("runs a healthy loopback server with its data inside the demo directory", async () => {
  const health = await api(demo, "/health");
  assert.equal(health.status, "ok");
  assert.equal(health.deploymentMode, "local_trusted");
  const [{ data_directory: dataDirectory }] = await sql(demo, "show data_directory");
  assert.equal(path.resolve(dataDirectory), path.resolve(demo.dbDir));
});

test("seeds every status and priority the brief asks for", async () => {
  const issues = await api(demo, `/companies/${seeded.companyId}/issues?limit=200`);
  const statuses = new Set(issues.map((issue) => issue.status));
  const priorities = new Set(issues.map((issue) => issue.priority));
  for (const status of ["todo", "in_progress", "in_review", "blocked"]) assert.ok(statuses.has(status), `no ${status} task`);
  for (const priority of ["critical", "high", "medium", "low"]) assert.ok(priorities.has(priority), `no ${priority} task`);
});

test("seeds a parent with three sub-tasks and one nested below them", async () => {
  const children = await sql(demo, "select id from issues where parent_id = $1", [seeded.issues.parent]);
  assert.equal(children.length, 3);
  const nested = await sql(demo, "select parent_id from issues where id = $1", [seeded.issues.nested]);
  assert.equal(nested[0].parent_id, seeded.issues.childC);
});

test("seeds comments, a human-only task and a human review stage", async () => {
  const comments = await api(demo, `/issues/${seeded.issues.commented}/comments`);
  assert.equal(comments.length, 3);
  const review = await api(demo, `/issues/${seeded.issues.review}`);
  assert.equal(review.reviewPolicy, "human_only");
  assert.deepEqual(
    review.executionPolicy.stages.map((stage) => [stage.type, stage.participants.map((who) => who.userId)]),
    [["review", ["local-board"]]],
  );
});

test("seeding again returns the same ids and adds nothing", async () => {
  const count = async () => (await sql(demo, "select (select count(*) from companies)::int as companies, (select count(*) from issues)::int as issues, (select count(*) from issue_comments)::int as comments, (select count(*) from agents)::int as agents, (select count(*) from projects)::int as projects"))[0];
  const beforeCount = await count();
  assert.deepEqual(await seedDemo(demo), seeded);
  assert.deepEqual(await count(), beforeCount);
  const companies = await api(demo, "/companies");
  assert.equal(companies.filter((company) => company.name === COMPANY_NAME).length, 1);
});

test("an agent run works on one real branch and worktree of the fixture repository", async () => {
  const branchesBefore = git(seeded.checkout, "branch", "--format=%(refname:short)").split("\n");
  const issue = await api(demo, `/companies/${seeded.companyId}/issues`, {
    method: "POST",
    body: {
      title: `Smoke run ${Date.now()}`,
      description: "demo-finish: done",
      status: "todo",
      projectId: seeded.projectId,
      assigneeAgentId: seeded.agents.builder,
    },
  });
  await waitFor("the agent to finish the task", async () => (await api(demo, `/issues/${issue.id}`)).status === "done", 45_000);
  const created = git(seeded.checkout, "branch", "--format=%(refname:short)").split("\n").filter((name) => !branchesBefore.includes(name));
  assert.equal(created.length, 1, `expected one new branch, got ${JSON.stringify(created)}`);
  assert.match(created[0], new RegExp(issue.identifier, "i"));
  assert.match(git(seeded.checkout, "log", "-1", "--format=%s", created[0]), new RegExp(issue.identifier));
  const comments = await api(demo, `/issues/${issue.id}/comments`);
  assert.ok(comments.some((comment) => comment.body.includes(created[0])), "the agent did not report its branch");
});

test("down leaves no process, listener or lock file behind", async () => {
  const state = readState(demo);
  const pgPort = Number(new URL(state.databaseUrl).port);
  await down(demo);
  assert.equal(isAlive(state.pid), false);
  assert.equal(await portIsOpen(state.port), false);
  assert.equal(await portIsOpen(pgPort), false);
  assert.equal(fs.existsSync(path.join(demo.dbDir, "postmaster.pid")), false);
  assert.equal(readState(demo), null);
});
