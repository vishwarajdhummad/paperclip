// Runs heavy commands for several agents at once without exhausting memory.
// Every job on this machine waits in one queue and starts when it fits.
//
// Usage: node .autonomous/bin/heavy.mjs "<name>[@GB][+lock]::<command>" ...
//   @GB    memory the job needs. Default 2, enough for one Vitest process.
//   +lock  jobs that name the same lock never run together, for example +demo.
// Commands run in the current folder with the system shell (cmd.exe on Windows),
// so chain them with &&. Prints totals and failures, and exits 1 if a job failed.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const GB = 2 ** 30;
const POLL_MS = 400;
const STALE_MUTEX_MS = 10_000;
const START_ANYWAY_MS = 120_000;

export function parseJob(spec) {
  const match = /^([\w.-]+?)(?:@([\d.]+))?(?:\+([\w-]+))?::([\s\S]+)$/.exec(spec);
  if (!match) throw new Error(`Expected "<name>[@GB][+lock]::<command>", got: ${spec}`);
  const [, name, need = "2", lock = null, command] = match;
  return { name, need: Number(need), lock, command };
}

/** Whether `ticket` may start now. Tickets are in arrival order. */
export function mayStart(ticket, tickets, { totalGb, freeGb, now }) {
  const running = tickets.filter((other) => other.startedAt);
  const heldLocks = new Set(running.map((other) => other.lock).filter(Boolean));
  if (ticket.lock && heldLocks.has(ticket.lock)) return false;
  const ahead = tickets.slice(0, tickets.findIndex((other) => other.id === ticket.id));
  if (ahead.some((other) => !other.startedAt && !(other.lock && heldLocks.has(other.lock)))) return false;
  if (running.length === 0) return freeGb >= ticket.need || now - ticket.queuedAt > START_ANYWAY_MS;
  const promised = running.reduce((sum, other) => sum + other.need, 0);
  return promised + ticket.need <= totalGb && freeGb >= ticket.need + 0.5;
}

const isAlive = (pid) => {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function queueAt(root) {
  const ticketDir = path.join(root, "tickets");
  const mutex = path.join(root, "mutex");
  fs.mkdirSync(ticketDir, { recursive: true });
  const fileOf = (ticket) => path.join(ticketDir, `${ticket.id}.json`);
  const read = () => fs.readdirSync(ticketDir).filter((name) => name.endsWith(".json")).sort().flatMap((name) => {
    const file = path.join(ticketDir, name);
    try {
      const ticket = JSON.parse(fs.readFileSync(file, "utf8"));
      if (isAlive(ticket.pid) || isAlive(ticket.childPid)) return [ticket];
      fs.rmSync(file, { force: true });
    } catch {
      // Another process removed it, or is still writing it.
    }
    return [];
  });
  const write = (ticket) => {
    const file = fileOf(ticket);
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(ticket));
    fs.renameSync(`${file}.tmp`, file);
  };
  async function exclusively(work) {
    for (;;) {
      try {
        fs.mkdirSync(mutex);
        break;
      } catch (error) {
        if (error.code !== "EEXIST" && error.code !== "EPERM") throw error;
        const age = Date.now() - (fs.statSync(mutex, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
        if (age > STALE_MUTEX_MS) fs.rmSync(mutex, { recursive: true, force: true });
        await sleep(20 + Math.random() * 60);
      }
    }
    try {
      return work();
    } finally {
      fs.rmSync(mutex, { recursive: true, force: true });
    }
  }
  return { read, write, remove: (ticket) => fs.rmSync(fileOf(ticket), { force: true }), exclusively };
}

export async function runJobs(specs, { root = path.join(os.tmpdir(), "paperclip-heavy"), totalGb = Number(process.env.HEAVY_GB ?? 6), freeGb = () => os.freemem() / GB } = {}) {
  const queue = queueAt(root);
  const logDir = path.join(root, "logs");
  fs.mkdirSync(logDir, { recursive: true });
  const mine = new Set();
  const cleanup = () => mine.forEach(queue.remove);
  process.once("exit", cleanup);
  try {
    return await Promise.all(specs.map(parseJob).map(async (job, index) => {
      const queuedAt = Date.now();
      const ticket = { ...job, id: `${String(queuedAt).padStart(15, "0")}-${process.pid}-${index}`, pid: process.pid, queuedAt };
      mine.add(ticket);
      queue.write(ticket);
      while (!(await queue.exclusively(() => {
        if (!mayStart(ticket, queue.read(), { totalGb, freeGb: freeGb(), now: Date.now() })) return false;
        ticket.startedAt = Date.now();
        queue.write(ticket);
        return true;
      }))) await sleep(POLL_MS + Math.random() * 200);

      const file = path.join(logDir, `${ticket.id}-${job.name}.log`);
      const log = fs.openSync(file, "w");
      const child = spawn(job.command, { shell: true, windowsHide: true, stdio: ["ignore", log, log] });
      fs.closeSync(log);
      ticket.childPid = child.pid;
      queue.write(ticket);
      const code = await new Promise((resolve) => {
        child.once("error", () => resolve(1));
        child.once("close", (status) => resolve(status ?? 1));
      });
      queue.remove(ticket);
      mine.delete(ticket);
      return { ...job, file, code, waited: ticket.startedAt - queuedAt, took: Date.now() - ticket.startedAt };
    }));
  } finally {
    cleanup();
    process.off("exit", cleanup);
  }
}

function report({ name, file, code, waited, took }) {
  const lines = fs.readFileSync(file, "utf8").replace(/\u001b\[[0-9;]*m/g, "").split(/\r?\n/);
  const totals = lines.filter((line) => /^\s*(Test Files|Tests) /.test(line)).map((line) => line.trim().replace(/\s+/g, " "));
  const seconds = (ms) => `${Math.round(ms / 1000)}s`;
  console.log(`=== ${name}: exit ${code} in ${seconds(took)}${waited > 2000 ? ` after waiting ${seconds(waited)}` : ""} ${totals.join(" | ")}`);
  if (code === 0) return;
  const failures = [...new Set(lines.filter((line) => /^\s*(FAIL |×|✖)|error TS|^(Assertion|Type|Reference|Syntax)?Error:/.test(line)))];
  console.log((failures.length ? failures.slice(0, 40) : lines.slice(-20)).map((line) => line.slice(0, 240)).join("\n"));
  console.log(`full log: ${file}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const results = await runJobs(process.argv.slice(2));
  results.forEach(report);
  process.exitCode = results.some((result) => result.code !== 0) ? 1 : 0;
}
