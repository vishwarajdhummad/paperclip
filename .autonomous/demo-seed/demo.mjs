// Command line for the Demo Company environment. See README.md.
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { api, assertSafe, git, isAlive, readState, resolveDemo, serverEnv, sql, waitFor, wipe } from "./lib.mjs";
import { startDatabase, stopDatabase } from "./database.mjs";
import { COMPANY_NAME, seedDemo } from "./seed.mjs";

const SERVER_SCRIPT = path.join(import.meta.dirname, "server.mjs");
const LAUNCH_SCRIPT = path.join(import.meta.dirname, "launch.mjs");

function writeConfig(demo, connectionString) {
  const masterKey = path.join(demo.instance, "secrets", "master.key");
  fs.mkdirSync(path.dirname(masterKey), { recursive: true });
  if (!fs.existsSync(masterKey)) fs.writeFileSync(masterKey, randomBytes(32).toString("base64"), { mode: 0o600 });
  const config = {
    $meta: { version: 1, updatedAt: new Date().toISOString(), source: "onboard" },
    database: {
      mode: "postgres",
      connectionString,
      backup: { enabled: false, intervalMinutes: 60, retentionDays: 7, dir: path.join(demo.instance, "data", "backups") },
    },
    logging: { mode: "file", logDir: path.join(demo.instance, "logs") },
    server: { deploymentMode: "local_trusted", exposure: "private", bind: "loopback", host: "127.0.0.1", port: demo.port, allowedHostnames: [], serveUi: true },
    auth: { baseUrlMode: "auto", disableSignUp: false },
    telemetry: { enabled: false },
    updates: { checkEnabled: false },
    storage: { provider: "local_disk", localDisk: { baseDir: path.join(demo.instance, "data", "storage") } },
    secrets: { provider: "local_encrypted", strictMode: false, localEncrypted: { keyFilePath: masterKey } },
  };
  fs.writeFileSync(demo.configPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
}

export async function up(demo, { ui = "off", maxMinutes = 60 } = {}) {
  assertSafe(demo);
  const running = readState(demo);
  if (running && isAlive(running.pid)) return running;
  const loader = path.join(demo.checkout, "server/node_modules/tsx/dist/loader.mjs");
  if (!fs.existsSync(loader)) throw new Error(`${demo.checkout} has no dependencies. Run .autonomous/bin/provision-worktree.mjs first`);
  if (fs.existsSync(demo.root) && !fs.existsSync(demo.markerFile)) throw new Error(`${demo.root} exists but has no demo marker`);
  fs.mkdirSync(demo.root, { recursive: true });
  fs.writeFileSync(demo.markerFile, "");
  for (const stale of [demo.stateFile, demo.stopFile]) fs.rmSync(stale, { force: true });
  writeConfig(demo, await startDatabase(demo));

  const log = fs.openSync(demo.logFile, "w");
  const child = spawn(
    process.execPath,
    [LAUNCH_SCRIPT, "--import", pathToFileURL(loader).href, SERVER_SCRIPT, demo.checkout, demo.stateFile, demo.stopFile, String(maxMinutes)],
    { cwd: path.join(demo.checkout, "server"), env: serverEnv(demo, process.env, ui), stdio: ["ignore", log, log], detached: true, windowsHide: true },
  );
  fs.closeSync(log);
  child.unref();
  let exited = false;
  child.once("exit", () => { exited = true; });
  try {
    return await waitFor("the demo server to start", () => {
      if (exited) throw new Error("The demo server exited during startup");
      return readState(demo);
    }, 180_000);
  } catch (error) {
    const tail = fs.readFileSync(demo.logFile, "utf8").split("\n").slice(-25).join("\n");
    throw new Error(`${error.message}. Last log lines:\n${tail}`);
  }
}

function commandLine(pid) {
  try {
    return process.platform === "win32"
      ? execFileSync("powershell", ["-NoProfile", "-Command", `(Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}").CommandLine`], { encoding: "utf8" })
      : execFileSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" });
  } catch {
    return "";
  }
}

// Only for a server that ignored its stop request. The command line must name
// this demo's own state file, so a reused pid is never killed.
function forceStop(demo, pid) {
  if (isAlive(pid) && commandLine(pid).includes(demo.stateFile)) process.kill(pid, "SIGKILL");
}

export async function down(demo) {
  assertSafe(demo);
  const state = readState(demo);
  if (state && isAlive(state.pid)) {
    fs.writeFileSync(demo.stopFile, "");
    await waitFor("the demo server to stop", () => !isAlive(state.pid), 30_000).catch(() => forceStop(demo, state.pid));
  }
  stopDatabase(demo);
  for (const file of [demo.stateFile, demo.stopFile]) fs.rmSync(file, { force: true });
}

async function status(demo) {
  const state = readState(demo);
  if (!state || !isAlive(state.pid)) return { running: false, checkout: demo.checkout, hasData: fs.existsSync(demo.dbDir) };
  const company = (await api(demo, "/companies")).find((entry) => entry.name === COMPANY_NAME);
  const fixture = path.join(demo.fixtureDir, "web-app");
  return {
    running: true,
    url: `http://127.0.0.1:${state.port}/${company?.issuePrefix ?? ""}`,
    pid: state.pid,
    checkout: demo.checkout,
    branches: fs.existsSync(fixture) ? git(fixture, "branch", "--format=%(refname:short)").split("\n") : [],
    worktrees: fs.existsSync(fixture) ? git(fixture, "worktree", "list").split("\n") : [],
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { checkout: { type: "string" }, ui: { type: "string" }, minutes: { type: "string" } } });
  const [command, argument] = positionals;
  const demo = resolveDemo({ checkout: values.checkout });
  const start = () => up(demo, { ui: values.ui, maxMinutes: values.minutes });
  const commands = {
    up: async () => { await start(); return status(demo); },
    seed: () => seedDemo(demo),
    status: () => status(demo),
    sql: () => sql(demo, argument),
    down: async () => { await down(demo); return status(demo); },
    reset: async () => { await down(demo); wipe(demo); await start(); return seedDemo(demo); },
  };
  if (!commands[command]) throw new Error(`Usage: node demo.mjs ${Object.keys(commands).join("|")} [--checkout <path>] [--ui dev|static] [--minutes <n>]`);
  console.log(JSON.stringify(await commands[command](), null, 2));
}
