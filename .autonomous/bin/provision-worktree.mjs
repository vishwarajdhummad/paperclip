// Prepares a git worktree for JavaScript work: dependencies, plugin SDK links and
// the SDK build. Same result as `node scripts/agent-preflight.mjs --deps-only`,
// which cannot run on Windows without symlink rights.
//
// Usage: node .autonomous/bin/provision-worktree.mjs <worktree path>
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const worktree = path.resolve(process.argv[2] ?? "");
if (!process.argv[2] || !fs.existsSync(path.join(worktree, "pnpm-workspace.yaml"))) {
  throw new Error("Pass the path of a Paperclip worktree");
}

const install = spawnSync("pnpm install --frozen-lockfile --prefer-offline --reporter=append-only", { cwd: worktree, shell: true, encoding: "utf8", maxBuffer: 1 << 28 });
const output = `${install.stdout}${install.stderr}`;
const onlyLinksFailed = output.includes("link-plugin-dev-sdk.mjs") && /EPERM[^\n]*symlink/.test(output);
if (install.status !== 0 && !onlyLinksFailed) {
  throw new Error(`pnpm install failed:\n${output.split("\n").slice(-30).join("\n")}`);
}

const { readPluginsUnder } = await import(pathToFileURL(path.join(worktree, "scripts/link-plugin-dev-sdk.mjs")).href);
const sdk = path.join(worktree, "packages/plugins/sdk");
const plugins = [
  ...readPluginsUnder(path.join(worktree, "packages/plugins/sandbox-providers")),
  path.join(worktree, "packages/plugins/examples/plugin-orchestration-smoke-example"),
];
let linked = 0;
for (const plugin of plugins) {
  const link = path.join(plugin, "node_modules/@paperclipai/plugin-sdk");
  if (!fs.existsSync(path.join(plugin, "package.json")) || fs.existsSync(link)) continue;
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.symlinkSync(sdk, link, "junction");
  linked += 1;
}

const build = spawnSync(process.execPath, ["scripts/ensure-plugin-build-deps.mjs"], { cwd: worktree, stdio: "inherit" });
if (build.status !== 0) throw new Error("The plugin SDK build failed");

// Server type-checks import the runner package from its build output.
const runner = spawnSync("pnpm --filter @paperclipai/paperclip-runner run build:typescript", { cwd: worktree, shell: true, encoding: "utf8" });
if (runner.status !== 0) throw new Error(`The runner build failed:\n${runner.stdout.slice(-2000)}${runner.stderr.slice(-2000)}`);
console.log(`Ready: ${worktree} (${linked} SDK links created, ${plugins.length} plugins checked)`);
