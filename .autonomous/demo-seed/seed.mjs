// The Demo Company dataset. Safe to run repeatedly: every record is found by
// name or by a fixed idempotency key before anything is created.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { api, assertSafe, git } from "./lib.mjs";

export const COMPANY_NAME = "Demo QA Labs";
export const HUMAN_REVIEWER = "local-board";

const mine = { assigneeUserId: HUMAN_REVIEWER };
const humanReviewStage = { stages: [{ type: "review", participants: [{ type: "user", userId: HUMAN_REVIEWER }] }] };

// Listed parents first: a task may refer to any key above it.
const TASKS = [
  { key: "todo", title: "Fix checkout crash on an empty cart", status: "todo", priority: "critical" },
  { key: "progress", title: "Speed up product search", status: "in_progress", priority: "high", ...mine },
  { key: "review", title: "Review the refund email copy", status: "in_review", priority: "medium", reviewPolicy: "human_only", executionPolicy: humanReviewStage, ...mine },
  { key: "blocked", title: "Publish the help centre article", status: "blocked", priority: "low", blockedBy: "todo", ...mine },
  { key: "commented", title: "Choose a date picker", status: "todo", priority: "medium", comments: ["Option A has no keyboard support.", "Option B is accessible but larger.", "Leaning towards option B."] },
  { key: "parent", title: "Ship checkout v2", status: "in_progress", priority: "high", ...mine },
  { key: "childA", parent: "parent", title: "Checkout v2: address form", status: "todo", priority: "high" },
  { key: "childB", parent: "parent", title: "Checkout v2: payment step", status: "todo", priority: "medium" },
  { key: "childC", parent: "parent", title: "Checkout v2: order summary", status: "todo", priority: "low" },
  { key: "nested", parent: "childC", title: "Checkout v2: tax line in the summary", status: "todo", priority: "low" },
];

function stableUuid(name) {
  const hex = createHash("sha256").update(name).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function ensureFixtureRepo(demo) {
  const origin = path.join(demo.fixtureDir, "origin.git");
  const checkout = path.join(demo.fixtureDir, "web-app");
  const repoUrl = pathToFileURL(origin).href;
  if (!fs.existsSync(path.join(checkout, ".git"))) {
    fs.mkdirSync(demo.fixtureDir, { recursive: true });
    git(demo.fixtureDir, "init", "--bare", "-b", "main", origin);
    git(demo.fixtureDir, "clone", repoUrl, checkout);
    fs.writeFileSync(path.join(checkout, "README.md"), "Demo web app\n");
    git(checkout, "add", ".");
    git(checkout, "-c", "user.name=Demo Seed", "-c", "user.email=seed@demo.invalid", "commit", "-m", "Initial commit");
    git(checkout, "push", "-u", "origin", "HEAD:main");
  }
  // Paperclip refuses to reuse a worktree when this differs from the saved URL.
  git(checkout, "remote", "set-url", "origin", repoUrl);
  return { checkout, repoUrl };
}

export async function seedDemo(demo) {
  assertSafe(demo);
  const repo = ensureFixtureRepo(demo);
  await api(demo, "/instance/settings/experimental", { method: "PATCH", body: { enableIsolatedWorkspaces: true } });

  const company =
    (await api(demo, "/companies")).find((entry) => entry.name === COMPANY_NAME) ??
    (await api(demo, "/companies", { method: "POST", body: { name: COMPANY_NAME, description: "Synthetic data for local verification." } }));
  const scope = `/companies/${company.id}`;

  const project =
    (await api(demo, `${scope}/projects`)).find((entry) => entry.name === "Demo web app") ??
    (await api(demo, `${scope}/projects`, {
      method: "POST",
      body: {
        name: "Demo web app",
        status: "in_progress",
        workspace: { name: "Repository", cwd: repo.checkout, repoUrl: repo.repoUrl, isPrimary: true },
        executionWorkspacePolicy: {
          enabled: true,
          defaultMode: "isolated_workspace",
          allowIssueOverride: true,
          workspaceStrategy: { type: "git_worktree", baseRef: "main" },
        },
      },
    }));

  const existingAgents = await api(demo, `${scope}/agents`);
  const ensureAgent = async (name, role) =>
    (existingAgents.find((entry) => entry.name === name) ??
      (await api(demo, `${scope}/agents`, {
        method: "POST",
        body: {
          name,
          role,
          adapterType: "process",
          adapterConfig: { command: process.execPath, args: [path.join(import.meta.dirname, "worker.mjs")] },
          runtimeConfig: { heartbeat: { enabled: false, wakeOnDemand: true } },
        },
      }))).id;
  const agents = { builder: await ensureAgent("Demo Builder", "engineer"), tester: await ensureAgent("Demo Tester", "qa") };

  const issues = {};
  for (const { key, parent, blockedBy, comments = [], ...fields } of TASKS) {
    const issue = await api(demo, `${scope}/issues`, {
      method: "POST",
      body: {
        ...fields,
        projectId: project.id,
        idempotencyKey: `demo-seed:${key}`,
        ...(parent && { parentId: issues[parent] }),
        ...(blockedBy && { blockedByIssueIds: [issues[blockedBy]] }),
      },
    });
    issues[key] = issue.id;
    for (const [index, body] of comments.entries()) {
      await api(demo, `/issues/${issue.id}/comments`, { method: "POST", body: { body, clientRequestId: stableUuid(`${key}:${index}`) } });
    }
  }
  return { companyId: company.id, prefix: company.issuePrefix, projectId: project.id, checkout: repo.checkout, agents, issues };
}
