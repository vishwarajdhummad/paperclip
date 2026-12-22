// The demo must not open windows on the operator's desktop.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const PROBE = `
Add-Type -Namespace Demo -Name Native -MemberDefinition '[DllImport("kernel32.dll")] public static extern System.IntPtr GetConsoleWindow(); [DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr h); [DllImport("kernel32.dll")] public static extern uint GetConsoleCP();'
"console=$([Demo.Native]::GetConsoleCP() -ne 0) visible=$([Demo.Native]::IsWindowVisible([Demo.Native]::GetConsoleWindow()))"
`;

test("programs started below the launcher share a hidden console", { skip: process.platform !== "win32" }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "demo-windows-"));
  try {
    const parent = path.join(directory, "parent.mjs");
    const output = path.join(directory, "output.txt");
    const encoded = Buffer.from(PROBE, "utf16le").toString("base64");
    fs.writeFileSync(parent, `import { execFileSync } from "node:child_process";
      process.stdout.write(execFileSync("powershell", ["-NoProfile", "-EncodedCommand", "${encoded}"]));`);
    const log = fs.openSync(output, "w");
    const launcher = spawn(process.execPath, [path.join(import.meta.dirname, "launch.mjs"), parent], { detached: true, windowsHide: true, stdio: ["ignore", log, "ignore"] });
    fs.closeSync(log);
    const code = await new Promise((resolve) => launcher.once("exit", resolve));
    assert.equal(code, 0);
    assert.match(fs.readFileSync(output, "utf8"), /console=True visible=False/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
