// node --test .autonomous/bin/heavy.test.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { mayStart, parseJob, runJobs } from "./heavy.mjs";

const machine = { totalGb: 6, freeGb: 8, now: 1_000 };
const ticket = (id, fields = {}) => ({ id, need: 2, lock: null, queuedAt: 0, ...fields });
const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), "heavy-test-"));

test("reads the name, memory, lock and command of a job", () => {
  assert.deepEqual(parseJob("types@4::pnpm typecheck"), { name: "types", need: 4, lock: null, command: "pnpm typecheck" });
  assert.deepEqual(parseJob("k2-demo@2.5+demo::node a.mjs"), { name: "k2-demo", need: 2.5, lock: "demo", command: "node a.mjs" });
  assert.throws(() => parseJob("no command"), /Expected/);
});

test("starts jobs only while their memory fits", () => {
  const running = [ticket("a", { need: 4, startedAt: 1 })];
  const small = ticket("b");
  const large = ticket("c", { need: 3 });
  assert.equal(mayStart(small, [...running, small], machine), true);
  assert.equal(mayStart(large, [...running, large], machine), false);
  assert.equal(mayStart(small, [...running, small], { ...machine, freeGb: 2 }), false);
});

test("keeps arrival order, except behind a job that waits for a lock", () => {
  const running = ticket("a", { lock: "demo", startedAt: 1 });
  const waitingForDemo = ticket("b", { lock: "demo" });
  const waitingForMemory = ticket("c", { need: 5 });
  const last = ticket("d");
  assert.equal(mayStart(waitingForDemo, [running, waitingForDemo], machine), false);
  assert.equal(mayStart(last, [running, waitingForDemo, last], machine), true);
  assert.equal(mayStart(last, [running, waitingForMemory, last], machine), false);
});

test("does not wait forever when other programs use the memory", () => {
  const only = ticket("a", { need: 4 });
  assert.equal(mayStart(only, [only], { ...machine, freeGb: 3 }), false);
  assert.equal(mayStart(only, [only], { ...machine, freeGb: 3, now: 200_000 }), true);
});

test("separate processes never exceed the limit or share a lock, and failures are reported", async () => {
  const root = scratch();
  const marks = path.join(root, "marks");
  fs.mkdirSync(marks);
  const probe = path.join(root, "probe.mjs");
  fs.writeFileSync(probe, `import fs from "node:fs";
    const mark = process.argv[2] + "/" + process.pid;
    fs.writeFileSync(mark, "");
    fs.appendFileSync(process.argv[3], fs.readdirSync(process.argv[2]).length + "\\n");
    setTimeout(() => { fs.rmSync(mark); process.exit(Number(process.argv[4] ?? 0)); }, 250);`);
  const seen = path.join(root, "seen.txt");
  const runner = path.join(root, "runner.mjs");
  fs.writeFileSync(runner, `import { runJobs } from ${JSON.stringify(new URL("./heavy.mjs", import.meta.url).href)};
    const results = await runJobs(process.argv.slice(3), { root: process.argv[2], totalGb: 4, freeGb: () => 16 });
    process.exitCode = results.some((result) => result.code !== 0) ? 1 : 0;`);
  const start = (...jobs) => new Promise((resolve) =>
    spawn(process.execPath, [runner, root, ...jobs], { windowsHide: true, stdio: "inherit" }).once("exit", resolve));
  const job = (name, exit = "0") => `${name}::node "${probe}" "${marks}" "${seen}" ${exit}`;
  try {
    assert.deepEqual(await Promise.all([
      start(job("a"), job("b"), job("c")),
      start(job("d"), job("e")),
      start(job("f+demo"), job("g+demo")),
      start(job("h", "3")),
    ]), [0, 0, 0, 1]);
    const counts = fs.readFileSync(seen, "utf8").trim().split("\n").map(Number);
    assert.equal(counts.length, 8);
    assert.equal(Math.max(...counts), 2);
    assert.deepEqual(fs.readdirSync(path.join(root, "tickets")), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("ignores a ticket whose processes are gone", async () => {
  const root = scratch();
  fs.mkdirSync(path.join(root, "tickets"));
  fs.writeFileSync(path.join(root, "tickets", "0-dead.json"), JSON.stringify(ticket("0-dead", { need: 6, startedAt: 1, pid: 2 ** 30, childPid: null })));
  try {
    const [result] = await runJobs([`quick::node -e "process.exit(0)"`], { root, totalGb: 4, freeGb: () => 16 });
    assert.equal(result.code, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
