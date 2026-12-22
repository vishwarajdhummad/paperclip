// Paths, safety guards and helpers shared by the Demo Company scripts.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const RESERVED_PORTS = [3100, 13100, 54329];
const OS_VARIABLES = new Set([
  "PATH", "PATHEXT", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "TEMP", "TMP", "TMPDIR", "OS", "LANG", "LC_ALL", "TZ",
  "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMDATA", "COMMONPROGRAMFILES",
]);

export function resolveDemo({ checkout, port = 3310, pgPort = 54410 } = {}) {
  // A lowercase drive letter makes Paperclip treat the fixture's saved URL as another repository.
  const base = path.resolve(checkout || path.join(import.meta.dirname, "../..")).replace(/^[a-z]:/, (drive) => drive.toUpperCase());
  const root = path.join(base, "tmp", "demo");
  const home = path.join(root, "home");
  const instance = path.join(home, "instances", "demo");
  return {
    checkout: base,
    root,
    home,
    instance,
    port,
    pgPort,
    configPath: path.join(instance, "config.json"),
    dbDir: path.join(instance, "db"),
    fixtureDir: path.join(root, "fixture"),
    stateFile: path.join(root, "server.json"),
    stopFile: path.join(root, "server.stop"),
    logFile: path.join(root, "server.log"),
    markerFile: path.join(root, ".demo-qa-labs"),
  };
}

export function assertSafe(demo) {
  for (const port of [demo.port, demo.pgPort]) {
    if (RESERVED_PORTS.includes(port)) throw new Error(`Port ${port} is reserved for the operator's own instance`);
  }
  if (path.resolve(demo.root) !== path.join(demo.checkout, "tmp", "demo")) {
    throw new Error(`Demo root ${demo.root} is outside ${path.join(demo.checkout, "tmp", "demo")}`);
  }
}

export function wipe(demo) {
  assertSafe(demo);
  if (!fs.existsSync(demo.root)) return;
  if (!fs.existsSync(demo.markerFile)) throw new Error(`${demo.root} has no demo marker, so it was not created by this script`);
  const state = readState(demo);
  if (state && isAlive(state.pid)) throw new Error("Stop the demo server before wiping its data");
  fs.rmSync(demo.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

export function serverEnv(demo, base = process.env, ui = "off") {
  const inherited = Object.fromEntries(Object.entries(base).filter(([key]) => OS_VARIABLES.has(key.toUpperCase())));
  return {
    ...inherited,
    HOME: demo.home,
    USERPROFILE: demo.home,
    APPDATA: path.join(demo.home, "AppData", "Roaming"),
    LOCALAPPDATA: path.join(demo.home, "AppData", "Local"),
    PORT: String(demo.port),
    SERVE_UI: String(ui !== "off"),
    PAPERCLIP_UI_DEV_MIDDLEWARE: String(ui === "dev"),
    PAPERCLIP_HOME: demo.home,
    PAPERCLIP_INSTANCE_ID: "demo",
    PAPERCLIP_CONFIG: demo.configPath,
    PAPERCLIP_API_URL: `http://127.0.0.1:${demo.port}`,
    PAPERCLIP_BIND: "loopback",
    PAPERCLIP_DEPLOYMENT_MODE: "local_trusted",
    PAPERCLIP_DEPLOYMENT_EXPOSURE: "private",
    PAPERCLIP_AGENT_JWT_SECRET: "demo-only-agent-jwt-secret",
    PAPERCLIP_DECISION_SIGNING_SECRET: "demo-only-decision-signing-secret",
    PAPERCLIP_TOOL_ACTION_SIGNING_SECRET: "demo-only-tool-action-signing-secret",
    PAPERCLIP_MIGRATION_PROMPT: "never",
    PAPERCLIP_MIGRATION_AUTO_APPLY: "true",
    PAPERCLIP_DISABLE_CWD_ENV_FILE: "true",
    PAPERCLIP_OPEN_ON_LISTEN: "false",
    PAPERCLIP_DB_BACKUP_ENABLED: "false",
    PAPERCLIP_ANNOUNCEMENTS_ENABLED: "false",
    PAPERCLIP_TELEMETRY_DISABLED: "1",
    DO_NOT_TRACK: "1",
    HEARTBEAT_SCHEDULER_INTERVAL_MS: "10000",
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "never",
    // The demo directory is deep enough to pass Windows' 260 character limit.
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "core.longpaths",
    GIT_CONFIG_VALUE_0: "true",
  };
}

export function readState(demo) {
  try {
    return JSON.parse(fs.readFileSync(demo.stateFile, "utf8"));
  } catch {
    return null;
  }
}

export function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

export async function waitFor(label, check, timeoutMs, intervalMs = 250) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`Timed out after ${timeoutMs} ms waiting for ${label}`);
}

export async function api(demo, route, { method = "GET", body, headers } = {}) {
  const port = readState(demo)?.port ?? demo.port;
  const response = await fetch(`http://127.0.0.1:${port}/api${route}`, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw Object.assign(new Error(`${method} ${route} -> ${response.status}: ${text}`), { status: response.status });
  return text ? JSON.parse(text) : null;
}

export async function sql(demo, query, params = []) {
  const state = readState(demo);
  if (!state) throw new Error("The demo server is not running");
  const postgres = createRequire(path.join(demo.checkout, "packages/db/package.json"))("postgres");
  const client = postgres(state.databaseUrl, { max: 1, onnotice() {}, connection: { default_transaction_read_only: "on" } });
  try {
    return [...(await client.unsafe(query, params))];
  } finally {
    await client.end({ timeout: 2 });
  }
}

export function git(cwd, ...args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" },
  }).trim();
}
