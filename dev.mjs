import { spawn } from "node:child_process";

const api = spawn(process.execPath, ["server.mjs"], { stdio: "inherit" });
const viteCmd = process.platform === "win32" ? "npx.cmd" : "npx";
const vite = spawn(viteCmd, ["vite", "--port", "5174"], {
  stdio: "inherit",
  shell: process.platform === "win32",
});

function shutdown() {
  api.kill();
  vite.kill();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
api.on("exit", (code) => {
  if (code && code !== 0) process.exit(code);
});
vite.on("exit", (code) => {
  api.kill();
  process.exit(code ?? 0);
});
