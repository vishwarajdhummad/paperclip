import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { assertSafe, resolveDemo, serverEnv, wipe } from "./lib.mjs";

const scratchCheckout = () => fs.mkdtempSync(path.join(os.tmpdir(), "demo-guard-"));

test("keeps every demo path inside the checkout's tmp/demo directory", () => {
  const checkout = scratchCheckout();
  const demo = resolveDemo({ checkout });
  const inside = path.join(checkout, "tmp", "demo") + path.sep;
  for (const key of ["home", "configPath", "dbDir", "fixtureDir", "stateFile", "stopFile", "logFile", "markerFile"]) {
    assert.ok(demo[key].startsWith(inside), `${key} escaped: ${demo[key]}`);
  }
});

test("refuses the ports of the operator's own instances", () => {
  const checkout = scratchCheckout();
  for (const port of [3100, 13100, 54329]) {
    assert.throws(() => assertSafe(resolveDemo({ checkout, port })), /reserved/);
    assert.throws(() => assertSafe(resolveDemo({ checkout, pgPort: port })), /reserved/);
  }
});

test("refuses a root outside the checkout's tmp/demo directory", () => {
  const demo = resolveDemo({ checkout: scratchCheckout() });
  assert.throws(() => assertSafe({ ...demo, root: os.homedir() }), /outside/);
  assert.throws(() => assertSafe({ ...demo, root: path.join(demo.root, "..") }), /outside/);
});

test("does not delete a directory it did not create", () => {
  const demo = resolveDemo({ checkout: scratchCheckout() });
  fs.mkdirSync(demo.root, { recursive: true });
  const kept = path.join(demo.root, "somebody-elses-file.txt");
  fs.writeFileSync(kept, "keep me");
  assert.throws(() => wipe(demo), /marker/);
  assert.equal(fs.readFileSync(kept, "utf8"), "keep me");
});

test("deletes a directory that carries its marker, and tolerates a missing one", () => {
  const demo = resolveDemo({ checkout: scratchCheckout() });
  wipe(demo);
  fs.mkdirSync(demo.root, { recursive: true });
  fs.writeFileSync(demo.markerFile, "");
  wipe(demo);
  assert.equal(fs.existsSync(demo.root), false);
});

test("gives the server an isolated home and none of the caller's secrets", () => {
  const demo = resolveDemo({ checkout: scratchCheckout() });
  const env = serverEnv(demo, {
    PATH: "/bin",
    ANTHROPIC_API_KEY: "secret",
    GH_TOKEN: "secret",
    DATABASE_URL: "postgres://operator",
    PAPERCLIP_HOME: "/operator",
    PAPERCLIP_CONFIG: "/operator/config.json",
    NODE_OPTIONS: "--inspect",
  });
  assert.equal(env.PATH, "/bin");
  for (const key of ["ANTHROPIC_API_KEY", "GH_TOKEN", "DATABASE_URL", "NODE_OPTIONS"]) {
    assert.equal(key in env, false, `${key} leaked`);
  }
  for (const key of ["HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "PAPERCLIP_HOME", "PAPERCLIP_CONFIG"]) {
    assert.ok(env[key].startsWith(demo.home), `${key} is not isolated: ${env[key]}`);
  }
});

test("uses one spelling of the drive letter however the checkout is given", { skip: process.platform !== "win32" }, () => {
  const checkout = scratchCheckout();
  const lowercase = checkout.replace(/^[A-Z]:/, (drive) => drive.toLowerCase());
  assert.equal(resolveDemo({ checkout: lowercase }).root, resolveDemo({ checkout }).root);
});
