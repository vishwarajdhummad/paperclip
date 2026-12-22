// The demo's own Postgres cluster, run with the checkout's bundled binaries.
// The server is not left to own it: on Windows it stops Postgres with
// `taskkill /f /t`, which can leave a worker process holding the port.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { serverEnv } from "./lib.mjs";

const DISPOSABLE = ["listen_addresses = '127.0.0.1'", "fsync = off", "synchronous_commit = off", "full_page_writes = off"];

function run(demo, tool, args) {
  const library = createRequire(path.join(demo.checkout, "packages/db/package.json")).resolve("embedded-postgres");
  const modules = library.slice(0, library.lastIndexOf(`${path.sep}embedded-postgres${path.sep}`));
  const platform = `${process.platform === "win32" ? "windows" : process.platform}-${process.arch}`;
  const binary = path.join(modules, "@embedded-postgres", platform, "native", "bin", tool);
  execFileSync(binary, args, { stdio: "ignore", windowsHide: true, env: serverEnv(demo) });
}

export function databaseIsRunning(demo) {
  if (!fs.existsSync(path.join(demo.dbDir, "PG_VERSION"))) return false;
  try {
    run(demo, "pg_ctl", ["status", "-D", demo.dbDir]);
    return true;
  } catch (error) {
    if (error.status === 3) return false;
    throw error;
  }
}

export async function startDatabase(demo) {
  if (!fs.existsSync(path.join(demo.dbDir, "PG_VERSION"))) {
    run(demo, "initdb", ["-D", demo.dbDir, "-U", "paperclip", "-A", "trust", "--encoding=UTF8", "--locale=C", "--no-sync"]);
    fs.appendFileSync(path.join(demo.dbDir, "postgresql.conf"), `\n${DISPOSABLE.join("\n")}\n`);
  }
  if (!databaseIsRunning(demo)) {
    run(demo, "pg_ctl", ["start", "-w", "-D", demo.dbDir, "-l", path.join(demo.root, "postgres.log"), "-o", `-p ${demo.pgPort}`]);
  }
  const server = `postgres://paperclip@127.0.0.1:${demo.pgPort}`;
  const postgres = createRequire(path.join(demo.checkout, "packages/db/package.json"))("postgres");
  const admin = postgres(`${server}/postgres`, { max: 1 });
  try {
    const existing = await admin`select 1 from pg_database where datname = 'paperclip'`;
    if (existing.length === 0) await admin`create database paperclip`;
  } finally {
    await admin.end({ timeout: 2 });
  }
  return `${server}/paperclip`;
}

export function stopDatabase(demo) {
  if (databaseIsRunning(demo)) run(demo, "pg_ctl", ["stop", "-w", "-m", "fast", "-D", demo.dbDir]);
}
