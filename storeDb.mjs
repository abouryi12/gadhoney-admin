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

const COLLECTIONS = [
  ["products", "store_products"],
  ["orders", "store_orders"],
  ["harvests", "store_harvests"],
  ["activities", "store_activities"],
];
const TABLE_BY_COLLECTION = new Map(COLLECTIONS);
const MAX_COLLECTION_ITEMS = 100_000;
const MAX_PAYLOAD_BYTES = 1024 * 1024;

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function validateStore(nextStore, { allowMissing = false } = {}) {
  if (!isPlainObject(nextStore)) {
    throw new TypeError("Store data must be an object");
  }

  const store = {};
  for (const [collection] of COLLECTIONS) {
    const value = nextStore[collection];
    if (value === undefined && allowMissing) {
      store[collection] = [];
      continue;
    }
    if (!Array.isArray(value)) {
      throw new TypeError(`Store collection "${collection}" must be an array`);
    }
    if (value.length > MAX_COLLECTION_ITEMS) {
      throw new RangeError(`Store collection "${collection}" is too large`);
    }
    const ids = new Set();
    for (const item of value) {
      if (!isPlainObject(item)) {
        throw new TypeError(`Store collection "${collection}" contains a non-object record`);
      }
      const id = typeof item.id === "string" || typeof item.id === "number"
        ? String(item.id).trim()
        : "";
      if (!id || id.length > 128) {
        throw new TypeError(`Store collection "${collection}" contains a record without a valid id`);
      }
      if (ids.has(id)) {
        throw new TypeError(`Store collection "${collection}" contains duplicate id "${id}"`);
      }
      ids.add(id);
      const payload = JSON.stringify(item);
      if (Buffer.byteLength(payload, "utf8") > MAX_PAYLOAD_BYTES) {
        throw new RangeError(`Store collection "${collection}" contains an oversized record`);
      }
    }
    store[collection] = value;
  }

  const settings = nextStore.settings;
  if (settings === undefined && allowMissing) {
    store.settings = {};
  } else if (!isPlainObject(settings)) {
    throw new TypeError('Store "settings" must be an object');
  } else {
    if (Buffer.byteLength(JSON.stringify(settings), "utf8") > 64 * 1024) {
      throw new RangeError('Store "settings" is too large');
    }
    store.settings = settings;
  }
  return store;
}

export function createStoreDb(dataDir, { filename = "store.db", legacyJsonFile } = {}) {
  if (typeof filename !== "string" || path.basename(filename) !== filename || !filename.endsWith(".db")) {
    throw new TypeError("Store database filename must be a plain .db filename");
  }
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const dbPath = path.join(dataDir, filename);
  const db = new DatabaseSync(dbPath);
  try {
    fs.chmodSync(dataDir, 0o700);
    if (fs.existsSync(dbPath)) fs.chmodSync(dbPath, 0o600);
  } catch {
    // Windows ACLs are managed by the host; POSIX modes are best-effort there.
  }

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
    db.prepare(
      `INSERT INTO ${table} (id, position, payload_json, updated_at) VALUES (?, ?, ?, ?)`
    ).run(String(item.id), position, JSON.stringify(item), now);
  };

  function writeStoreInTransaction(nextStore) {
    const store = validateStore(nextStore);
    const now = new Date().toISOString();
    for (const [collection, table] of COLLECTIONS) {
      db.exec(`DELETE FROM ${table}`);
      store[collection].forEach((item, position) => insertRow(table, item, position, now));
    }
    db.prepare(
      `INSERT INTO store_settings (id, payload_json, updated_at) VALUES (1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`
    ).run(JSON.stringify(store.settings), now);
    return store;
  }

  function inTransaction(work) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch { /* preserve original error */ }
      throw error;
    }
  }

  function writeStore(nextStore) {
    // Validate before opening the transaction so a partial/corrupt object can
    // never erase collections by being coerced to empty arrays.
    const validated = validateStore(nextStore);
    return inTransaction(() => writeStoreInTransaction(validated));
  }

  function parsePayload(payloadJson, label) {
    let parsed;
    try {
      parsed = JSON.parse(payloadJson);
    } catch {
      throw new Error(`Corrupt store data in ${label}: invalid JSON`);
    }
    if (!isPlainObject(parsed)) {
      throw new Error(`Corrupt store data in ${label}: expected an object`);
    }
    return parsed;
  }

  function readCollection(collection) {
    const table = TABLE_BY_COLLECTION.get(collection);
    if (!table) throw new TypeError(`Unknown store collection "${collection}"`);
    return db
      .prepare(`SELECT id, payload_json FROM ${table} ORDER BY position ASC`)
      .all()
      .map((row) => {
        const item = parsePayload(row.payload_json, table);
        if (String(item.id ?? "") !== String(row.id)) {
          throw new Error(`Corrupt store data in ${table}: row id does not match payload id`);
        }
        return item;
      });
  }

  function readSettings() {
    const row = db.prepare("SELECT payload_json FROM store_settings WHERE id = 1").get();
    if (!row) return {};
    return parsePayload(row.payload_json, "store_settings");
  }

  function readCollections(collections) {
    const result = {};
    for (const collection of collections) {
      result[collection] = collection === "settings"
        ? readSettings()
        : readCollection(collection);
    }
    return result;
  }

  function readStore() {
    return {
      products: readCollection("products"),
      orders: readCollection("orders"),
      harvests: readCollection("harvests"),
      activities: readCollection("activities"),
      settings: readSettings(),
    };
  }

  function updateSettings(settings, activity = null) {
    const validated = validateStore({ ...EMPTY_STORE, settings });
    return inTransaction(() => {
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO store_settings (id, payload_json, updated_at) VALUES (1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`
      ).run(JSON.stringify(validated.settings), now);
      if (activity) {
        const validatedActivity = validateStore({
          ...EMPTY_STORE,
          activities: [activity],
        }).activities[0];
        db.prepare("UPDATE store_activities SET position = position + 1").run();
        insertRow("store_activities", validatedActivity, 0, now);
        db.prepare(
          `DELETE FROM store_activities
           WHERE id IN (SELECT id FROM store_activities ORDER BY position ASC LIMIT -1 OFFSET 25)`
        ).run();
      }
      return validated.settings;
    });
  }

  const migrated = db
    .prepare("SELECT migration_key FROM store_migrations WHERE migration_key = ?")
    .get("legacy-store-json-v1");
  if (!migrated) {
    const hasExistingData = COLLECTIONS.some(([, table]) =>
      db.prepare(`SELECT 1 AS found FROM ${table} LIMIT 1`).get()
    ) || Boolean(db.prepare("SELECT 1 AS found FROM store_settings LIMIT 1").get());

    if (hasExistingData) {
      // Existing SQLite data always wins. Marking the migration in the same
      // transaction prevents a later legacy JSON file from replacing it.
      inTransaction(() => {
        db.prepare("INSERT INTO store_migrations (migration_key, applied_at) VALUES (?, ?)")
          .run("legacy-store-json-v1", new Date().toISOString());
      });
    } else if (legacyJsonFile && fs.existsSync(legacyJsonFile)) {
      let legacyStore;
      try {
        legacyStore = validateStore(
          JSON.parse(fs.readFileSync(legacyJsonFile, "utf8")),
          { allowMissing: true }
        );
      } catch (error) {
        throw new Error(`Could not migrate legacy store data: ${error.message}`);
      }
      const legacyBackup = `${legacyJsonFile}.pre-sqlite-${Date.now()}.bak`;
      fs.copyFileSync(legacyJsonFile, legacyBackup);
      try { fs.chmodSync(legacyBackup, 0o600); } catch { /* best effort */ }
      inTransaction(() => {
        writeStoreInTransaction(legacyStore);
        db.prepare("INSERT INTO store_migrations (migration_key, applied_at) VALUES (?, ?)")
          .run("legacy-store-json-v1", new Date().toISOString());
      });
    } else {
      inTransaction(() => {
        writeStoreInTransaction(EMPTY_STORE);
        db.prepare("INSERT INTO store_migrations (migration_key, applied_at) VALUES (?, ?)")
          .run("legacy-store-json-v1", new Date().toISOString());
      });
    }
  }

  return {
    dbPath,
    readStore,
    readCollections,
    readProducts: () => readCollection("products"),
    readOrders: () => readCollection("orders"),
    readSettings,
    writeStore,
    updateSettings,
    close: () => db.close(),
  };
}
