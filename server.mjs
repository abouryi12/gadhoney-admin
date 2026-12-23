import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createAnalyticsDb } from "./analyticsDb.mjs";
import { createStoreDb } from "./storeDb.mjs";
import { createTelegramAdminBot } from "./telegramBot.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function loadLocalEnv() {
  const envPath = path.join(__dirname, ".env");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadLocalEnv();

const NODE_ENV = String(process.env.NODE_ENV || "").trim().toLowerCase();
const IS_PROD = NODE_ENV === "production";
// Local development must be opted into explicitly. Merely omitting NODE_ENV
// (a common deployment mistake) must never enable development credentials or
// permissive CORS.
const IS_LOCAL_DEV =
  NODE_ENV === "development" &&
  String(process.env.GAD_HONEY_LOCAL_DEV || "").trim() === "1";
const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(__dirname, process.env.DATA_DIR)
  : path.join(__dirname, "data");
const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
const DATA_FILE = path.join(DATA_DIR, "store.json");
const PORT = Number(process.env.API_PORT || 4000);
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  throw new Error("API_PORT must be an integer between 1 and 65535");
}
function boundedEnvNumber(name, fallback, min, max, { integer = false } = {}) {
  const raw = process.env[name];
  const value = raw === undefined || raw === "" ? fallback : Number(raw);
  if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new Error(`${name} must be ${integer ? "an integer " : ""}between ${min} and ${max}`);
  }
  return value;
}
const ORDER_RESERVATION_TTL_MS =
  boundedEnvNumber("ORDER_RESERVATION_TTL_HOURS", 6, 0.25, 72) * 3600 * 1000;
const MAX_GUEST_ORDER_UNITS = boundedEnvNumber("MAX_GUEST_ORDER_UNITS", 25, 1, 100, { integer: true });
const MAX_ACTIVE_RESERVED_UNITS_PER_PHONE =
  boundedEnvNumber("MAX_ACTIVE_RESERVED_UNITS_PER_PHONE", 25, 1, 500, { integer: true });
const MAX_ACTIVE_RESERVED_UNITS_PER_IP =
  boundedEnvNumber("MAX_ACTIVE_RESERVED_UNITS_PER_IP", 50, 1, 1000, { integer: true });
const MAX_ACTIVE_ORDERS_PER_PHONE =
  boundedEnvNumber("MAX_ACTIVE_ORDERS_PER_PHONE", 3, 1, 50, { integer: true });
const MAX_ACTIVE_ORDERS_PER_IP =
  boundedEnvNumber("MAX_ACTIVE_ORDERS_PER_IP", 6, 1, 100, { integer: true });
const MAX_UPLOAD_TOTAL_BYTES =
  boundedEnvNumber("MAX_UPLOAD_TOTAL_MB", 500, 10, 100_000, { integer: true }) * 1024 * 1024;
const ORDER_STATUSES = [
  "طلب جديد",
  "تم التأكيد",
  "تم الشحن",
  "تم التسليم",
  "مرتجع",
  "ملغي",
];
const RELEASED_ORDER_STATUSES = new Set(["ملغي", "مرتجع"]);
const ORDER_STATUS_TRANSITIONS = {
  "طلب جديد": ["تم التأكيد", "تم الشحن", "تم التسليم", "ملغي"],
  "تم التأكيد": ["طلب جديد", "تم الشحن", "تم التسليم", "ملغي"],
  "تم الشحن": ["تم التسليم", "مرتجع", "ملغي"],
  "تم التسليم": ["مرتجع"],
  "مرتجع": ["طلب جديد"],
  "ملغي": ["طلب جديد"],
};

function normalizeOrderStatus(status) {
  return status === "قيد التجهيز" ? "طلب جديد" : status;
}

const EGYPT_GOVERNORATES = new Set([
  "القاهرة", "Cairo", "الجيزة", "Giza", "الإسكندرية", "Alexandria",
  "الدقهلية", "Dakahlia", "الشرقية", "Sharqia", "المنوفية", "Monufia",
  "القليوبية", "Qalyubia", "البحيرة", "Beheira", "الغربية", "Gharbia",
  "كفر الشيخ", "Kafr El Sheikh", "دمياط", "Damietta", "بورسعيد", "Port Said",
  "الإسماعيلية", "Ismailia", "السويس", "Suez", "الفيوم", "Faiyum",
  "بني سويف", "Beni Suef", "المنيا", "Minya", "أسيوط", "Asyut",
  "سوهاج", "Sohag", "قنا", "Qena", "الأقصر", "Luxor", "أسوان", "Aswan",
  "البحر الأحمر", "Red Sea", "الوادي الجديد", "New Valley", "مطروح", "Matrouh",
  "شمال سيناء", "North Sinai", "جنوب سيناء", "South Sinai",
]);
const TELEGRAM_BOT_TOKEN = String(process.env.TELEGRAM_BOT_TOKEN || "").trim();
const TELEGRAM_CHAT_ID = String(process.env.TELEGRAM_CHAT_ID || "").trim();
const TELEGRAM_ALLOWED_CHAT_IDS = String(process.env.TELEGRAM_ALLOWED_CHAT_IDS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const TELEGRAM_BOT_POLLING = String(process.env.TELEGRAM_BOT_POLLING || "").toLowerCase() === "true";
const TELEGRAM_ALLOWED_USER_IDS = String(process.env.TELEGRAM_ALLOWED_USER_IDS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const TELEGRAM_TIMEZONE = String(process.env.TELEGRAM_TIMEZONE || "Africa/Cairo").trim();
const ADMIN_APP_URL = String(process.env.ADMIN_APP_URL || "").trim().replace(/\/+$/, "");

// Auth configuration is fail-closed in every environment. dev.mjs supplies
// ephemeral strong credentials for explicit local development; this module
// itself contains no default password or derivable token secret.
const ADMIN_USERNAME = String(process.env.ADMIN_USERNAME || (IS_LOCAL_DEV ? "admin" : "")).trim();
const ADMIN_PASSWORD = String(process.env.ADMIN_PASSWORD || "");
const ADMIN_TOKEN_SECRET = String(process.env.ADMIN_TOKEN_SECRET || "");
const ADMIN_TOKEN_TTL_HOURS = boundedEnvNumber("ADMIN_TOKEN_TTL_HOURS", 12, 0.25, 24);
const ADMIN_TOKEN_TTL_MS = ADMIN_TOKEN_TTL_HOURS * 3600 * 1000;
{
  const problems = [];
  if (!/^[A-Za-z0-9._-]{3,64}$/.test(ADMIN_USERNAME)) problems.push("ADMIN_USERNAME is missing or invalid");
  if (ADMIN_PASSWORD.length < 16 || ADMIN_PASSWORD.length > 512) {
    problems.push("ADMIN_PASSWORD must be 16-512 characters");
  }
  if (["gadhoney-dev", "admin", "password", "changeme"].includes(ADMIN_PASSWORD.toLowerCase())) {
    problems.push("ADMIN_PASSWORD must not be a known/default password");
  }
  if (Buffer.byteLength(ADMIN_TOKEN_SECRET, "utf8") < 32) {
    problems.push("ADMIN_TOKEN_SECRET must be at least 32 bytes of random secret");
  }
  if (problems.length) {
    throw new Error(
      `Refusing to start with unsafe admin configuration: ${problems.join("; ")}. ` +
      "Set strong ADMIN_USERNAME, ADMIN_PASSWORD and ADMIN_TOKEN_SECRET, or run explicit local development via dev.mjs."
    );
  }
}

const ALLOWED_ORIGINS = new Set(
  (process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean)
);

for (const origin of ALLOWED_ORIGINS) {
  let parsed;
  try { parsed = new URL(origin); } catch { throw new Error(`Invalid ALLOWED_ORIGINS entry: ${origin}`); }
  const isLocal = ["localhost", "127.0.0.1", "::1"].includes(parsed.hostname);
  if (parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash ||
      (parsed.protocol !== "https:" && !(IS_LOCAL_DEV && isLocal && parsed.protocol === "http:"))) {
    throw new Error(`ALLOWED_ORIGINS must contain exact HTTPS origins (HTTP only for explicit local dev): ${origin}`);
  }
}

const analyticsDb = createAnalyticsDb(
  DATA_DIR,
  process.env.ANALYTICS_DB_FILENAME || "analytics.db"
);
const storeDb = createStoreDb(DATA_DIR, {
  filename: process.env.STORE_DB_FILENAME || "store.db",
  legacyJsonFile: DATA_FILE,
});

// Lightweight in-memory sliding-window rate limiter
const rateBuckets = new Map();
let lastRateCleanupAt = 0;
function isRateLimited(key, maxRequests, windowMs) {
  const now = Date.now();
  if (now - lastRateCleanupAt > 60_000) {
    lastRateCleanupAt = now;
    for (const [bucketKey, bucket] of rateBuckets) {
      if (now > bucket.resetAt) rateBuckets.delete(bucketKey);
    }
  }
  const entry = rateBuckets.get(key);
  if (!entry || now > entry.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return false;
  }
  entry.count += 1;
  return entry.count > maxRequests;
}

function isLoopbackAddress(address) {
  const value = String(address || "").toLowerCase();
  return value === "::1" || value === "127.0.0.1" || value.startsWith("::ffff:127.");
}

function getClientIp(req) {
  const remoteAddress = req.socket?.remoteAddress || "unknown";
  // Caddy runs on this host and appends the real peer as the LAST
  // X-Forwarded-For entry. Only trust that header from loopback, so a
  // direct client cannot spoof its rate-limit identity.
  if (isLoopbackAddress(remoteAddress)) {
    const forwarded = String(req.headers["x-forwarded-for"] || "")
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    const candidate = forwarded[forwarded.length - 1];
    if (candidate && /^[0-9a-fA-F:.]{3,45}$/.test(candidate)) return candidate;
  }
  return remoteAddress;
}

function normalizeEgyptianMobile(value) {
  return String(value || "").replace(/[^0-9]/g, "");
}

function isEgyptianMobile(value) {
  return /^01\d{9}$/.test(value);
}

function normalizeWhatsAppContact(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (!digits) return "";
  if (isEgyptianMobile(digits)) return `2${digits}`;
  if (/^201\d{9}$/.test(digits)) return digits;
  return null;
}

function isValidProfileImageUrl(value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (trimmed.length > 500) return false;
  if (/^\/uploads\/[a-zA-Z0-9._-]+$/.test(trimmed)) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function applyOrderStatusUpdate(orderId, nextStatus, rawNote) {
  const store = readStore();
  const idx = store.orders.findIndex((o) => o.id === orderId);
  if (idx === -1) return { status: 404, error: "Order not found" };

  const currentOrder = store.orders[idx];
  const normalizedNext = normalizeOrderStatus(nextStatus);
  if (!ORDER_STATUSES.includes(normalizedNext)) {
    return { status: 400, error: "Invalid order status" };
  }

  const nowIso = new Date().toISOString();
  const prevStatus = normalizeOrderStatus(currentOrder.status);
  if (normalizedNext !== prevStatus) {
    const allowedNext = ORDER_STATUS_TRANSITIONS[prevStatus] || [];
    if (!allowedNext.includes(normalizedNext)) {
      return {
        status: 400,
        error: `لا يمكن تغيير حالة الطلب من «${prevStatus}» إلى «${normalizedNext}» مباشرة`,
      };
    }
  }

  const history = Array.isArray(currentOrder.statusHistory)
    ? [...currentOrder.statusHistory]
    : [
        {
          previousStatus: null,
          newStatus: prevStatus,
          timestamp: currentOrder.createdAt || nowIso,
          note: "حالة ابتدائية محفوظة قبل إضافة سجل التغييرات",
        },
      ];

  const adminNote =
    typeof rawNote === "string" && rawNote.trim()
      ? rawNote.trim().slice(0, 300)
      : undefined;

  if (normalizedNext !== prevStatus || adminNote) {
    history.push({
      previousStatus: prevStatus,
      newStatus: normalizedNext,
      timestamp: nowIso,
      ...(adminNote ? { note: adminNote } : {}),
    });
  }

  // Restore or re-deduct stock idempotently when moving across active <-> cancelled/returned
  const wasReleased = RELEASED_ORDER_STATUSES.has(prevStatus);
  const isNowReleased = RELEASED_ORDER_STATUSES.has(normalizedNext);
  let stockRestored = Boolean(currentOrder.stockRestored);
  let stockChangedNote = "";

  if (isNowReleased && !stockRestored) {
    for (const item of currentOrder.items || []) {
      const prod = store.products.find((p) => String(p.id) === String(item.id));
      if (prod) {
        const qty = Math.max(0, Math.floor(Number(item.quantity) || 0));
        prod.stock = Math.max(0, Math.floor(Number(prod.stock) || 0) + qty);
      }
    }
    stockRestored = true;
    stockChangedNote = "تم إرجاع الكمية للمخزون تلقائياً";
  } else if (!isNowReleased && stockRestored) {
    const requiredByProduct = new Map();
    for (const item of currentOrder.items || []) {
      const qty = Number(item.quantity);
      if (!Number.isInteger(qty) || qty <= 0) {
        return { status: 409, error: "لا يمكن إعادة تفعيل الطلب لأن كمية أحد المنتجات غير صالحة" };
      }
      requiredByProduct.set(String(item.id), (requiredByProduct.get(String(item.id)) || 0) + qty);
    }
    for (const [productId, qty] of requiredByProduct) {
      const prod = store.products.find((p) => String(p.id) === productId);
      const available = prod ? Math.floor(Number(prod.stock) || 0) : 0;
      if (!prod || qty > available) {
        return {
          status: 409,
          error: `لا يمكن إعادة تفعيل الطلب لأن مخزون «${prod?.titleAr || productId}» غير كافٍ`,
        };
      }
    }
    for (const item of currentOrder.items || []) {
      const prod = store.products.find((p) => String(p.id) === String(item.id));
      if (prod) {
        const qty = Math.max(0, Math.floor(Number(item.quantity) || 0));
        prod.stock = Math.max(0, Math.floor(Number(prod.stock) || 0) - qty);
      }
    }
    stockRestored = false;
    stockChangedNote = "تم خصم الكمية من المخزون مجدداً";
  }

  const stockReservation = isNowReleased
    ? {
        ...(isPlainObject(currentOrder.stockReservation) ? currentOrder.stockReservation : {}),
        status: "released",
        releasedAt: nowIso,
        expiresAt: null,
      }
    : normalizedNext === "طلب جديد"
      ? {
          ...(isPlainObject(currentOrder.stockReservation) ? currentOrder.stockReservation : {}),
          status: "reserved",
          reservedAt: currentOrder.stockReservation?.reservedAt || nowIso,
          expiresAt: new Date(Date.now() + ORDER_RESERVATION_TTL_MS).toISOString(),
        }
      : {
          ...(isPlainObject(currentOrder.stockReservation) ? currentOrder.stockReservation : {}),
          status: "confirmed",
          confirmedAt: nowIso,
          expiresAt: null,
        };
  store.orders[idx] = {
    ...currentOrder,
    status: normalizedNext,
    statusHistory: history.slice(-100),
    stockRestored,
    stockReservation,
    updatedAt: nowIso,
  };
  addActivity(
    store,
    `تم تحديث حالة الطلب ${store.orders[idx].orderNumber} إلى «${normalizedNext}»${stockChangedNote ? ` • ${stockChangedNote}` : ""}`
  );
  writeStore(store);

  if (normalizedNext !== prevStatus) {
    analyticsDb.recordServerEvent({
      eventName: "order_status_changed",
      sessionId: currentOrder.sessionId,
      path: "/admin/orders",
      metadata: {
        orderId: currentOrder.id,
        orderNumber: currentOrder.orderNumber,
        previousStatus: prevStatus,
        newStatus: normalizedNext,
        totalEgp: currentOrder.totalEgp,
      },
      createdAt: nowIso,
    });
  }

  return { status: 200, order: store.orders[idx], stockChangedNote };
}

const telegramBot = createTelegramAdminBot({
  botToken: TELEGRAM_BOT_TOKEN,
  primaryChatId: TELEGRAM_CHAT_ID,
  allowedChatIds: TELEGRAM_ALLOWED_CHAT_IDS,
  allowedUserIds: TELEGRAM_ALLOWED_USER_IDS,
  stateFile: path.join(DATA_DIR, "telegram-update-offset.json"),
  adminAppUrl: ADMIN_APP_URL,
  pollingEnabled: TELEGRAM_BOT_POLLING,
  timeZone: TELEGRAM_TIMEZONE,
  readStore,
  analyticsDb,
  orderStatusTransitions: ORDER_STATUS_TRANSITIONS,
  updateOrderStatus: applyOrderStatusUpdate,
});

const DEFAULT_CONTACT_SETTINGS = {
  whatsappNumber: "",
  facebookUrl: "https://www.facebook.com/share/1A68JDmeHz/",
  shippingFeeEgp: 0,
};

function normalizeShippingFeeEgp(value) {
  if (value === undefined || value === null || value === "") return null;
  const fee = Number(value);
  if (!Number.isFinite(fee) || fee < 0 || fee > 100000) return null;
  return Math.round(fee * 100) / 100;
}

function isAllowedFacebookUrl(value) {
  try {
    const parsed = new URL(String(value || "").trim());
    const host = parsed.hostname.toLowerCase();
    return (
      parsed.protocol === "https:" &&
      (host === "facebook.com" || host.endsWith(".facebook.com") || host === "m.me")
    );
  } catch {
    return false;
  }
}

function getStoreSettings(store) {
  const s = store?.settings && typeof store.settings === "object" ? store.settings : {};
  return {
    whatsappNumber: String(s.whatsappNumber || "").trim(),
    facebookUrl: isAllowedFacebookUrl(s.facebookUrl)
      ? String(s.facebookUrl).trim()
      : DEFAULT_CONTACT_SETTINGS.facebookUrl,
    shippingFeeEgp: normalizeShippingFeeEgp(s.shippingFeeEgp) ?? 0,
  };
}

const INITIAL_STORE = {
  products: [],
  orders: [],
  harvests: [],
  activities: [],
  settings: { ...DEFAULT_CONTACT_SETTINGS },
};

function ensureStore() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
}


function normalizeOrders(orders) {
  return orders.map((order) =>
    order && order.status === "قيد التجهيز" ? { ...order, status: "طلب جديد" } : order
  );
}

function releaseExpiredReservationsInStore(store, now = Date.now()) {
  let changed = false;
  for (const order of store.orders) {
    const reservation = isPlainObject(order.stockReservation) ? order.stockReservation : null;
    if (
      normalizeOrderStatus(order.status) !== "طلب جديد" ||
      !reservation ||
      reservation.status !== "reserved" ||
      order.stockRestored ||
      !Number.isFinite(Date.parse(reservation.expiresAt)) ||
      Date.parse(reservation.expiresAt) > now
    ) continue;
    for (const item of Array.isArray(order.items) ? order.items : []) {
      const prod = store.products.find((p) => String(p.id) === String(item.id));
      const qty = Number(item.quantity);
      if (prod && Number.isInteger(qty) && qty > 0) {
        prod.stock = Math.max(0, Math.floor(Number(prod.stock) || 0) + qty);
      }
    }
    order.stockRestored = true;
    order.stockReservation = {
      ...reservation,
      status: "released",
      releasedAt: new Date(now).toISOString(),
      releaseReason: "reservation_expired",
      expiresAt: null,
    };
    order.updatedAt = new Date(now).toISOString();
    changed = true;
  }
  if (changed) {
    store.activities.unshift({
      id: `act-${crypto.randomUUID()}`,
      text: "تم تحرير مخزون طلبات جديدة انتهت مدة حجزها دون تأكيد",
      timeLabel: "الآن",
      createdAt: new Date(now).toISOString(),
    });
    store.activities = store.activities.slice(0, 25);
  }
  return changed;
}

let lastReservationSweepAt = 0;
function sweepExpiredReservations(force = false) {
  const now = Date.now();
  if (!force && now - lastReservationSweepAt < 60_000) return false;
  lastReservationSweepAt = now;
  ensureStore();
  const partial = storeDb.readCollections(["products", "orders", "harvests", "activities", "settings"]);
  partial.orders = normalizeOrders(partial.orders);
  if (!releaseExpiredReservationsInStore(partial, now)) return false;
  storeDb.writeStore(partial);
  return true;
}

function readStore() {
  ensureStore();
  const store = storeDb.readStore();
  store.orders = normalizeOrders(store.orders);
  if (releaseExpiredReservationsInStore(store)) {
    lastReservationSweepAt = Date.now();
    storeDb.writeStore(store);
  }
  return store;
}

function readStoreCollections(collections) {
  ensureStore();
  if (collections.includes("products") || collections.includes("orders")) {
    sweepExpiredReservations();
  }
  const result = storeDb.readCollections(collections);
  if (Array.isArray(result.orders)) result.orders = normalizeOrders(result.orders);
  return result;
}

function writeStore(data) {
  ensureStore();
  storeDb.writeStore(data);
}

function isOriginAllowed(origin) {
  if (!origin) return true; // same-origin / server-to-server / curl
  const normalized = origin.replace(/\/+$/, "");
  if (ALLOWED_ORIGINS.has(normalized)) return true;
  if (IS_LOCAL_DEV) {
    return /^http:\/\/(localhost|127\.0\.0\.1|\[::1\]):(5173|5174|4173|4174)$/.test(normalized);
  }
  return false;
}

function corsHeadersFor(req) {
  const origin = req.headers.origin;
  const headers = {
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "X-Content-Type-Options": "nosniff",
  };
  if (origin && isOriginAllowed(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function sendJson(res, status, payload, req) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Pragma": "no-cache",
    ...(req ? corsHeadersFor(req) : {}),
  });
  res.end(JSON.stringify(payload));
}


function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}
function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function requireObjectBody(body) {
  if (!isPlainObject(body)) throw httpError(400, "JSON body must be an object");
  return body;
}
function safeDecodePathSegment(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw httpError(400, "Malformed URL encoding");
  }
}
function optionalString(body, field, maxLength, { required = false, trim = true } = {}) {
  const value = body[field];
  if (value === undefined || value === null || value === "") {
    if (required) throw httpError(400, `${field} is required`);
    return undefined;
  }
  if (typeof value !== "string") throw httpError(400, `${field} must be a string`);
  const clean = trim ? value.trim() : value;
  if (required && !clean) throw httpError(400, `${field} is required`);
  if (clean.length > maxLength) throw httpError(400, `${field} is too long`);
  return clean;
}
function optionalBoundedNumber(body, field, { min, max, integer = false, required = false } = {}) {
  const value = body[field];
  if (value === undefined || value === null || value === "") {
    if (required) throw httpError(400, `${field} is required`);
    return undefined;
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max ||
      (integer && !Number.isInteger(value))) {
    throw httpError(400, `${field} must be ${integer ? "a whole " : ""}number between ${min} and ${max}`);
  }
  return value;
}
function optionalBoolean(body, field) {
  const value = body[field];
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") throw httpError(400, `${field} must be a boolean`);
  return value;
}

function parseBody(req, maxBytes = 1024 * 1024, { allowTextPlain = false } = {}) {
  return new Promise((resolve, reject) => {
    const contentType = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    const declaredLength = Number(req.headers["content-length"] || 0);
    if (declaredLength > 0 && contentType !== "application/json" &&
        !(allowTextPlain && contentType === "text/plain")) {
      req.resume();
      reject(httpError(415, "Content-Type must be application/json"));
      return;
    }
    const chunks = [];
    let bytes = 0;
    let tooLarge = false;
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    req.on("data", (chunk) => {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        // Keep draining (discarding) so the client receives a clean 413
        // instead of a reset socket. The request timeout bounds abuse.
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      if (!tooLarge) chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      if (tooLarge) {
        reject(httpError(413, "Payload too large"));
        return;
      }
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw.trim()) {
        resolve({});
        return;
      }
      if (contentType !== "application/json" && !(allowTextPlain && contentType === "text/plain")) {
        reject(httpError(415, "Content-Type must be application/json"));
        return;
      }
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch {
        reject(httpError(400, "Invalid JSON body"));
        return;
      }
      if (!isPlainObject(parsed)) {
        reject(httpError(400, "JSON body must be an object"));
        return;
      }
      resolve(parsed);
    });
    req.on("error", fail);
    req.on("aborted", () => fail(httpError(400, "Request body was aborted")));
  });
}


const REVOKED_SESSIONS_FILE = path.join(DATA_DIR, "admin-revoked-sessions.json");
let revokedSessions = new Map();
function loadRevokedSessions() {
  try {
    if (!fs.existsSync(REVOKED_SESSIONS_FILE)) return;
    const parsed = JSON.parse(fs.readFileSync(REVOKED_SESSIONS_FILE, "utf8"));
    if (!Array.isArray(parsed)) throw new Error("expected an array");
    const now = Date.now();
    revokedSessions = new Map(
      parsed
        .filter((entry) => entry && typeof entry.jti === "string" && Number(entry.exp) > now)
        .map((entry) => [entry.jti, Number(entry.exp)])
    );
  } catch (error) {
    // Fail closed rather than silently resurrecting revoked sessions.
    throw new Error(`Could not load revoked admin sessions: ${error.message}`);
  }
}
function persistRevokedSessions() {
  ensureStore();
  const now = Date.now();
  const entries = [...revokedSessions.entries()]
    .filter(([, exp]) => exp > now)
    .map(([jti, exp]) => ({ jti, exp }));
  revokedSessions = new Map(entries.map(({ jti, exp }) => [jti, exp]));
  const tempFile = `${REVOKED_SESSIONS_FILE}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(entries), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tempFile, REVOKED_SESSIONS_FILE);
  try { fs.chmodSync(REVOKED_SESSIONS_FILE, 0o600); } catch { /* Windows ACLs are host-managed. */ }
}
loadRevokedSessions();

function createAuthToken(username) {
  const iat = Date.now();
  const exp = iat + ADMIN_TOKEN_TTL_MS;
  const payload = Buffer.from(
    JSON.stringify({
      sub: username,
      exp,
      iat,
      iss: "gad-honey-admin",
      aud: "gad-honey-admin",
      jti: crypto.randomUUID(),
    })
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", ADMIN_TOKEN_SECRET)
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

function verifyAuthToken(token) {
  if (!token || typeof token !== "string" || token.length > 4096) return null;
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [payload, sig] = parts;
  const expected = crypto
    .createHmac("sha256", ADMIN_TOKEN_SECRET)
    .update(payload)
    .digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    const now = Date.now();
    if (!isPlainObject(decoded)) return null;
    if (decoded.sub !== ADMIN_USERNAME) return null;
    if (decoded.iss !== "gad-honey-admin" || decoded.aud !== "gad-honey-admin") return null;
    if (typeof decoded.jti !== "string" || !/^[0-9a-f-]{36}$/i.test(decoded.jti)) return null;
    if (!Number.isFinite(decoded.iat) || !Number.isFinite(decoded.exp)) return null;
    if (decoded.iat > now + 60_000 || decoded.exp <= now) return null;
    if (decoded.exp - decoded.iat > ADMIN_TOKEN_TTL_MS + 60_000) return null;
    if (revokedSessions.has(decoded.jti)) return null;
    return decoded;
  } catch {
    return null;
  }
}

function requireAdmin(req, res) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const session = verifyAuthToken(token);
  if (!session) {
    sendJson(res, 401, { error: "Unauthorized: admin authentication required" }, req);
    return null;
  }
  return session;
}

function requireAdminMutation(req, res, clientIp, bucket = "mutation", maxRequests = 300) {
  const admin = requireAdmin(req, res);
  if (!admin) return null;
  if (isRateLimited(`admin-${bucket}:${admin.jti}:${clientIp}`, maxRequests, 15 * 60 * 1000)) {
    sendJson(res, 429, { error: "Too many admin requests" }, req);
    return null;
  }
  return admin;
}

function safeEqualText(a, b) {
  // Hash first so timingSafeEqual always compares equal-length buffers.
  const digest = (value) => crypto.createHash("sha256").update(String(value || ""), "utf8").digest();
  return crypto.timingSafeEqual(digest(a), digest(b));
}

function addActivity(store, text) {
  store.activities.unshift({
    id: `act-${crypto.randomUUID()}`,
    text: String(text).slice(0, 500),
    timeLabel: "الآن",
    createdAt: new Date().toISOString(),
  });
  store.activities = store.activities.slice(0, 25);
}

// --- Image validation/sanitization without external dependencies ---
// This is not a full image decoder/re-encoder. It structurally parses each
// supported container, enforces dimension/pixel limits, removes metadata
// chunks/segments/extensions, and truncates trailing polyglot data.
const MAX_IMAGE_DIMENSION = 8000;
const MAX_IMAGE_PIXELS = 25_000_000;
const CRC32_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();
function crc32(buf) {
  let crc = 0xffffffff;
  for (const byte of buf) crc = CRC32_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function assertImageDimensions(width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION ||
      width * height > MAX_IMAGE_PIXELS) {
    throw httpError(400, "Image dimensions are invalid or too large");
  }
}
function sanitizePng(buf) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buf.length < 8 || !buf.subarray(0, 8).equals(signature)) throw httpError(400, "Invalid PNG image");
  const keep = new Set(["IHDR", "PLTE", "tRNS", "IDAT", "IEND"]);
  const chunks = [signature];
  let offset = 8;
  let seenIhdr = false;
  let seenIdat = false;
  let seenIend = false;
  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString("ascii", offset + 4, offset + 8);
    const end = offset + 12 + length;
    if (!/^[A-Za-z]{4}$/.test(type) || length > buf.length || end > buf.length) {
      throw httpError(400, "Invalid PNG chunk structure");
    }
    const data = buf.subarray(offset + 8, offset + 8 + length);
    const expectedCrc = buf.readUInt32BE(offset + 8 + length);
    if (crc32(Buffer.concat([Buffer.from(type, "ascii"), data])) !== expectedCrc) {
      throw httpError(400, "Invalid PNG checksum");
    }
    if (!seenIhdr && type !== "IHDR") throw httpError(400, "PNG must start with IHDR");
    if (type === "IHDR") {
      if (seenIhdr || length !== 13) throw httpError(400, "Invalid PNG IHDR");
      assertImageDimensions(data.readUInt32BE(0), data.readUInt32BE(4));
      seenIhdr = true;
    }
    if (type === "IDAT") seenIdat = true;
    if (keep.has(type)) chunks.push(buf.subarray(offset, end));
    offset = end;
    if (type === "IEND") { seenIend = true; break; }
  }
  if (!seenIhdr || !seenIdat || !seenIend) throw httpError(400, "Incomplete PNG image");
  return Buffer.concat(chunks);
}
function sanitizeJpeg(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) throw httpError(400, "Invalid JPEG image");
  const parts = [Buffer.from([0xff, 0xd8])];
  let offset = 2;
  let seenSof = false;
  let seenSos = false;
  while (offset + 4 <= buf.length) {
    if (buf[offset] !== 0xff) throw httpError(400, "Invalid JPEG marker structure");
    let markerOffset = offset;
    while (markerOffset < buf.length && buf[markerOffset] === 0xff) markerOffset += 1;
    if (markerOffset >= buf.length) break;
    const marker = buf[markerOffset];
    offset = markerOffset + 1;
    if (marker === 0xd9) throw httpError(400, "JPEG ended before image scan");
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > buf.length) throw httpError(400, "Truncated JPEG segment");
    const length = buf.readUInt16BE(offset);
    if (length < 2 || offset + length > buf.length) throw httpError(400, "Invalid JPEG segment length");
    const segment = buf.subarray(markerOffset - 1, offset + length);
    const data = buf.subarray(offset + 2, offset + length);
    const isSof = [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker);
    if (isSof) {
      if (data.length < 6) throw httpError(400, "Invalid JPEG frame header");
      assertImageDimensions(data.readUInt16BE(3), data.readUInt16BE(1));
      seenSof = true;
    }
    if (marker === 0xda) {
      if (!seenSof) throw httpError(400, "JPEG scan appeared before frame header");
      seenSos = true;
      parts.push(segment);
      let scan = offset + length;
      let eoi = -1;
      while (scan + 1 < buf.length) {
        if (buf[scan] !== 0xff) { scan += 1; continue; }
        const next = buf[scan + 1];
        if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) { scan += 2; continue; }
        if (next === 0xd9) { eoi = scan; break; }
        if (next === 0xff) { scan += 1; continue; }
        throw httpError(400, "Unexpected JPEG marker inside scan");
      }
      if (eoi === -1) throw httpError(400, "Incomplete JPEG image");
      parts.push(buf.subarray(offset + length, eoi + 2));
      break;
    }
    // Keep coding tables/frame/restart definitions and JFIF APP0 only.
    // APP1 EXIF/XMP, comments, and other APPn metadata are removed.
    const keep = marker === 0xe0 || marker === 0xdb || marker === 0xc4 || marker === 0xdd || isSof;
    if (keep) parts.push(segment);
    offset += length;
  }
  if (!seenSof || !seenSos) throw httpError(400, "Incomplete JPEG image");
  return Buffer.concat(parts);
}
function sanitizeGif(buf) {
  if (buf.length < 13 || !["GIF87a", "GIF89a"].includes(buf.toString("ascii", 0, 6))) {
    throw httpError(400, "Invalid GIF image");
  }
  assertImageDimensions(buf.readUInt16LE(6), buf.readUInt16LE(8));
  const packed = buf[10];
  let offset = 13;
  if (packed & 0x80) offset += 3 * (2 ** ((packed & 0x07) + 1));
  if (offset > buf.length) throw httpError(400, "Truncated GIF header");
  const parts = [buf.subarray(0, offset)];
  let seenImage = false;
  const readSubBlocks = (start, collect) => {
    let cursor = start;
    const blocks = [];
    while (cursor < buf.length) {
      const size = buf[cursor];
      cursor += 1;
      if (size === 0) return { end: cursor, blocks };
      if (cursor + size > buf.length) throw httpError(400, "Truncated GIF data block");
      if (collect) blocks.push(buf.subarray(cursor - 1, cursor + size));
      cursor += size;
    }
    throw httpError(400, "Unterminated GIF data block");
  };
  while (offset < buf.length) {
    const introducer = buf[offset];
    if (introducer === 0x3b) {
      if (!seenImage) throw httpError(400, "GIF contains no image");
      parts.push(Buffer.from([0x3b]));
      return Buffer.concat(parts);
    }
    if (introducer === 0x2c) {
      if (offset + 10 > buf.length) throw httpError(400, "Truncated GIF image descriptor");
      assertImageDimensions(buf.readUInt16LE(offset + 5), buf.readUInt16LE(offset + 7));
      const imagePacked = buf[offset + 9];
      let cursor = offset + 10;
      if (imagePacked & 0x80) cursor += 3 * (2 ** ((imagePacked & 0x07) + 1));
      if (cursor >= buf.length) throw httpError(400, "Truncated GIF image data");
      const header = buf.subarray(offset, cursor + 1); // descriptor + LZW minimum code size
      const { end, blocks } = readSubBlocks(cursor + 1, true);
      parts.push(header, ...blocks, Buffer.from([0]));
      seenImage = true;
      offset = end;
      continue;
    }
    if (introducer === 0x21) {
      if (offset + 2 > buf.length) throw httpError(400, "Truncated GIF extension");
      const label = buf[offset + 1];
      const { end, blocks } = readSubBlocks(offset + 2, true);
      const firstBlock = blocks[0]?.subarray(1).toString("ascii") || "";
      const keep = label === 0xf9 || (label === 0xff && firstBlock.startsWith("NETSCAPE2.0"));
      if (keep) parts.push(buf.subarray(offset, offset + 2), ...blocks, Buffer.from([0]));
      offset = end;
      continue;
    }
    throw httpError(400, "Invalid GIF block structure");
  }
  throw httpError(400, "Incomplete GIF image");
}
function sanitizeWebp(buf) {
  if (buf.length < 20 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WEBP") {
    throw httpError(400, "Invalid WebP image");
  }
  const riffEnd = 8 + buf.readUInt32LE(4);
  if (riffEnd < 20 || riffEnd > buf.length) throw httpError(400, "Invalid WebP RIFF size");
  const chunks = [];
  let offset = 12;
  let seenImage = false;
  while (offset + 8 <= riffEnd) {
    const type = buf.toString("ascii", offset, offset + 4);
    const length = buf.readUInt32LE(offset + 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    const paddedEnd = dataEnd + (length % 2);
    if (dataEnd > riffEnd || paddedEnd > riffEnd) throw httpError(400, "Invalid WebP chunk size");
    const data = buf.subarray(dataStart, dataEnd);
    if (type === "VP8X") {
      if (length < 10) throw httpError(400, "Invalid WebP VP8X chunk");
      const width = 1 + data.readUIntLE(4, 3);
      const height = 1 + data.readUIntLE(7, 3);
      assertImageDimensions(width, height);
      const clean = Buffer.from(buf.subarray(offset, paddedEnd));
      clean[8] &= ~(0x04 | 0x08 | 0x20); // remove ICC/EXIF/XMP feature flags
      chunks.push(clean);
    } else if (type === "VP8 ") {
      if (length < 10 || data[3] !== 0x9d || data[4] !== 0x01 || data[5] !== 0x2a) {
        throw httpError(400, "Invalid lossy WebP frame");
      }
      assertImageDimensions(data.readUInt16LE(6) & 0x3fff, data.readUInt16LE(8) & 0x3fff);
      seenImage = true;
      chunks.push(buf.subarray(offset, paddedEnd));
    } else if (type === "VP8L") {
      if (length < 5 || data[0] !== 0x2f) throw httpError(400, "Invalid lossless WebP frame");
      const bits = data.readUInt32LE(1);
      assertImageDimensions(1 + (bits & 0x3fff), 1 + ((bits >> 14) & 0x3fff));
      seenImage = true;
      chunks.push(buf.subarray(offset, paddedEnd));
    } else if (type === "ANMF") {
      seenImage = true;
      chunks.push(buf.subarray(offset, paddedEnd));
    } else if (["ANIM", "ALPH"].includes(type)) {
      chunks.push(buf.subarray(offset, paddedEnd));
    }
    // EXIF, XMP, ICCP and unknown chunks are dropped.
    offset = paddedEnd;
  }
  if (offset !== riffEnd || !seenImage) throw httpError(400, "Incomplete WebP image");
  const body = Buffer.concat([Buffer.from("WEBP", "ascii"), ...chunks]);
  const header = Buffer.alloc(8);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body]);
}
function sanitizeUploadedImage(ext, buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) throw httpError(400, "Image is empty");
  if (buf.length > 5 * 1024 * 1024) throw httpError(413, "Image must be 5 MB or smaller");
  if (ext === "png") return sanitizePng(buf);
  if (ext === "jpg") return sanitizeJpeg(buf);
  if (ext === "gif") return sanitizeGif(buf);
  if (ext === "webp") return sanitizeWebp(buf);
  throw httpError(400, "Unsupported image type");
}
function uploadsTotalBytes() {
  ensureStore();
  let total = 0;
  for (const entry of fs.readdirSync(UPLOADS_DIR, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    total += fs.statSync(path.join(UPLOADS_DIR, entry.name)).size;
    if (total > MAX_UPLOAD_TOTAL_BYTES) break;
  }
  return total;
}

const PRODUCT_CATEGORIES = new Set(["daily", "immunity", "gifts", "raw"]);
function validateProductImageUrl(value, field) {
  if (typeof value !== "string") throw httpError(400, `${field} must be a string`);
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 500) throw httpError(400, `${field} is invalid`);
  if (/^\/uploads\/[a-zA-Z0-9._-]+\.(?:png|jpg|jpeg|webp|gif)$/i.test(trimmed)) return trimmed;
  // Existing bundled storefront assets are plain filenames or root-relative paths.
  if (/^\/?[a-zA-Z0-9._/-]+\.(?:png|jpg|jpeg|webp|gif)$/i.test(trimmed) &&
      !trimmed.includes("..") && !trimmed.startsWith("//")) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" && !parsed.username && !parsed.password) return parsed.toString();
  } catch { /* fall through */ }
  throw httpError(400, `${field} must be an uploaded/local image or an HTTPS URL`);
}
function validateProductImages(body, fallback = undefined) {
  if (body.images === undefined) return fallback;
  if (!Array.isArray(body.images) || body.images.length > 8) {
    throw httpError(400, "images must be an array of at most 8 image URLs");
  }
  return body.images.map((image, index) => validateProductImageUrl(image, `images[${index}]`));
}
function validateCategories(body, fallback = undefined) {
  if (body.categories === undefined) return fallback;
  if (!Array.isArray(body.categories) || body.categories.length < 1 || body.categories.length > 4 ||
      body.categories.some((category) => typeof category !== "string" || !PRODUCT_CATEGORIES.has(category))) {
    throw httpError(400, "categories must contain only daily, immunity, gifts, or raw");
  }
  return [...new Set(body.categories)];
}
function validateHighlights(body, field, fallback = undefined) {
  if (body[field] === undefined) return fallback;
  if (!Array.isArray(body[field]) || body[field].length > 8 ||
      body[field].some((item) => typeof item !== "string" || !item.trim() || item.trim().length > 120)) {
    throw httpError(400, `${field} must be an array of at most 8 short strings`);
  }
  return body[field].map((item) => item.trim());
}
function productText(body, field, maxLength, fallback) {
  const value = optionalString(body, field, maxLength);
  return value === undefined || value === "" ? fallback : value;
}

const server = http.createServer(async (req, res) => {
  const clientIp = getClientIp(req);

  if (req.method === "OPTIONS") {
    if (req.headers.origin && !isOriginAllowed(req.headers.origin)) {
      res.writeHead(403);
      return res.end();
    }
    res.writeHead(204, corsHeadersFor(req));
    return res.end();
  }

  if (req.headers.origin && !isOriginAllowed(req.headers.origin)) {
    return sendJson(res, 403, { error: "CORS origin not allowed" }, req);
  }

  let url;
  let pathname;
  try {
    url = new URL(req.url || "/", `http://localhost:${PORT}`);
    pathname = url.pathname;
    // Validate percent-encoding once for every route.
    decodeURIComponent(pathname);
  } catch {
    return sendJson(res, 400, { error: "Malformed URL encoding" }, req);
  }

  try {
    // Health check (public)
    if (pathname === "/api/health" && req.method === "GET") {
      return sendJson(res, 200, { ok: true }, req);
    }

    // Uploaded product images static serving (public GET)
    if (pathname.startsWith("/uploads/") && req.method === "GET") {
      ensureStore();
      const rawName = safeDecodePathSegment(pathname.slice("/uploads/".length));
      const safeName = path.basename(rawName);
      if (!safeName || safeName !== rawName || !/^[a-zA-Z0-9._-]+$/.test(safeName)) {
        return sendJson(res, 400, { error: "Invalid image filename" }, req);
      }
      const filePath = path.join(UPLOADS_DIR, safeName);
      if (!fs.existsSync(filePath)) {
        return sendJson(res, 404, { error: "Image not found" }, req);
      }
      const ext = path.extname(safeName).toLowerCase();
      const mimeMap = {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
        ".gif": "image/gif",
      };
      const contentType = mimeMap[ext];
      if (!contentType) return sendJson(res, 404, { error: "Image not found" }, req);
      const stat = fs.statSync(filePath);
      if (!stat.isFile() || stat.size > 5 * 1024 * 1024) {
        return sendJson(res, 404, { error: "Image not found" }, req);
      }
      const fileBuf = fs.readFileSync(filePath);
      res.writeHead(200, {
        "Content-Type": contentType,
        "Content-Length": fileBuf.length,
        "Cache-Control": "public, max-age=86400, immutable",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Content-Disposition": "inline",
        ...corsHeadersFor(req),
      });
      return res.end(fileBuf);
    }

    // Admin image upload (PROTECTED)
    if (pathname === "/api/upload" && req.method === "POST") {
      if (!requireAdminMutation(req, res, clientIp, "upload", 30)) return;
      ensureStore();
      const body = requireObjectBody(await parseBody(req, 8 * 1024 * 1024));
      const dataUrl = optionalString(body, "dataUrl", 8 * 1024 * 1024, { required: true, trim: false });
      const match = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
      if (!match || match[2].length % 4 !== 0) {
        return sendJson(res, 400, { error: "Invalid image format. Supported: PNG, JPG, WEBP, GIF" }, req);
      }
      const ext = match[1].toLowerCase() === "jpeg" ? "jpg" : match[1].toLowerCase();
      const decoded = Buffer.from(match[2], "base64");
      if (decoded.toString("base64") !== match[2]) {
        return sendJson(res, 400, { error: "Invalid base64 image data" }, req);
      }
      const cleanImage = sanitizeUploadedImage(ext, decoded);
      if (uploadsTotalBytes() + cleanImage.length > MAX_UPLOAD_TOTAL_BYTES) {
        return sendJson(res, 507, { error: "Upload storage quota exceeded" }, req);
      }
      const fileName = `prod-${crypto.randomUUID()}.${ext}`;
      fs.writeFileSync(path.join(UPLOADS_DIR, fileName), cleanImage, { mode: 0o600 });
      return sendJson(res, 201, { url: `/uploads/${fileName}`, fileName }, req);
    }

    // Admin authentication
    if (pathname === "/api/admin/login" && req.method === "POST") {
      const body = requireObjectBody(await parseBody(req, 16 * 1024));
      const username = optionalString(body, "username", 64, { required: true });
      const password = optionalString(body, "password", 512, { required: true, trim: false });
      if (
        isRateLimited(`login:${clientIp}`, 20, 15 * 60 * 1000) ||
        isRateLimited(`login-user:${username.toLowerCase()}`, 30, 15 * 60 * 1000)
      ) {
        return sendJson(res, 429, { error: "Too many login attempts" }, req);
      }
      const userOk = safeEqualText(username, ADMIN_USERNAME);
      const passOk = safeEqualText(password, ADMIN_PASSWORD);
      if (!userOk || !passOk) {
        return sendJson(res, 401, { error: "Invalid credentials" }, req);
      }
      const token = createAuthToken(ADMIN_USERNAME);
      return sendJson(res, 200, {
        token,
        username: ADMIN_USERNAME,
        expiresInMs: ADMIN_TOKEN_TTL_MS,
      }, req);
    }

    if (pathname === "/api/admin/logout" && req.method === "POST") {
      const admin = requireAdmin(req, res);
      if (!admin) return;
      // Consume/validate an optional JSON body for consistent Content-Type handling.
      requireObjectBody(await parseBody(req, 16 * 1024));
      revokedSessions.set(admin.jti, admin.exp);
      persistRevokedSessions();
      return sendJson(res, 200, { ok: true }, req);
    }

    if (pathname === "/api/admin/me" && req.method === "GET") {
      const admin = requireAdmin(req, res);
      if (!admin) return;
      return sendJson(res, 200, { authenticated: true, username: admin.sub }, req);
    }

    // Full dashboard snapshot (PROTECTED)
    if (pathname === "/api/dashboard" && req.method === "GET") {
      if (!requireAdmin(req, res)) return;
      const store = readStore();
      const pendingFb = analyticsDb.getFeedbackSummary({
        days: 365,
        reviewedFilter: "pending",
      });
      return sendJson(
        res,
        200,
        {
          ...store,
          settings: getStoreSettings(store),
          pendingFeedbackCount: pendingFb.pendingCount,
        },
        req
      );
    }

    // Contact Settings (GET public for storefront FloatingContactButton, PUT/PATCH PROTECTED)
    if (pathname === "/api/settings" && req.method === "GET") {
      const { settings } = readStoreCollections(["settings"]);
      return sendJson(res, 200, getStoreSettings({ settings }), req);
    }

    if (
      pathname === "/api/settings" &&
      (req.method === "PUT" || req.method === "PATCH")
    ) {
      if (!requireAdminMutation(req, res, clientIp)) return;
      const body = requireObjectBody(await parseBody(req, 16 * 1024));
      const { settings } = readStoreCollections(["settings"]);
      const current = getStoreSettings({ settings });

      let nextWhatsapp = current.whatsappNumber;
      if (body.whatsappNumber !== undefined) {
        const rawWa = optionalString(body, "whatsappNumber", 32) || "";
        const normalizedWa = normalizeWhatsAppContact(rawWa);
        if (normalizedWa === null) {
          return sendJson(
            res,
            400,
            { error: "اكتب رقم واتساب مصري صحيح يبدأ بـ 01 أو بصيغة 201" },
            req
          );
        }
        nextWhatsapp = normalizedWa;
      }

      let nextFacebook = current.facebookUrl;
      if (body.facebookUrl !== undefined) {
        const rawFb = optionalString(body, "facebookUrl", 300) || "";
        if (rawFb && !isAllowedFacebookUrl(rawFb)) {
          return sendJson(
            res,
            400,
            { error: "Facebook URL must be an https facebook.com or m.me link" },
            req
          );
        }
        nextFacebook = rawFb || DEFAULT_CONTACT_SETTINGS.facebookUrl;
      }

      let nextShippingFeeEgp = current.shippingFeeEgp;
      if (body.shippingFeeEgp !== undefined) {
        const normalizedShippingFee = normalizeShippingFeeEgp(body.shippingFeeEgp);
        if (normalizedShippingFee === null) {
          return sendJson(
            res,
            400,
            { error: "Shipping fee must be a number between 0 and 100000 EGP" },
            req
          );
        }
        nextShippingFeeEgp = normalizedShippingFee;
      }

      const nextSettings = {
        whatsappNumber: nextWhatsapp,
        facebookUrl: nextFacebook,
        shippingFeeEgp: nextShippingFeeEgp,
      };
      storeDb.updateSettings(nextSettings, {
        id: `act-${crypto.randomUUID()}`,
        text: "تم تحديث إعدادات المتجر (التواصل / تكلفة الشحن)",
        timeLabel: "الآن",
        createdAt: new Date().toISOString(),
      });
      return sendJson(res, 200, nextSettings, req);
    }

    // PRODUCTS: GET public (active products only, or ?all=1 for authenticated admin), mutations PROTECTED
    if (pathname === "/api/products" && req.method === "GET") {
      const includeAll = url.searchParams.get("all") === "1";
      if (includeAll && !requireAdmin(req, res)) return;
      const { products } = readStoreCollections(["products"]);
      if (includeAll) {
        return sendJson(res, 200, products, req);
      }
      return sendJson(
        res,
        200,
        products
          .filter((p) => p.active !== false)
          .map(({ stock, maxStock, ...product }) => ({
            ...product,
            inStock: Math.floor(Number(stock) || 0) > 0,
          })),
        req
      );
    }

    if (pathname === "/api/products" && req.method === "POST") {
      if (!requireAdminMutation(req, res, clientIp)) return;
      const body = requireObjectBody(await parseBody(req, 512 * 1024));
      const titleAr = optionalString(body, "titleAr", 140, { required: true });
      const stockNum = optionalBoundedNumber(body, "stock", { min: 0, max: 1_000_000, integer: true }) ?? 25;
      const maxStockInput = optionalBoundedNumber(body, "maxStock", { min: 1, max: 1_000_000, integer: true }) ?? 60;
      const cleanImages = validateProductImages(body, []);
      const image = body.image === undefined || body.image === ""
        ? cleanImages[0] || "hero-banner-1.jpg"
        : validateProductImageUrl(body.image, "image");
      const store = readStore();
      const newProduct = {
        id: crypto.randomUUID(),
        titleAr,
        titleEn: productText(body, "titleEn", 140, titleAr),
        subtitleAr: productText(body, "subtitleAr", 160, "عسل طبيعي 100%"),
        subtitleEn: productText(body, "subtitleEn", 160, "100% Pure Honey"),
        descAr: productText(body, "descAr", 2000, "عسل طبيعي خام من مناحل عسل جاد."),
        descEn: productText(body, "descEn", 2000, "Pure raw honey from Gad Honey apiaries."),
        priceEgp: optionalBoundedNumber(body, "priceEgp", { min: 1, max: 1_000_000, integer: true }) ?? 250,
        stock: stockNum,
        maxStock: Math.max(maxStockInput, stockNum, 1),
        badgeAr: productText(body, "badgeAr", 50, "جديد"),
        badgeEn: productText(body, "badgeEn", 50, "New"),
        image,
        images: cleanImages,
        categories: validateCategories(body, ["daily"]),
        highlightsAr: validateHighlights(body, "highlightsAr", ["عسل طبيعي 100%", "خام غير مسخن", "من مناحل عسل جاد"]),
        highlightsEn: validateHighlights(body, "highlightsEn", ["100% Pure Honey", "Raw & Unheated", "From Gad Honey"]),
        active: optionalBoolean(body, "active") ?? true,
      };
      store.products.unshift(newProduct);
      addActivity(store, `تمت إضافة منتج جديد: «${newProduct.titleAr}»`);
      writeStore(store);
      return sendJson(res, 201, newProduct, req);
    }

    if (pathname.startsWith("/api/products/") && (req.method === "PUT" || req.method === "PATCH")) {
      if (!requireAdminMutation(req, res, clientIp)) return;
      const id = safeDecodePathSegment(pathname.replace("/api/products/", ""));
      if (!id || id.length > 128 || id.includes("/")) return sendJson(res, 400, { error: "Invalid product id" }, req);
      const body = requireObjectBody(await parseBody(req, 512 * 1024));
      const store = readStore();
      const idx = store.products.findIndex((p) => String(p.id) === id);
      if (idx === -1) return sendJson(res, 404, { error: "Product not found" }, req);
      const prev = store.products[idx];
      const nextStock = optionalBoundedNumber(body, "stock", { min: 0, max: 1_000_000, integer: true }) ?? prev.stock;
      const nextMaxStock = optionalBoundedNumber(body, "maxStock", { min: 1, max: 1_000_000, integer: true });
      const updated = {
        ...prev,
        ...(body.titleAr !== undefined ? { titleAr: optionalString(body, "titleAr", 140, { required: true }) } : {}),
        ...(body.titleEn !== undefined ? { titleEn: productText(body, "titleEn", 140, prev.titleEn) } : {}),
        ...(body.subtitleAr !== undefined ? { subtitleAr: productText(body, "subtitleAr", 160, prev.subtitleAr) } : {}),
        ...(body.subtitleEn !== undefined ? { subtitleEn: productText(body, "subtitleEn", 160, prev.subtitleEn) } : {}),
        ...(body.descAr !== undefined ? { descAr: productText(body, "descAr", 2000, prev.descAr) } : {}),
        ...(body.descEn !== undefined ? { descEn: productText(body, "descEn", 2000, prev.descEn) } : {}),
        ...(body.badgeAr !== undefined ? { badgeAr: productText(body, "badgeAr", 50, prev.badgeAr) } : {}),
        ...(body.badgeEn !== undefined ? { badgeEn: productText(body, "badgeEn", 50, prev.badgeEn) } : {}),
        ...(body.image !== undefined ? { image: validateProductImageUrl(body.image, "image") } : {}),
        ...(body.images !== undefined ? { images: validateProductImages(body) } : {}),
        ...(body.categories !== undefined ? { categories: validateCategories(body) } : {}),
        ...(body.highlightsAr !== undefined ? { highlightsAr: validateHighlights(body, "highlightsAr") } : {}),
        ...(body.highlightsEn !== undefined ? { highlightsEn: validateHighlights(body, "highlightsEn") } : {}),
        ...(body.active !== undefined ? { active: optionalBoolean(body, "active") } : {}),
        priceEgp: optionalBoundedNumber(body, "priceEgp", { min: 1, max: 1_000_000, integer: true }) ?? prev.priceEgp,
        stock: nextStock,
        maxStock: Math.max(nextMaxStock ?? prev.maxStock ?? 1, nextStock, 1),
      };
      store.products[idx] = updated;
      addActivity(store, `تم تحديث المنتج/المخزون: «${updated.titleAr}» (${updated.stock} متاح)`);
      writeStore(store);
      return sendJson(res, 200, updated, req);
    }

    if (pathname.startsWith("/api/products/") && req.method === "DELETE") {
      if (!requireAdminMutation(req, res, clientIp)) return;
      const id = safeDecodePathSegment(pathname.replace("/api/products/", ""));
      if (!id || id.length > 128 || id.includes("/")) return sendJson(res, 400, { error: "Invalid product id" }, req);
      const store = readStore();
      const target = store.products.find((p) => String(p.id) === id);
      if (!target) return sendJson(res, 404, { error: "Product not found" }, req);
      store.products = store.products.filter((p) => String(p.id) !== id);
      addActivity(store, `تم حذف المنتج: «${target.titleAr}»`);
      writeStore(store);
      return sendJson(res, 200, { deleted: true, id }, req);
    }

    // ORDERS: GET/PATCH/DELETE PROTECTED, POST public COD order submission
    if (pathname === "/api/orders" && req.method === "GET") {
      if (!requireAdmin(req, res)) return;
      const { orders } = readStoreCollections(["orders"]);
      return sendJson(res, 200, orders, req);
    }

    if (pathname === "/api/orders" && req.method === "POST") {
      if (isRateLimited(`orders:${clientIp}`, 15, 15 * 60 * 1000)) {
        return sendJson(res, 429, { error: "Too many order attempts, please try again shortly" }, req);
      }
      const body = requireObjectBody(await parseBody(req, 128 * 1024));
      const fullName = optionalString(body, "fullName", 120, { required: true });
      const whatsappRaw = body.whatsapp;
      const altPhoneRaw = body.altPhone;
      if ((typeof whatsappRaw !== "string" && typeof whatsappRaw !== "number") ||
          (altPhoneRaw !== undefined && altPhoneRaw !== null && altPhoneRaw !== "" &&
           typeof altPhoneRaw !== "string" && typeof altPhoneRaw !== "number")) {
        return sendJson(res, 400, { error: "Phone numbers must be strings" }, req);
      }
      const whatsapp = normalizeEgyptianMobile(whatsappRaw);
      const altPhone = normalizeEgyptianMobile(altPhoneRaw);
      const governorate = optionalString(body, "governorate", 60, { required: true });
      const address = optionalString(body, "address", 400, { required: true });

      if (!isEgyptianMobile(whatsapp)) {
        return sendJson(
          res,
          400,
          { error: "WhatsApp number must be 11 digits and start with 01" },
          req
        );
      }

      if (altPhone && !isEgyptianMobile(altPhone)) {
        return sendJson(
          res,
          400,
          { error: "Alternative phone must be 11 digits and start with 01" },
          req
        );
      }

      if (!EGYPT_GOVERNORATES.has(governorate)) {
        return sendJson(res, 400, { error: "Please select a valid Egyptian governorate" }, req);
      }

      const rawItems = body.items;
      if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > 50) {
        return sendJson(res, 400, { error: "Order must contain between 1 and 50 items" }, req);
      }

      const store = readStore();
      const quantityByProduct = new Map();
      for (const rawItem of rawItems) {
        if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) {
          return sendJson(res, 400, { error: "Invalid order item" }, req);
        }
        const pid = typeof rawItem.id === "string" || typeof rawItem.id === "number"
          ? String(rawItem.id).trim()
          : "";
        if (!pid || pid.length > 128) {
          return sendJson(res, 400, { error: "Invalid product id" }, req);
        }
        if (
          typeof rawItem.quantity !== "number" ||
          !Number.isInteger(rawItem.quantity) ||
          rawItem.quantity < 1 ||
          rawItem.quantity > 100
        ) {
          return sendJson(res, 400, { error: "Quantity must be a whole number between 1 and 100" }, req);
        }
        quantityByProduct.set(pid, (quantityByProduct.get(pid) || 0) + rawItem.quantity);
      }

      const totalUnits = [...quantityByProduct.values()].reduce((sum, qty) => sum + qty, 0);
      if (totalUnits > MAX_GUEST_ORDER_UNITS) {
        return sendJson(res, 400, {
          error: `Guest cash-on-delivery orders are limited to ${MAX_GUEST_ORDER_UNITS} units; contact the store for bulk orders`,
        }, req);
      }
      const items = [];
      for (const [pid, quantity] of quantityByProduct) {
        if (quantity > 100) {
          return sendJson(res, 400, { error: "Quantity must be a whole number between 1 and 100" }, req);
        }
        const catalogProd = store.products.find((prod) => String(prod.id) === pid);
        if (!catalogProd || catalogProd.active === false) {
          return sendJson(res, 400, { error: "One or more products are unavailable" }, req);
        }
        const catalogPrice = Number(catalogProd.priceEgp);
        if (!Number.isFinite(catalogPrice) || catalogPrice <= 0 || catalogPrice > 1_000_000) {
          return sendJson(res, 409, { error: "One or more products cannot be ordered right now" }, req);
        }
        items.push({
          id: pid,
          name: String(catalogProd.titleAr || "منتج").slice(0, 160),
          quantity,
          priceEgp: Math.round(catalogPrice),
        });
      }

      const productsSubtotalEgp = items.reduce((sum, item) => sum + item.priceEgp * item.quantity, 0);
      const shippingFeeEgp = getStoreSettings(store).shippingFeeEgp;
      const computedTotalEgp = productsSubtotalEgp + shippingFeeEgp;
      // The client order number is deliberately ignored: order numbers are
      // generated below so nobody can reserve or collide with another order.
      const idempotencyKey = optionalString(body, "idempotencyKey", 128, { required: true });
      if (!/^[A-Za-z0-9_-]{16,128}$/.test(idempotencyKey)) {
        return sendJson(res, 400, { error: "A valid idempotency key is required" }, req);
      }
      const idempotencyFingerprint = crypto
        .createHmac("sha256", ADMIN_TOKEN_SECRET)
        .update(JSON.stringify({ fullName, whatsapp, altPhone, governorate, address, items }))
        .digest("hex");
      const legacyIdempotencyFingerprint = crypto
        .createHash("sha256")
        .update(JSON.stringify({ fullName, whatsapp, altPhone, governorate, address, items }))
        .digest("hex");

      const existingDup = store.orders.find((order) => order.idempotencyKey === idempotencyKey);
      if (existingDup) {
        if (
          existingDup.idempotencyFingerprint &&
          existingDup.idempotencyFingerprint !== idempotencyFingerprint &&
          existingDup.idempotencyFingerprint !== legacyIdempotencyFingerprint
        ) {
          return sendJson(
            res,
            409,
            { error: "This checkout attempt was already used for a different order" },
            req
          );
        }
        return sendJson(res, 200, {
          id: existingDup.id,
          orderNumber: existingDup.orderNumber,
          status: existingDup.status,
          subtotalEgp: existingDup.subtotalEgp ?? existingDup.totalEgp,
          shippingFeeEgp: existingDup.shippingFeeEgp ?? 0,
          totalEgp: existingDup.totalEgp,
          createdAt: existingDup.createdAt,
          duplicate: true,
        }, req);
      }

      const activeReservedOrders = store.orders.filter((order) =>
        normalizeOrderStatus(order.status) === "طلب جديد" &&
        !order.stockRestored &&
        isPlainObject(order.stockReservation) &&
        order.stockReservation.status === "reserved"
      );
      const reservedUnits = (orders) => orders.reduce(
        (sum, order) => sum + (Array.isArray(order.items)
          ? order.items.reduce((itemSum, item) => itemSum + (Number.isInteger(item.quantity) ? item.quantity : 0), 0)
          : 0),
        0
      );
      const phoneOrders = activeReservedOrders.filter((order) => order.whatsapp === whatsapp);
      const ipOrders = activeReservedOrders.filter((order) => order.sourceIpHash === crypto.createHmac("sha256", ADMIN_TOKEN_SECRET).update(clientIp).digest("hex"));
      if (
        phoneOrders.length >= MAX_ACTIVE_ORDERS_PER_PHONE ||
        reservedUnits(phoneOrders) + totalUnits > MAX_ACTIVE_RESERVED_UNITS_PER_PHONE ||
        ipOrders.length >= MAX_ACTIVE_ORDERS_PER_IP ||
        reservedUnits(ipOrders) + totalUnits > MAX_ACTIVE_RESERVED_UNITS_PER_IP ||
        isRateLimited(`orders-phone:${whatsapp}`, 5, 60 * 60 * 1000)
      ) {
        return sendJson(res, 429, { error: "Too many unconfirmed orders for this phone or connection" }, req);
      }

      // Stock is checked after idempotency, so retrying an order that
      // already consumed the last units returns that order, not an error.
      for (const item of items) {
        const catalogProd = store.products.find((prod) => String(prod.id) === item.id);
        const availableStock = Math.floor(Number(catalogProd?.stock) || 0);
        if (item.quantity > availableStock) {
          return sendJson(
            res,
            409,
            { error: `الكمية المطلوبة من «${item.name}» غير متاحة حاليًا` },
            req
          );
        }
      }

      let orderNumber = "";
      do {
        const suffix = crypto.randomBytes(5).toString("hex").toUpperCase();
        orderNumber = `GH-${String(new Date().getFullYear()).slice(-2)}-${suffix}`;
      } while (store.orders.some((order) => order.orderNumber === orderNumber));
      const nowIso = new Date().toISOString();
      if (body.sessionId !== undefined && body.sessionId !== null && typeof body.sessionId !== "string") {
        return sendJson(res, 400, { error: "sessionId must be a string" }, req);
      }
      const sessionId =
        typeof body.sessionId === "string" && /^[a-zA-Z0-9_-]{6,80}$/.test(body.sessionId)
          ? body.sessionId
          : undefined;
      const sourceIpHash = crypto.createHmac("sha256", ADMIN_TOKEN_SECRET).update(clientIp).digest("hex");

      const newOrder = {
        id: `ord-${crypto.randomUUID()}`,
        orderNumber,
        idempotencyKey,
        idempotencyFingerprint,
        sessionId,
        fullName,
        whatsapp,
        altPhone,
        governorate,
        address,
        items,
        subtotalEgp: productsSubtotalEgp,
        shippingFeeEgp,
        totalEgp: computedTotalEgp,
        paymentMethod: "الدفع عند الاستلام",
        status: "طلب جديد",
        stockRestored: false,
        stockReservation: {
          status: "reserved",
          reservedAt: nowIso,
          expiresAt: new Date(Date.now() + ORDER_RESERVATION_TTL_MS).toISOString(),
        },
        sourceIpHash,
        statusHistory: [
          {
            previousStatus: null,
            newStatus: "طلب جديد",
            timestamp: nowIso,
            note: "تم إنشاء الطلب من المتجر (الدفع عند الاستلام)",
          },
        ],
        createdAt: nowIso,
      };

      // Decrement stock for ordered products
      for (const item of items) {
        const prod = store.products.find((p) => String(p.id) === item.id);
        if (prod) {
          prod.stock = Math.max(0, prod.stock - item.quantity);
          if (prod.stock === 0) {
            addActivity(store, `نفد «${prod.titleAr}» من المخزون`);
          }
        }
      }

      store.orders.unshift(newOrder);
      const summaryItem = items[0]
        ? `${items[0].name} × ${items[0].quantity}`
        : `${computedTotalEgp} ج.م`;
      addActivity(store, `طلب جديد ${newOrder.orderNumber} • ${summaryItem}`);
      writeStore(store);

      analyticsDb.recordServerEvent({
        eventName: "order_submitted",
        sessionId,
        path: "/checkout",
        metadata: {
          orderId: newOrder.id,
          orderNumber: newOrder.orderNumber,
          governorate: newOrder.governorate,
          totalEgp: newOrder.totalEgp,
          itemCount: items.reduce((s, it) => s + it.quantity, 0),
          paymentMethod: "COD",
        },
        createdAt: nowIso,
      });

      // Notification failures must never prevent a successfully saved order.
      void telegramBot.notifyNewOrder(newOrder);

      return sendJson(res, 201, {
        id: newOrder.id,
        orderNumber: newOrder.orderNumber,
        status: newOrder.status,
        subtotalEgp: newOrder.subtotalEgp,
        shippingFeeEgp: newOrder.shippingFeeEgp,
        totalEgp: newOrder.totalEgp,
        createdAt: newOrder.createdAt,
      }, req);
    }

    // Public guest order tracking: order number + the phone used on the order.
    // Generic not-found response and rate limits prevent enumerating orders.
    if (pathname === "/api/orders/track" && req.method === "POST") {
      if (isRateLimited(`order-track:${clientIp}`, 10, 15 * 60 * 1000)) {
        return sendJson(res, 429, { error: "Too many tracking attempts, please try again shortly" }, req);
      }
      const body = requireObjectBody(await parseBody(req, 16 * 1024));
      const orderNumber = optionalString(body, "orderNumber", 64, { required: true }).trim().toUpperCase();
      let phone = String(body.whatsapp ?? "").replace(/[^0-9]/g, "");
      if (/^201\d{9}$/.test(phone)) phone = phone.slice(2);
      if (!/^GH-\d{2}-[A-Z0-9]{6,32}$/.test(orderNumber) || !isEgyptianMobile(phone)) {
        return sendJson(res, 404, { error: "Order not found" }, req);
      }
      if (isRateLimited(`order-track-phone:${phone}`, 10, 15 * 60 * 1000)) {
        return sendJson(res, 429, { error: "Too many tracking attempts, please try again shortly" }, req);
      }
      const { orders } = readStoreCollections(["orders"]);
      const order = orders.find(
        (entry) =>
          String(entry.orderNumber || "").toUpperCase() === orderNumber &&
          normalizeEgyptianMobile(entry.whatsapp) === phone
      );
      if (!order) {
        return sendJson(res, 404, { error: "Order not found" }, req);
      }
      return sendJson(res, 200, {
        orderNumber: order.orderNumber,
        status: normalizeOrderStatus(order.status),
        statusHistory: (Array.isArray(order.statusHistory) ? order.statusHistory : [])
          .slice(-20)
          .map((entry) => ({
            status: normalizeOrderStatus(entry.newStatus),
            timestamp: entry.timestamp,
          })),
        items: (Array.isArray(order.items) ? order.items : []).map((item) => ({
          name: String(item.name || "").slice(0, 160),
          quantity: Number(item.quantity) || 1,
          priceEgp: Number(item.priceEgp) || 0,
        })),
        subtotalEgp: Number(order.subtotalEgp ?? order.totalEgp) || 0,
        shippingFeeEgp: Number(order.shippingFeeEgp) || 0,
        totalEgp: Number(order.totalEgp) || 0,
        governorate: String(order.governorate || ""),
        createdAt: order.createdAt,
      }, req);
    }

    if (pathname.startsWith("/api/orders/") && (req.method === "PATCH" || req.method === "PUT")) {
      if (!requireAdminMutation(req, res, clientIp)) return;
      const id = safeDecodePathSegment(pathname.replace("/api/orders/", ""));
      if (!id || id.length > 128 || id.includes("/")) return sendJson(res, 400, { error: "Invalid order id" }, req);
      const body = requireObjectBody(await parseBody(req, 64 * 1024));
      const status = optionalString(body, "status", 40, { required: true });
      const note = optionalString(body, "note", 300);
      const result = applyOrderStatusUpdate(id, status, note);
      if (result.error) {
        return sendJson(res, result.status, { error: result.error }, req);
      }
      return sendJson(res, 200, result.order, req);
    }

    if (pathname.startsWith("/api/orders/") && req.method === "DELETE") {
      if (!requireAdminMutation(req, res, clientIp)) return;
      const id = safeDecodePathSegment(pathname.replace("/api/orders/", ""));
      if (!id || id.length > 128 || id.includes("/")) return sendJson(res, 400, { error: "Invalid order id" }, req);
      const store = readStore();
      const target = store.orders.find((o) => String(o.id) === id);
      if (!target) return sendJson(res, 404, { error: "Order not found" }, req);
      if (!RELEASED_ORDER_STATUSES.has(normalizeOrderStatus(target.status)) && !target.stockRestored) {
        for (const item of target.items || []) {
          const prod = store.products.find((prod) => String(prod.id) === String(item.id));
          const qty = Number(item.quantity);
          if (prod && Number.isInteger(qty) && qty > 0) {
            prod.stock = Math.max(0, Math.floor(Number(prod.stock) || 0) + qty);
          }
        }
      }
      store.orders = store.orders.filter((o) => String(o.id) !== id);
      addActivity(store, `تم حذف الطلب ${target.orderNumber}`);
      writeStore(store);
      return sendJson(res, 200, { deleted: true, id }, req);
    }

    // HARVESTS CRUD (PROTECTED)
    if (pathname === "/api/harvests" && req.method === "POST") {
      if (!requireAdminMutation(req, res, clientIp)) return;
      const body = requireObjectBody(await parseBody(req, 64 * 1024));
      const date = optionalString(body, "date", 20) || new Date().toISOString().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date))) {
        return sendJson(res, 400, { error: "date must be YYYY-MM-DD" }, req);
      }
      const store = readStore();
      const newHarvest = {
        id: `harv-${crypto.randomUUID()}`,
        batchCode: optionalString(body, "batchCode", 60) || `BATCH-${crypto.randomBytes(4).toString("hex").toUpperCase()}`,
        apiaryName: optionalString(body, "apiaryName", 120) || "منحل عسل جاد",
        honeyType: optionalString(body, "honeyType", 120) || "عسل زهور خام",
        quantityKg: optionalBoundedNumber(body, "quantityKg", { min: 0, max: 100_000 }) ?? 25,
        date,
        status: optionalString(body, "status", 60) || "متاح في المخزن",
      };
      store.harvests.unshift(newHarvest);
      addActivity(store, `تم تسجيل دفعة حصاد جديدة: ${newHarvest.batchCode}`);
      writeStore(store);
      return sendJson(res, 201, newHarvest, req);
    }

    if (pathname.startsWith("/api/harvests/") && req.method === "DELETE") {
      if (!requireAdminMutation(req, res, clientIp)) return;
      const id = safeDecodePathSegment(pathname.replace("/api/harvests/", ""));
      if (!id || id.length > 128 || id.includes("/")) return sendJson(res, 400, { error: "Invalid harvest id" }, req);
      const store = readStore();
      const before = store.harvests.length;
      store.harvests = store.harvests.filter((h) => String(h.id) !== id);
      if (store.harvests.length === before) return sendJson(res, 404, { error: "Harvest not found" }, req);
      writeStore(store);
      return sendJson(res, 200, { deleted: true, id }, req);
    }

    // FIRST-PARTY ANALYTICS INGESTION (Public, rate-limited, PII-free)
    if (pathname === "/api/analytics/events" && req.method === "POST") {
      if (isRateLimited(`events:${clientIp}`, 60, 60 * 1000)) {
        return sendJson(res, 429, { error: "Rate limit exceeded" }, req);
      }
      // sendBeacon uses text/plain to avoid a CORS preflight during unload;
      // that exception is limited to this public, allowlisted endpoint.
      const body = requireObjectBody(await parseBody(req, 128 * 1024, { allowTextPlain: true }));
      const eventsList = Array.isArray(body.events) ? body.events : body.eventName ? [body] : null;
      if (!eventsList || eventsList.length === 0 || eventsList.length > 50) {
        return sendJson(res, 400, { error: "Provide between 1 and 50 events" }, req);
      }
      const result = analyticsDb.recordEvents(eventsList);
      return sendJson(res, 202, { accepted: result.inserted, rejected: result.rejected }, req);
    }

    // ANALYTICS REPORTING ENDPOINTS (PROTECTED)
    if (pathname === "/api/analytics/summary" && req.method === "GET") {
      if (!requireAdmin(req, res)) return;
      const days = url.searchParams.get("days") || "30";
      const from = url.searchParams.get("from");
      const to = url.searchParams.get("to");
      const { orders } = readStoreCollections(["orders"]);
      return sendJson(res, 200, analyticsDb.getSummary({ days, from, to, orders }), req);
    }

    if (pathname === "/api/analytics/products" && req.method === "GET") {
      if (!requireAdmin(req, res)) return;
      const days = url.searchParams.get("days") || "30";
      const from = url.searchParams.get("from");
      const to = url.searchParams.get("to");
      const { products, orders } = readStoreCollections(["products", "orders"]);
      return sendJson(
        res,
        200,
        analyticsDb.getProducts({ days, from, to, products, orders }),
        req
      );
    }

    if (pathname === "/api/analytics/funnel" && req.method === "GET") {
      if (!requireAdmin(req, res)) return;
      const days = url.searchParams.get("days") || "30";
      const from = url.searchParams.get("from");
      const to = url.searchParams.get("to");
      const { orders } = readStoreCollections(["orders"]);
      return sendJson(res, 200, analyticsDb.getFunnel({ days, from, to, orders }), req);
    }

    if (pathname === "/api/analytics/traffic" && req.method === "GET") {
      if (!requireAdmin(req, res)) return;
      const days = url.searchParams.get("days") || "30";
      const from = url.searchParams.get("from");
      const to = url.searchParams.get("to");
      return sendJson(res, 200, analyticsDb.getTraffic({ days, from, to }), req);
    }

    // CUSTOMER FEEDBACK (POST public, GET & PATCH protected)
    if (pathname === "/api/feedback" && req.method === "POST") {
      if (isRateLimited(`feedback:${clientIp}`, 15, 15 * 60 * 1000)) {
        return sendJson(res, 429, { error: "Too many feedback submissions" }, req);
      }
      const body = requireObjectBody(await parseBody(req, 32 * 1024));
      const rating = optionalBoundedNumber(body, "rating", { min: 1, max: 5, integer: true, required: true });
      const category = optionalString(body, "category", 60);
      const comment = optionalString(body, "comment", 1000, { trim: false });
      const sessionId = optionalString(body, "sessionId", 80);
      const pagePath = optionalString(body, "pagePath", 500);
      const resData = analyticsDb.recordFeedback({ rating, category, comment, sessionId, pagePath });
      if (resData.error) {
        return sendJson(res, 400, { error: resData.error }, req);
      }
      return sendJson(res, 201, resData.feedback, req);
    }

    if (pathname === "/api/feedback/public" && req.method === "GET") {
      const reviewed = analyticsDb.getFeedbackSummary({ days: 365, reviewedFilter: "reviewed" });
      const publicItems = reviewed.items
        .filter((it) => it.comment)
        .slice(0, 6)
        .map((it) => ({
          id: it.id,
          rating: it.rating,
          category: it.category,
          comment: it.comment,
          displayName: it.displayName || "",
          profileImage: isValidProfileImageUrl(it.profileImage || "") ? it.profileImage || "" : "",
          createdAt: it.createdAt,
        }));
      return sendJson(
        res,
        200,
        {
          averageRating: reviewed.averageRating,
          totalCount: reviewed.totalCount,
          items: publicItems,
        },
        req
      );
    }

    if (pathname === "/api/feedback" && req.method === "GET") {
      if (!requireAdmin(req, res)) return;
      const days = url.searchParams.get("days") || "30";
      const status = url.searchParams.get("status") || "all";
      return sendJson(
        res,
        200,
        analyticsDb.getFeedbackSummary({ days, reviewedFilter: status }),
        req
      );
    }

    if (pathname.startsWith("/api/feedback/") && req.method === "PATCH") {
      if (!requireAdminMutation(req, res, clientIp)) return;
      const id = safeDecodePathSegment(pathname.replace("/api/feedback/", ""));
      if (!id || id.length > 128 || id.includes("/")) return sendJson(res, 400, { error: "Invalid feedback id" }, req);
      const body = requireObjectBody(await parseBody(req, 16 * 1024));
      const reviewed = optionalBoolean(body, "reviewed");
      const adminNote = optionalString(body, "adminNote", 500);
      const displayName = optionalString(body, "displayName", 80);
      const profileImage = body.profileImage === undefined
        ? undefined
        : optionalString(body, "profileImage", 500, { trim: true }) || "";
      if (profileImage !== undefined && !isValidProfileImageUrl(profileImage)) {
        return sendJson(
          res,
          400,
          { error: "رابط الصورة يجب أن يكون صورة مرفوعة من لوحة التحكم أو رابط HTTPS" },
          req
        );
      }
      const updated = analyticsDb.updateFeedback(id, { reviewed, adminNote, displayName, profileImage });
      if (!updated) return sendJson(res, 404, { error: "Feedback not found" }, req);
      return sendJson(res, 200, updated, req);
    }

    if (pathname.startsWith("/api/feedback/") && req.method === "DELETE") {
      if (!requireAdminMutation(req, res, clientIp)) return;
      const id = safeDecodePathSegment(pathname.replace("/api/feedback/", ""));
      if (!id || id.length > 128 || id.includes("/")) return sendJson(res, 400, { error: "Invalid feedback id" }, req);
      const deleted = analyticsDb.deleteFeedback(id);
      if (!deleted) return sendJson(res, 404, { error: "Feedback not found" }, req);
      return sendJson(res, 200, { ok: true, id }, req);
    }

    return sendJson(res, 404, { error: "Not found" }, req);
  } catch (err) {
    const status = err?.statusCode || 500;
    if (status >= 500) {
      console.error("API error:", err);
      return sendJson(res, 500, { error: "Internal server error" }, req);
    }
    return sendJson(res, status, { error: err?.message || "Bad request" }, req);
  }
});

server.headersTimeout = 15_000;
server.requestTimeout = 30_000;
server.keepAliveTimeout = 5_000;
server.maxRequestsPerSocket = 100;

ensureStore();
sweepExpiredReservations(true);
const reservationSweepTimer = setInterval(() => {
  try { sweepExpiredReservations(true); } catch (error) { console.error("Reservation sweep failed:", error); }
}, 5 * 60 * 1000);
reservationSweepTimer.unref();
server.listen(PORT, "127.0.0.1", () => {
  console.log(`Gad Honey API running on http://localhost:${PORT} (data: ${DATA_DIR})`);
  telegramBot.start();
});

function shutdown(signal) {
  console.log(`${signal} received. Closing Gad Honey API safely...`);
  clearInterval(reservationSweepTimer);
  telegramBot.stop();
  server.close(() => {
    try {
      analyticsDb.close();
      storeDb.close();
    } finally {
      process.exit(0);
    }
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
