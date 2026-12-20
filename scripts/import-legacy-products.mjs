import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createStoreDb } from "../storeDb.mjs";

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const projectDir = path.resolve(scriptsDir, "..");

function loadLocalEnv() {
  const envPath = path.join(projectDir, ".env");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const equalsAt = trimmed.indexOf("=");
    if (equalsAt === -1) continue;
    const key = trimmed.slice(0, equalsAt).trim();
    let value = trimmed.slice(equalsAt + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadLocalEnv();

const seedDir = path.join(scriptsDir, "legacy-products");
const productsPath = path.join(seedDir, "products.json");
const sourceUploadsDir = path.join(seedDir, "uploads");
const dataDir = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(projectDir, "data");
const backupDir = process.env.BACKUP_DIR
  ? path.resolve(process.env.BACKUP_DIR)
  : path.join(dataDir, "backups");

if (!fs.existsSync(productsPath)) {
  throw new Error(`Product seed was not found: ${productsPath}`);
}

const legacyProducts = JSON.parse(fs.readFileSync(productsPath, "utf8"));
if (!Array.isArray(legacyProducts) || !legacyProducts.length) {
  throw new Error("The product seed is empty or invalid.");
}

const normalizeTitle = (value) => String(value || "").trim().replace(/\s+/g, " ").toLocaleLowerCase("ar-EG");
const uploadsDir = path.join(dataDir, "uploads");
fs.mkdirSync(uploadsDir, { recursive: true });

const storeDb = createStoreDb(dataDir, {
  filename: "store.db",
  legacyJsonFile: path.join(dataDir, "store.json"),
});
const store = storeDb.readStore();
const existingIds = new Set(store.products.map((product) => String(product.id)));
const existingTitles = new Set(store.products.map((product) => normalizeTitle(product.titleAr)));
const additions = legacyProducts.filter((product) =>
  !existingIds.has(String(product.id)) && !existingTitles.has(normalizeTitle(product.titleAr))
);

if (additions.length) {
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  if (fs.existsSync(storeDb.dbPath)) {
    fs.copyFileSync(storeDb.dbPath, path.join(backupDir, `store-before-product-import-${stamp}.db`));
  }

  for (const product of additions) {
    const imageName = String(product.image || "").replace(/^\/uploads\//, "");
    if (!imageName) continue;
    const source = path.join(sourceUploadsDir, imageName);
    const destination = path.join(uploadsDir, imageName);
    if (!fs.existsSync(source)) {
      throw new Error(`Image for "${product.titleAr}" was not found in the seed.`);
    }
    if (!fs.existsSync(destination)) fs.copyFileSync(source, destination);
  }

  storeDb.writeStore({ ...store, products: [...store.products, ...additions] });
}

storeDb.close();
console.log(JSON.stringify({ added: additions.length, skipped: legacyProducts.length - additions.length, totalProducts: store.products.length + additions.length }));
