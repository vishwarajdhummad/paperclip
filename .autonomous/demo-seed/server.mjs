// Runs one checkout's Paperclip server for the demo and stops it cleanly.
// Windows has no usable SIGTERM, so `demo.mjs down` asks for a stop with a file.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [checkout, stateFile, stopFile, maxMinutes] = process.argv.slice(2);
const { startServer } = await import(pathToFileURL(path.join(checkout, "server/src/index.ts")).href);
const started = await startServer();

let stopping = false;
async function stop(reason) {
  if (stopping) return;
  stopping = true;
  console.log(`demo server stopping: ${reason}`);
  try {
    await started.shutdown("SIGTERM");
  } finally {
    fs.rmSync(stateFile, { force: true });
    fs.rmSync(stopFile, { force: true });
    process.exit(0);
  }
}

setInterval(() => fs.existsSync(stopFile) && void stop("requested"), 250);
setTimeout(() => void stop(`reached its ${maxMinutes} minute limit`), Number(maxMinutes) * 60_000);

fs.writeFileSync(stateFile, JSON.stringify({ pid: process.pid, port: started.listenPort, databaseUrl: started.databaseUrl, checkout }));
