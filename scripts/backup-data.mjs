import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = process.env.DATA_DIR
  ? path.resolve(rootDir, process.env.DATA_DIR)
  : path.join(rootDir, "data");
const backupDir = process.env.BACKUP_DIR
  ? path.resolve(rootDir, process.env.BACKUP_DIR)
  : path.join(dataDir, "backups");
const stamp = new Date().toISOString().replace(/[:.]/g, "-");

fs.mkdirSync(backupDir, { recursive: true });

for (const filename of ["store.db", "analytics.db"]) {
  const source = path.join(dataDir, filename);
  if (!fs.existsSync(source)) continue;

  const db = new DatabaseSync(source);
  db.exec("PRAGMA wal_checkpoint(FULL)");
  db.close();

  const target = path.join(backupDir, `${path.basename(filename, ".db")}-${stamp}.db`);
  fs.copyFileSync(source, target);
  console.log(`Backed up ${filename} → ${target}`);
}
