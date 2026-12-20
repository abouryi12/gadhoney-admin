import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const projectDir = path.resolve(scriptsDir, "..");
const legacyStorePath = path.join(projectDir, "data", "store.json");
const legacyUploadsPath = path.join(projectDir, "data", "uploads");
const seedDir = path.join(scriptsDir, "legacy-products");
const seedProductsPath = path.join(seedDir, "products.json");
const seedUploadsPath = path.join(seedDir, "uploads");

if (!fs.existsSync(legacyStorePath)) {
  throw new Error(`Legacy store was not found: ${legacyStorePath}`);
}

const legacyStore = JSON.parse(fs.readFileSync(legacyStorePath, "utf8"));
const products = Array.isArray(legacyStore.products) ? legacyStore.products : [];

if (!products.length) {
  throw new Error("No products were found in the legacy store.");
}

fs.mkdirSync(seedUploadsPath, { recursive: true });
fs.writeFileSync(seedProductsPath, `${JSON.stringify(products, null, 2)}\n`);

for (const product of products) {
  const imageName = String(product.image || "").replace(/^\/uploads\//, "");
  if (!imageName) continue;
  const source = path.join(legacyUploadsPath, imageName);
  const destination = path.join(seedUploadsPath, imageName);
  if (!fs.existsSync(source)) {
    throw new Error(`Image for "${product.titleAr}" was not found: ${source}`);
  }
  fs.copyFileSync(source, destination);
}

console.log(`Prepared ${products.length} products and their images in ${seedDir}`);
