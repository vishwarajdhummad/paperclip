// Keeps a background program's windows hidden on Windows.
// A detached process has no console there, so each console program it starts
// opens a visible one. This detached parent gives its child a single hidden
// console, which everything below the child then shares.
import { spawn } from "node:child_process";

const child = spawn(process.execPath, process.argv.slice(2), { stdio: "inherit", windowsHide: true });
child.once("exit", (code) => process.exit(code ?? 1));
