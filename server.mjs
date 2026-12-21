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

const IS_PROD = process.env.NODE_ENV === "production";
const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(__dirname, process.env.DATA_DIR)
  : path.join(__dirname, "data");
const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
const DATA_FILE = path.join(DATA_DIR, "store.json");
const PORT = Number(process.env.API_PORT || 4000);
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
const TELEGRAM_BOT_TOKEN = String(process.env.TELEGRAM_BOT_TOKEN || "").trim();
const TELEGRAM_CHAT_ID = String(process.env.TELEGRAM_CHAT_ID || "").trim();
const TELEGRAM_ALLOWED_CHAT_IDS = String(process.env.TELEGRAM_ALLOWED_CHAT_IDS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const TELEGRAM_BOT_POLLING = String(process.env.TELEGRAM_BOT_POLLING || "").toLowerCase() === "true";
const TELEGRAM_TIMEZONE = String(process.env.TELEGRAM_TIMEZONE || "Africa/Cairo").trim();
const ADMIN_APP_URL = String(process.env.ADMIN_APP_URL || "").trim().replace(/\/+$/, "");

// Auth configuration: fail closed in production if not configured
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || (IS_PROD ? "" : "admin");
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || (IS_PROD ? "" : "gadhoney-dev");
const ADMIN_TOKEN_SECRET =
  process.env.ADMIN_TOKEN_SECRET ||
  (IS_PROD ? "" : crypto.createHash("sha256").update(__dirname).digest("hex"));
const ADMIN_TOKEN_TTL_MS =
  Math.max(1, Number(process.env.ADMIN_TOKEN_TTL_HOURS || 12)) * 3600 * 1000;

const ALLOWED_ORIGINS = new Set(
  (process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean)
);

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
function isRateLimited(key, maxRequests, windowMs) {
  const now = Date.now();
  const entry = rateBuckets.get(key);
  if (!entry || now > entry.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return false;
  }
  entry.count += 1;
  return entry.count > maxRequests;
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
  const trimmed = String(value || "").trim();
  if (!trimmed) return true;
  if (/^\/uploads\/[a-zA-Z0-9._-]+$/.test(trimmed)) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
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

  if (!wasReleased && isNowReleased && !stockRestored) {
    for (const item of currentOrder.items || []) {
      const prod = store.products.find((p) => String(p.id) === String(item.id));
      if (prod) {
        const qty = Math.max(0, Math.floor(Number(item.quantity) || 0));
        prod.stock = Math.max(0, Math.floor(Number(prod.stock) || 0) + qty);
      }
    }
    stockRestored = true;
    stockChangedNote = "تم إرجاع الكمية للمخزون تلقائياً";
  } else if (wasReleased && !isNowReleased && stockRestored) {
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

  store.orders[idx] = {
    ...currentOrder,
    status: normalizedNext,
    statusHistory: history,
    stockRestored,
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
};

function getStoreSettings(store) {
  const s = store?.settings && typeof store.settings === "object" ? store.settings : {};
  return {
    whatsappNumber: String(s.whatsappNumber || "").trim(),
    facebookUrl:
      String(s.facebookUrl || "").trim() || DEFAULT_CONTACT_SETTINGS.facebookUrl,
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

function readStore() {
  ensureStore();
  const store = storeDb.readStore();
  if (Array.isArray(store.orders)) {
    store.orders = store.orders.map((order) =>
      order && order.status === "قيد التجهيز" ? { ...order, status: "طلب جديد" } : order
    );
  }
  return store;
}

function writeStore(data) {
  ensureStore();
  storeDb.writeStore(data);
}

function isOriginAllowed(origin) {
  if (!origin) return true; // same-origin / server-to-server / curl
  const normalized = origin.replace(/\/+$/, "");
  if (ALLOWED_ORIGINS.has(normalized)) return true;
  if (!IS_PROD) {
    return /^http:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+):(5173|5174|4173|4174)$/.test(
      normalized
    );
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
    ...(req ? corsHeadersFor(req) : {}),
  });
  res.end(JSON.stringify(payload));
}

function parseBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let raw = "";
    let bytes = 0;
    req.on("data", (chunk) => {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        const err = new Error("Payload too large");
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      raw += chunk.toString("utf8");
    });
    req.on("end", () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        const err = new Error("Invalid JSON body");
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function createAuthToken(username) {
  if (!ADMIN_TOKEN_SECRET) return null;
  const exp = Date.now() + ADMIN_TOKEN_TTL_MS;
  const payload = Buffer.from(JSON.stringify({ sub: username, exp })).toString("base64url");
  const sig = crypto
    .createHmac("sha256", ADMIN_TOKEN_SECRET)
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

function verifyAuthToken(token) {
  if (!token || !ADMIN_TOKEN_SECRET) return null;
  const parts = String(token).split(".");
  if (parts.length !== 2) return null;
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
    if (!decoded.exp || Date.now() > Number(decoded.exp)) return null;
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

function safeEqualText(a, b) {
  const ba = Buffer.from(String(a || ""), "utf8");
  const bb = Buffer.from(String(b || ""), "utf8");
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function addActivity(store, text) {
  store.activities.unshift({
    id: `act-${Date.now()}`,
    text,
    timeLabel: "الآن",
    createdAt: new Date().toISOString(),
  });
  store.activities = store.activities.slice(0, 25);
}

const server = http.createServer(async (req, res) => {
  const clientIp = req.socket?.remoteAddress || "unknown";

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

  const url = new URL(req.url || "/", `http://localhost:${PORT}`);
  const pathname = url.pathname;

  try {
    // Health check (public)
    if (pathname === "/api/health" && req.method === "GET") {
      return sendJson(res, 200, { ok: true, sqlite: true }, req);
    }

    // Uploaded product images static serving (public GET)
    if (pathname.startsWith("/uploads/") && req.method === "GET") {
      ensureStore();
      const rawName = decodeURIComponent(pathname.slice("/uploads/".length));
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
      const contentType = mimeMap[ext] || "application/octet-stream";
      const fileBuf = fs.readFileSync(filePath);
      res.writeHead(200, {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=86400",
        ...corsHeadersFor(req),
      });
      return res.end(fileBuf);
    }

    // Admin image upload (PROTECTED)
    if (pathname === "/api/upload" && req.method === "POST") {
      if (!requireAdmin(req, res)) return;
      ensureStore();
      const body = await parseBody(req, 8 * 1024 * 1024);
      const dataUrl = String(body.dataUrl || "");
      const match = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl);
      if (!match) {
        return sendJson(res, 400, { error: "Invalid image format. Supported: PNG, JPG, WEBP, GIF" }, req);
      }
      const ext = match[1].toLowerCase() === "jpeg" ? "jpg" : match[1].toLowerCase();
      const buf = Buffer.from(match[2], "base64");
      if (buf.length > 5 * 1024 * 1024) {
        return sendJson(res, 413, { error: "Image must be 5 MB or smaller" }, req);
      }
      const fileName = `prod-${Date.now()}-${crypto.randomBytes(4).toString("hex")}.${ext}`;
      fs.writeFileSync(path.join(UPLOADS_DIR, fileName), buf);
      return sendJson(res, 201, { url: `/uploads/${fileName}`, fileName }, req);
    }

    // Admin authentication
    if (pathname === "/api/admin/login" && req.method === "POST") {
      if (isRateLimited(`login:${clientIp}`, 20, 15 * 60 * 1000)) {
        return sendJson(res, 429, { error: "Too many login attempts" }, req);
      }
      if (!ADMIN_USERNAME || !ADMIN_PASSWORD || !ADMIN_TOKEN_SECRET) {
        return sendJson(res, 503, { error: "Admin auth not configured on server" }, req);
      }
      const body = await parseBody(req, 16 * 1024);
      const userOk = safeEqualText(String(body.username || "").trim(), ADMIN_USERNAME);
      const passOk = safeEqualText(String(body.password || ""), ADMIN_PASSWORD);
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
      const store = readStore();
      return sendJson(res, 200, getStoreSettings(store), req);
    }

    if (
      pathname === "/api/settings" &&
      (req.method === "PUT" || req.method === "PATCH")
    ) {
      if (!requireAdmin(req, res)) return;
      const body = await parseBody(req, 16 * 1024);
      const store = readStore();
      const current = getStoreSettings(store);

      let nextWhatsapp = current.whatsappNumber;
      if (body.whatsappNumber !== undefined) {
        const rawWa = String(body.whatsappNumber || "").trim();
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
        const rawFb = String(body.facebookUrl || "").trim().slice(0, 300);
        if (rawFb && !/^https?:\/\//i.test(rawFb)) {
          return sendJson(
            res,
            400,
            { error: "Facebook URL must start with http:// or https://" },
            req
          );
        }
        nextFacebook = rawFb || DEFAULT_CONTACT_SETTINGS.facebookUrl;
      }

      store.settings = {
        whatsappNumber: nextWhatsapp,
        facebookUrl: nextFacebook,
      };
      store.activities.unshift({
        id: `act-${Date.now()}`,
        text: "تم تحديث إعدادات التواصل (واتساب / فيسبوك)",
        timeLabel: "الآن",
        createdAt: new Date().toISOString(),
      });
      store.activities = store.activities.slice(0, 25);
      writeStore(store);
      return sendJson(res, 200, store.settings, req);
    }

    // PRODUCTS: GET public (active products only, or ?all=1 for authenticated admin), mutations PROTECTED
    if (pathname === "/api/products" && req.method === "GET") {
      const store = readStore();
      const includeAll = url.searchParams.get("all") === "1";
      if (includeAll) {
        if (!requireAdmin(req, res)) return;
        return sendJson(res, 200, store.products, req);
      }
      return sendJson(
        res,
        200,
        store.products.filter((p) => p.active !== false),
        req
      );
    }

    if (pathname === "/api/products" && req.method === "POST") {
      if (!requireAdmin(req, res)) return;
      const body = await parseBody(req, 6 * 1024 * 1024);
      const titleAr = String(body.titleAr || "").trim().slice(0, 140);
      if (!titleAr) {
        return sendJson(res, 400, { error: "Product Arabic title is required" }, req);
      }
      const store = readStore();
      const stockNum = Math.max(0, Math.floor(Number(body.stock ?? 25) || 0));
      const cleanImages = Array.isArray(body.images)
        ? body.images.map((img) => String(img || "").trim()).filter(Boolean).slice(0, 8)
        : [];
      const newProduct = {
        id: String(Date.now()),
        titleAr,
        titleEn: String(body.titleEn || titleAr).trim().slice(0, 140),
        subtitleAr: String(body.subtitleAr || "عسل طبيعي 100%").trim().slice(0, 160),
        subtitleEn: String(body.subtitleEn || "100% Pure Honey").trim().slice(0, 160),
        descAr: String(body.descAr || "عسل طبيعي خام من مناحل عسل جاد.").trim().slice(0, 2000),
        descEn: String(body.descEn || "Pure raw honey from Gad Honey apiaries.").trim().slice(0, 2000),
        priceEgp: Math.max(1, Math.round(Number(body.priceEgp) || 250)),
        stock: stockNum,
        maxStock: Math.max(Math.floor(Number(body.maxStock ?? 60) || 60), stockNum, 1),
        badgeAr: String(body.badgeAr || "جديد").trim().slice(0, 50),
        badgeEn: String(body.badgeEn || "New").trim().slice(0, 50),
        image: String(body.image || cleanImages[0] || "hero-banner-1.jpg").trim(),
        images: cleanImages,
        categories: Array.isArray(body.categories) && body.categories.length > 0
          ? body.categories.slice(0, 6)
          : ["daily"],
        highlightsAr: Array.isArray(body.highlightsAr)
          ? body.highlightsAr.map((h) => String(h).trim()).filter(Boolean).slice(0, 8)
          : ["عسل طبيعي 100%", "خام غير مسخن", "من مناحل عسل جاد"],
        highlightsEn: Array.isArray(body.highlightsEn)
          ? body.highlightsEn.map((h) => String(h).trim()).filter(Boolean).slice(0, 8)
          : ["100% Pure Honey", "Raw & Unheated", "From Gad Honey"],
        active: body.active !== false,
      };
      store.products.unshift(newProduct);
      addActivity(store, `تمت إضافة منتج جديد: «${newProduct.titleAr}»`);
      writeStore(store);
      return sendJson(res, 201, newProduct, req);
    }

    if (pathname.startsWith("/api/products/") && (req.method === "PUT" || req.method === "PATCH")) {
      if (!requireAdmin(req, res)) return;
      const id = decodeURIComponent(pathname.replace("/api/products/", ""));
      const body = await parseBody(req, 6 * 1024 * 1024);
      const store = readStore();
      const idx = store.products.findIndex((p) => p.id === id);
      if (idx === -1) return sendJson(res, 404, { error: "Product not found" }, req);

      const prev = store.products[idx];
      const nextStock =
        body.stock !== undefined ? Math.max(0, Math.floor(Number(body.stock) || 0)) : prev.stock;
      const updated = {
        ...prev,
        ...(body.titleAr !== undefined ? { titleAr: String(body.titleAr).trim().slice(0, 140) } : {}),
        ...(body.titleEn !== undefined ? { titleEn: String(body.titleEn).trim().slice(0, 140) } : {}),
        ...(body.subtitleAr !== undefined ? { subtitleAr: String(body.subtitleAr).trim().slice(0, 160) } : {}),
        ...(body.subtitleEn !== undefined ? { subtitleEn: String(body.subtitleEn).trim().slice(0, 160) } : {}),
        ...(body.descAr !== undefined ? { descAr: String(body.descAr).trim().slice(0, 2000) } : {}),
        ...(body.descEn !== undefined ? { descEn: String(body.descEn).trim().slice(0, 2000) } : {}),
        ...(body.badgeAr !== undefined ? { badgeAr: String(body.badgeAr).trim().slice(0, 50) } : {}),
        ...(body.badgeEn !== undefined ? { badgeEn: String(body.badgeEn).trim().slice(0, 50) } : {}),
        ...(body.image !== undefined ? { image: String(body.image).trim() } : {}),
        ...(Array.isArray(body.images)
          ? { images: body.images.map((img) => String(img || "").trim()).filter(Boolean).slice(0, 8) }
          : {}),
        ...(Array.isArray(body.categories) ? { categories: body.categories.slice(0, 6) } : {}),
        ...(Array.isArray(body.highlightsAr)
          ? { highlightsAr: body.highlightsAr.map((h) => String(h).trim()).filter(Boolean).slice(0, 8) }
          : {}),
        ...(Array.isArray(body.highlightsEn)
          ? { highlightsEn: body.highlightsEn.map((h) => String(h).trim()).filter(Boolean).slice(0, 8) }
          : {}),
        ...(body.active !== undefined ? { active: Boolean(body.active) } : {}),
        priceEgp:
          body.priceEgp !== undefined ? Math.max(1, Math.round(Number(body.priceEgp) || prev.priceEgp)) : prev.priceEgp,
        stock: nextStock,
        maxStock:
          body.maxStock !== undefined
            ? Math.max(1, Math.floor(Number(body.maxStock) || 1), nextStock)
            : Math.max(prev.maxStock, nextStock),
      };
      store.products[idx] = updated;
      addActivity(store, `تم تحديث المنتج/المخزون: «${updated.titleAr}» (${updated.stock} متاح)`);
      writeStore(store);
      return sendJson(res, 200, updated, req);
    }

    if (pathname.startsWith("/api/products/") && req.method === "DELETE") {
      if (!requireAdmin(req, res)) return;
      const id = decodeURIComponent(pathname.replace("/api/products/", ""));
      const store = readStore();
      const target = store.products.find((p) => p.id === id);
      if (!target) return sendJson(res, 404, { error: "Product not found" }, req);
      store.products = store.products.filter((p) => p.id !== id);
      addActivity(store, `تم حذف المنتج: «${target.titleAr}»`);
      writeStore(store);
      return sendJson(res, 200, { deleted: true, id }, req);
    }

    // ORDERS: GET/PATCH/DELETE PROTECTED, POST public COD order submission
    if (pathname === "/api/orders" && req.method === "GET") {
      if (!requireAdmin(req, res)) return;
      const store = readStore();
      return sendJson(res, 200, store.orders, req);
    }

    if (pathname === "/api/orders" && req.method === "POST") {
      if (isRateLimited(`orders:${clientIp}`, 30, 15 * 60 * 1000)) {
        return sendJson(res, 429, { error: "Too many order attempts, please try again shortly" }, req);
      }
      const body = await parseBody(req, 128 * 1024);

      const fullName = String(body.fullName || "").trim().slice(0, 120);
      const whatsapp = normalizeEgyptianMobile(body.whatsapp);
      const altPhone = normalizeEgyptianMobile(body.altPhone);
      const governorate = String(body.governorate || "").trim().slice(0, 60);
      const address = String(body.address || "").trim().slice(0, 400);

      if (!fullName || !whatsapp || !governorate || !address) {
        return sendJson(
          res,
          400,
          { error: "Missing required customer order fields (fullName, whatsapp, governorate, address)" },
          req
        );
      }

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

      const rawItems = Array.isArray(body.items) ? body.items : [];
      if (rawItems.length === 0 || rawItems.length > 50) {
        return sendJson(res, 400, { error: "Order must contain between 1 and 50 items" }, req);
      }

      const store = readStore();
      const items = rawItems.map((it) => {
        const pid = String(it.id || "").slice(0, 64);
        const catalogProd = store.products.find((p) => String(p.id) === pid);
        const quantity = Math.max(1, Math.min(100, Math.floor(Number(it.quantity) || 1)));
        const fallbackPrice =
          it.priceEgp !== undefined
            ? Number(it.priceEgp)
            : Math.round(Number(it.price || 0) / 100);
        const unitPrice = catalogProd ? Number(catalogProd.priceEgp) : Math.max(1, Math.round(fallbackPrice || 0));
        return {
          id: pid,
          name: String(it.name || catalogProd?.titleAr || "منتج").slice(0, 160),
          quantity,
          priceEgp: unitPrice,
        };
      });

      const computedTotalEgp = items.reduce((s, it) => s + it.priceEgp * it.quantity, 0);
      const clientOrderNumber = String(body.orderNumber || "").trim().slice(0, 40);
      const idempotencyKey = String(body.idempotencyKey || clientOrderNumber || "").trim().slice(0, 80);

      // Prevent duplicate submission if same idempotencyKey/orderNumber already exists
      if (idempotencyKey) {
        const existingDup = store.orders.find(
          (o) =>
            o.idempotencyKey === idempotencyKey ||
            (Boolean(clientOrderNumber) && o.orderNumber === clientOrderNumber)
        );
        if (existingDup) {
          return sendJson(res, 200, {
            id: existingDup.id,
            orderNumber: existingDup.orderNumber,
            status: existingDup.status,
            totalEgp: existingDup.totalEgp,
            createdAt: existingDup.createdAt,
            duplicate: true,
          }, req);
        }
      }

      const orderNumber =
        clientOrderNumber || `GH-26-${Math.floor(2500 + Math.random() * 7000)}`;
      const nowIso = new Date().toISOString();
      const sessionId =
        typeof body.sessionId === "string" && /^[a-zA-Z0-9_-]{6,80}$/.test(body.sessionId)
          ? body.sessionId
          : undefined;

      const newOrder = {
        id: `ord-${Date.now()}`,
        orderNumber,
        idempotencyKey: idempotencyKey || undefined,
        sessionId,
        fullName,
        whatsapp,
        altPhone,
        governorate,
        address,
        items,
        totalEgp: computedTotalEgp,
        paymentMethod: "الدفع عند الاستلام",
        status: "طلب جديد",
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
        totalEgp: newOrder.totalEgp,
        createdAt: newOrder.createdAt,
      }, req);
    }

    if (pathname.startsWith("/api/orders/") && (req.method === "PATCH" || req.method === "PUT")) {
      if (!requireAdmin(req, res)) return;
      const id = decodeURIComponent(pathname.replace("/api/orders/", ""));
      const body = await parseBody(req, 64 * 1024);
      const result = applyOrderStatusUpdate(id, body.status, body.note);
      if (result.error) {
        return sendJson(res, result.status, { error: result.error }, req);
      }
      return sendJson(res, 200, result.order, req);
    }

    if (pathname.startsWith("/api/orders/") && req.method === "DELETE") {
      if (!requireAdmin(req, res)) return;
      const id = decodeURIComponent(pathname.replace("/api/orders/", ""));
      const store = readStore();
      const target = store.orders.find((o) => o.id === id);
      if (!target) return sendJson(res, 404, { error: "Order not found" }, req);
      store.orders = store.orders.filter((o) => o.id !== id);
      addActivity(store, `تم حذف الطلب ${target.orderNumber}`);
      writeStore(store);
      return sendJson(res, 200, { deleted: true, id }, req);
    }

    // HARVESTS CRUD (PROTECTED)
    if (pathname === "/api/harvests" && req.method === "POST") {
      if (!requireAdmin(req, res)) return;
      const body = await parseBody(req, 64 * 1024);
      const store = readStore();
      const newHarvest = {
        id: `harv-${Date.now()}`,
        batchCode: String(body.batchCode || `BATCH-${Math.floor(100 + Math.random() * 900)}`).slice(0, 60),
        apiaryName: String(body.apiaryName || "منحل عسل جاد").slice(0, 120),
        honeyType: String(body.honeyType || "عسل زهور خام").slice(0, 120),
        quantityKg: Math.max(0, Number(body.quantityKg) || 25),
        date: String(body.date || new Date().toISOString().slice(0, 10)).slice(0, 20),
        status: String(body.status || "متاح في المخزن").slice(0, 60),
      };
      store.harvests.unshift(newHarvest);
      addActivity(store, `تم تسجيل دفعة حصاد جديدة: ${newHarvest.batchCode}`);
      writeStore(store);
      return sendJson(res, 201, newHarvest, req);
    }

    if (pathname.startsWith("/api/harvests/") && req.method === "DELETE") {
      if (!requireAdmin(req, res)) return;
      const id = decodeURIComponent(pathname.replace("/api/harvests/", ""));
      const store = readStore();
      store.harvests = store.harvests.filter((h) => h.id !== id);
      writeStore(store);
      return sendJson(res, 200, { deleted: true, id }, req);
    }

    // FIRST-PARTY ANALYTICS INGESTION (Public, rate-limited, PII-free)
    if (pathname === "/api/analytics/events" && req.method === "POST") {
      if (isRateLimited(`events:${clientIp}`, 240, 60 * 1000)) {
        return sendJson(res, 429, { error: "Rate limit exceeded" }, req);
      }
      const body = await parseBody(req, 256 * 1024);
      const eventsList = Array.isArray(body.events) ? body.events : body.eventName ? [body] : [];
      if (eventsList.length === 0) {
        return sendJson(res, 400, { error: "No events provided" }, req);
      }
      const result = analyticsDb.recordEvents(eventsList);
      return sendJson(res, 202, { accepted: result.inserted }, req);
    }

    // ANALYTICS REPORTING ENDPOINTS (PROTECTED)
    if (pathname === "/api/analytics/summary" && req.method === "GET") {
      if (!requireAdmin(req, res)) return;
      const days = url.searchParams.get("days") || "30";
      const store = readStore();
      return sendJson(res, 200, analyticsDb.getSummary({ days, orders: store.orders }), req);
    }

    if (pathname === "/api/analytics/products" && req.method === "GET") {
      if (!requireAdmin(req, res)) return;
      const days = url.searchParams.get("days") || "30";
      const store = readStore();
      return sendJson(
        res,
        200,
        analyticsDb.getProducts({ days, products: store.products, orders: store.orders }),
        req
      );
    }

    if (pathname === "/api/analytics/funnel" && req.method === "GET") {
      if (!requireAdmin(req, res)) return;
      const days = url.searchParams.get("days") || "30";
      const store = readStore();
      return sendJson(res, 200, analyticsDb.getFunnel({ days, orders: store.orders }), req);
    }

    if (pathname === "/api/analytics/traffic" && req.method === "GET") {
      if (!requireAdmin(req, res)) return;
      const days = url.searchParams.get("days") || "30";
      return sendJson(res, 200, analyticsDb.getTraffic({ days }), req);
    }

    // CUSTOMER FEEDBACK (POST public, GET & PATCH protected)
    if (pathname === "/api/feedback" && req.method === "POST") {
      if (isRateLimited(`feedback:${clientIp}`, 15, 15 * 60 * 1000)) {
        return sendJson(res, 429, { error: "Too many feedback submissions" }, req);
      }
      const body = await parseBody(req, 32 * 1024);
      const resData = analyticsDb.recordFeedback({
        rating: body.rating,
        category: body.category,
        comment: body.comment,
        sessionId: body.sessionId,
        pagePath: body.pagePath,
      });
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
          profileImage: it.profileImage || "",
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
      if (!requireAdmin(req, res)) return;
      const id = decodeURIComponent(pathname.replace("/api/feedback/", ""));
      const body = await parseBody(req, 16 * 1024);
      if (body.profileImage !== undefined && !isValidProfileImageUrl(body.profileImage)) {
        return sendJson(
          res,
          400,
          { error: "رابط الصورة يجب أن يبدأ بـ http:// أو https:// أو يكون صورة مرفوعة من لوحة التحكم" },
          req
        );
      }
      const updated = analyticsDb.updateFeedback(id, {
        reviewed: body.reviewed,
        adminNote: body.adminNote,
        displayName: body.displayName,
        profileImage: body.profileImage,
      });
      if (!updated) return sendJson(res, 404, { error: "Feedback not found" }, req);
      return sendJson(res, 200, updated, req);
    }

    if (pathname.startsWith("/api/feedback/") && req.method === "DELETE") {
      if (!requireAdmin(req, res)) return;
      const id = decodeURIComponent(pathname.replace("/api/feedback/", ""));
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

ensureStore();
server.listen(PORT, () => {
  console.log(`Gad Honey API running on http://localhost:${PORT} (data: ${DATA_DIR})`);
  telegramBot.start();
});

function shutdown(signal) {
  console.log(`${signal} received. Closing Gad Honey API safely...`);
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
