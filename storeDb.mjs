import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const EMPTY_STORE = {
  products: [],
  orders: [],
  harvests: [],
  activities: [],
  settings: {},
};

function safeArray(value) {
  return Array.isArray(value) ? value : [];
}

function safeObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

export function createStoreDb(dataDir, { filename = "store.db", legacyJsonFile } = {}) {
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, filename);
  const db = new DatabaseSync(dbPath);

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS store_migrations (
      migration_key TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS store_products (
      id TEXT PRIMARY KEY,
      position INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS store_orders (
      id TEXT PRIMARY KEY,
      position INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS store_harvests (
      id TEXT PRIMARY KEY,
      position INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS store_activities (
      id TEXT PRIMARY KEY,
      position INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS store_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_store_orders_position ON store_orders(position);
    CREATE INDEX IF NOT EXISTS idx_store_products_position ON store_products(position);
  `);

  const insertRow = (table, item, position, now) => {
    const id = String(item?.id || `${table}-${position}`);
    db.prepare(
      `INSERT INTO ${table} (id, position, payload_json, updated_at) VALUES (?, ?, ?, ?)`
    ).run(id, position, JSON.stringify(item), now);
  };

  function writeStore(nextStore) {
    const store = {
      products: safeArray(nextStore?.products),
      orders: safeArray(nextStore?.orders),
      harvests: safeArray(nextStore?.harvests),
      activities: safeArray(nextStore?.activities),
      settings: safeObject(nextStore?.settings),
    };
    const now = new Date().toISOString();
    const collections = [
      ["store_products", store.products],
      ["store_orders", store.orders],
      ["store_harvests", store.harvests],
      ["store_activities", store.activities],
    ];

    db.exec("BEGIN IMMEDIATE");
    try {
      for (const [table, items] of collections) {
        db.exec(`DELETE FROM ${table}`);
        items.forEach((item, position) => insertRow(table, item, position, now));
      }
      db.prepare(
        `INSERT INTO store_settings (id, payload_json, updated_at) VALUES (1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`
      ).run(JSON.stringify(store.settings), now);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  function readCollection(table) {
    return db
      .prepare(`SELECT payload_json FROM ${table} ORDER BY position ASC`)
      .all()
      .map((row) => {
        try {
          return JSON.parse(row.payload_json);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  }

  function readStore() {
    const settingsRow = db.prepare("SELECT payload_json FROM store_settings WHERE id = 1").get();
    let settings = {};
    if (settingsRow?.payload_json) {
      try {
        settings = safeObject(JSON.parse(settingsRow.payload_json));
      } catch {
        settings = {};
      }
    }
    return {
      products: readCollection("store_products"),
      orders: readCollection("store_orders"),
      harvests: readCollection("store_harvests"),
      activities: readCollection("store_activities"),
      settings,
    };
  }

  const migrated = db
    .prepare("SELECT migration_key FROM store_migrations WHERE migration_key = ?")
    .get("legacy-store-json-v1");
  const hasRows = db.prepare("SELECT 1 AS found FROM store_products LIMIT 1").get();

  if (!migrated && !hasRows && legacyJsonFile && fs.existsSync(legacyJsonFile)) {
    const legacyBackup = `${legacyJsonFile}.pre-sqlite-${Date.now()}.bak`;
    fs.copyFileSync(legacyJsonFile, legacyBackup);
    try {
      writeStore(JSON.parse(fs.readFileSync(legacyJsonFile, "utf8")));
    } catch (error) {
      throw new Error(`Could not migrate legacy store data: ${error.message}`);
    }
    db.prepare("INSERT INTO store_migrations (migration_key, applied_at) VALUES (?, ?)")
      .run("legacy-store-json-v1", new Date().toISOString());
  } else if (!migrated) {
    if (!hasRows) writeStore(EMPTY_STORE);
    db.prepare("INSERT INTO store_migrations (migration_key, applied_at) VALUES (?, ?)")
      .run("legacy-store-json-v1", new Date().toISOString());
  }

  return { dbPath, readStore, writeStore, close: () => db.close() };
}
