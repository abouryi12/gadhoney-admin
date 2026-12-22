import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const apiOnly = process.argv.includes("--api-only");

// Explicit local-development entry point. It never relies on credentials
// embedded in server.mjs: strong ephemeral credentials are generated for this
// process unless the developer supplied their own through the environment.
function readLocalEnvFile() {
  const values = {};
  try {
    for (const line of fs.readFileSync(path.join(__dirname, ".env"), "utf8").split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!match) continue;
      let value = match[2].trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      values[match[1]] = value;
    }
  } catch {
    // A missing local .env is fine; ephemeral credentials are generated below.
  }
  return values;
}

const fileEnv = readLocalEnvFile();
const configuredPassword = process.env.ADMIN_PASSWORD || fileEnv.ADMIN_PASSWORD || "";
const configuredSecret = process.env.ADMIN_TOKEN_SECRET || fileEnv.ADMIN_TOKEN_SECRET || "";
const generatedPassword = configuredPassword.length < 16;
const env = {
  ...process.env,
  NODE_ENV: "development",
  GAD_HONEY_LOCAL_DEV: "1",
  ADMIN_USERNAME: process.env.ADMIN_USERNAME || fileEnv.ADMIN_USERNAME || "admin",
  ADMIN_PASSWORD: generatedPassword ? crypto.randomBytes(24).toString("base64url") : configuredPassword,
  ADMIN_TOKEN_SECRET: Buffer.byteLength(configuredSecret) >= 32 ? configuredSecret : crypto.randomBytes(48).toString("base64url"),
  API_PORT: process.env.API_PORT || fileEnv.API_PORT || "4000",
};

const children = [];
function start(label, args) {
  const child = spawn(process.execPath, args, {
    cwd: __dirname,
    env,
    stdio: "inherit",
  });
  children.push(child);
  child.on("exit", (code, signal) => {
    if (shuttingDown) return;
    console.error(`${label} exited (${signal || code}); stopping local development processes.`);
    shutdown(code || 1);
  });
  return child;
}

let shuttingDown = false;
function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) child.kill("SIGTERM");
  }
  setTimeout(() => process.exit(code), 300).unref();
}

process.once("SIGINT", () => shutdown(0));
process.once("SIGTERM", () => shutdown(0));

console.log("Gad Honey explicit local development mode (API binds to 127.0.0.1).");
console.log(`Admin username: ${env.ADMIN_USERNAME}`);
if (generatedPassword) {
  console.log(`Ephemeral admin password for this run: ${env.ADMIN_PASSWORD}`);
} else {
  console.log("Using the configured local ADMIN_PASSWORD.");
}

start("API", ["server.mjs"]);

if (!apiOnly) {
  const viteEntry = path.join(__dirname, "node_modules", "vite", "bin", "vite.js");
  if (fs.existsSync(viteEntry)) {
    start("Admin UI", [viteEntry, "--host", "127.0.0.1", "--port", "5174"]);
  } else {
    console.warn("Vite is not installed in this copy; API only. Run npm install, then npm run dev again for the admin UI.");
  }
}
