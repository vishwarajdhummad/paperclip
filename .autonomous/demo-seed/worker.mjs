// The Demo Company's scripted agent: a real process-adapter run, no model calls.
// Each run commits one line on the task's branch and reports the branch in a
// comment. "demo-finish: <status>" in the task description also sets the status.
// "demo-fail: first" makes the first run leave an uncommitted file and fail;
// "demo-fail: always" does that on every run.
import { execFileSync } from "node:child_process";
import fs from "node:fs";

const { PAPERCLIP_API_KEY, PAPERCLIP_API_URL, PAPERCLIP_RUN_ID } = process.env;
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

async function api(route, method = "GET", body) {
  const response = await fetch(`${PAPERCLIP_API_URL}/api${route}`, {
    method,
    headers: { Authorization: `Bearer ${PAPERCLIP_API_KEY}`, "X-Paperclip-Run-Id": PAPERCLIP_RUN_ID, "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${method} ${route} -> ${response.status}: ${await response.text()}`);
  return response.json();
}

const run = await api(`/heartbeat-runs/${PAPERCLIP_RUN_ID}`);
const issue = await api(`/issues/${run.contextSnapshot.issueId}`);
process.chdir(run.contextSnapshot.paperclipWorkspace.cwd);

const failure = /demo-fail:\s*(first|always)/.exec(issue.description ?? "")?.[1];
if (failure === "always" || (failure === "first" && !(await api(`/issues/${issue.id}/comments`)).some((entry) => entry.authorType === "user" || /^Committed /.test(entry.body)))) {
  fs.writeFileSync("unfinished.txt", "left by a failed run\n");
  throw new Error("demo failure");
}

fs.appendFileSync("agent-log.md", `${issue.identifier} run ${PAPERCLIP_RUN_ID}\n`);
git("add", "agent-log.md");
git("-c", "user.name=Demo Builder", "-c", "user.email=builder@demo.invalid", "commit", "-m", `${issue.identifier}: demo run`);

const comment = `Committed ${git("rev-parse", "--short", "HEAD")} on branch ${git("branch", "--show-current")}.`;
const status = /demo-finish:\s*(\w+)/.exec(issue.description ?? "")?.[1];
if (status) await api(`/issues/${issue.id}`, "PATCH", { status, comment });
else await api(`/issues/${issue.id}/comments`, "POST", { body: comment });
console.log(comment);
