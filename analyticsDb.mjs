import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";

export const ALLOWED_EVENT_NAMES = new Set([
  "page_view",
  "product_view",
  "search_performed",
  "benefit_tab_selected",
  "add_to_cart",
  "remove_from_cart",
  "cart_viewed",
  "checkout_started",
  "checkout_validation_failed",
  "checkout_abandoned",
  "order_submitted",
  "order_status_changed",
  "feedback_submitted",
]);

// Events that only trusted server code may create. The public ingestion
// endpoint must never be able to forge orders, status changes, or feedback.
export const SERVER_ONLY_EVENT_NAMES = new Set([
  "order_submitted",
  "order_status_changed",
  "feedback_submitted",
]);
export const PUBLIC_EVENT_NAMES = new Set(
  [...ALLOWED_EVENT_NAMES].filter((name) => !SERVER_ONLY_EVENT_NAMES.has(name))
);

export const ALLOWED_FEEDBACK_CATEGORIES = new Set([
  "Product quality",
  "Website experience",
  "Delivery experience",
  "Customer service",
  "Other",
]);

const ID_PATTERN = /^[a-zA-Z0-9_-]{6,80}$/;
const PRODUCT_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
const CATEGORY_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
const MAX_METADATA_BYTES = 1024;

function boundedNumber(value, min, max) {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max
    ? value
    : undefined;
}
function boundedInteger(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max ? value : undefined;
}
function enumString(value, allowed) {
  return typeof value === "string" && allowed.has(value) ? value : undefined;
}
function safeSearchQuery(value) {
  if (typeof value !== "string") return undefined;
  const query = value.trim().slice(0, 80);
  if (!query) return undefined;
  // Search terms are useful merchandising data, but never retain values that
  // look like contact details, credentials, or long numeric identifiers.
  if (
    /[^\s@]+@[^\s@]+\.[^\s@]+/.test(query) ||
    /(?:\+?20|0)?1\d{9}/.test(query.replace(/[\s-]/g, "")) ||
    /\d{7,}/.test(query) ||
    /(?:token|password|secret|api[_-]?key|bearer)\s*[:=]/i.test(query)
  ) return undefined;
  return query;
}
function stringArray(value, allowed, maxItems = 10) {
  if (!Array.isArray(value)) return undefined;
  const clean = [...new Set(value.filter((item) => typeof item === "string" && allowed.has(item)))].slice(0, maxItems);
  return clean.length ? clean : undefined;
}

const PUBLIC_METADATA_RULES = {
  page_view: {
    hasSearch: (v) => typeof v === "boolean" ? v : undefined,
  },
  product_view: {
    source: (v) => enumString(v, new Set(["home", "home_benefit_tab", "products_page", "product_page", "search", "related"])),
  },
  search_performed: {
    query: safeSearchQuery,
    resultsCount: (v) => boundedInteger(v, 0, 100_000),
  },
  benefit_tab_selected: {
    tabId: (v) => enumString(v, new Set(["daily", "immunity", "gifts", "raw"])),
  },
  add_to_cart: {
    quantity: (v) => boundedInteger(v, 1, 100),
    priceEgp: (v) => boundedNumber(v, 0, 1_000_000),
    source: (v) => enumString(v, new Set(["home", "home_benefit_tab", "products_page", "product_page", "cart_increment"])),
  },
  remove_from_cart: {
    quantityRemoved: (v) => boundedInteger(v, 1, 100),
    reason: (v) => enumString(v, new Set(["remove_button", "decrement"])),
  },
  cart_viewed: {
    itemCount: (v) => boundedInteger(v, 0, 10_000),
    cartTotalEgp: (v) => boundedNumber(v, 0, 100_000_000),
  },
  checkout_started: {
    itemCount: (v) => boundedInteger(v, 0, 10_000),
    cartTotalEgp: (v) => boundedNumber(v, 0, 100_000_000),
  },
  checkout_validation_failed: {
    invalidFields: (v) => stringArray(v, new Set([
      "fullName", "whatsapp", "altPhone", "governorate", "address", "items", "cart",
    ])),
  },
  checkout_abandoned: {
    lastField: (v) => enumString(v, new Set([
      "fullName", "whatsapp", "altPhone", "governorate", "address", "submit", "unknown",
    ])),
    touchedCount: (v) => boundedInteger(v, 0, 20),
    cartTotalEgp: (v) => boundedNumber(v, 0, 100_000_000),
    durationSec: (v) => boundedInteger(v, 0, 86_400),
  },
};

const SERVER_METADATA_RULES = {
  order_submitted: {
    orderId: (v) => typeof v === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(v) ? v : undefined,
    orderNumber: (v) => typeof v === "string" && /^[A-Z0-9-]{1,40}$/.test(v) ? v : undefined,
    governorate: (v) => typeof v === "string" && v.length <= 60 ? v : undefined,
    totalEgp: (v) => boundedNumber(v, 0, 100_000_000),
    itemCount: (v) => boundedInteger(v, 0, 10_000),
    paymentMethod: (v) => enumString(v, new Set(["COD"])),
  },
  order_status_changed: {
    orderId: (v) => typeof v === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(v) ? v : undefined,
    orderNumber: (v) => typeof v === "string" && /^[A-Z0-9-]{1,40}$/.test(v) ? v : undefined,
    previousStatus: (v) => typeof v === "string" && v.length <= 40 ? v : undefined,
    newStatus: (v) => typeof v === "string" && v.length <= 40 ? v : undefined,
    totalEgp: (v) => boundedNumber(v, 0, 100_000_000),
  },
  feedback_submitted: {
    rating: (v) => boundedInteger(v, 1, 5),
    category: (v) => enumString(v, ALLOWED_FEEDBACK_CATEGORIES),
    hasComment: (v) => typeof v === "boolean" ? v : undefined,
  },
};

function sanitizeAllowlistedMetadata(eventName, input, rulesByEvent) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const rules = rulesByEvent[eventName] || {};
  const out = {};
  for (const [key, validate] of Object.entries(rules)) {
    if (!Object.prototype.hasOwnProperty.call(input, key)) continue;
    const value = validate(input[key]);
    if (value !== undefined) out[key] = value;
  }
  if (!Object.keys(out).length) return null;
  return Buffer.byteLength(JSON.stringify(out), "utf8") <= MAX_METADATA_BYTES ? out : null;
}

function sanitizePath(value) {
  if (typeof value !== "string") return "/";
  let pathname = value.trim().slice(0, 500);
  try {
    pathname = new URL(pathname, "https://gad-honey.invalid").pathname;
  } catch {
    return "/";
  }
  try { pathname = decodeURIComponent(pathname); } catch { return "/"; }
  pathname = pathname.replace(/[\u0000-\u001f\u007f]/g, "");
  if (!pathname.startsWith("/") || pathname.startsWith("//")) return "/";
  return pathname.slice(0, 200);
}

function sanitizeReferrer(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed = new URL(value.trim());
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) return null;
    return parsed.origin.slice(0, 200);
  } catch {
    return null;
  }
}

function sanitizeProfileImage(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().slice(0, 500);
  if (!trimmed) return "";
  if (/^\/uploads\/[a-zA-Z0-9._-]+$/.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function createAnalyticsDb(dataDir, filename = "analytics.db", options = {}) {
  if (typeof filename !== "string" || path.basename(filename) !== filename || !filename.endsWith(".db")) {
    throw new TypeError("Analytics database filename must be a plain .db filename");
  }
  const retentionDays = Number(options.retentionDays ?? process.env.ANALYTICS_RETENTION_DAYS ?? 180);
  const maxEvents = Number(options.maxEvents ?? process.env.ANALYTICS_MAX_EVENTS ?? 250_000);
  if (!Number.isInteger(retentionDays) || retentionDays < 7 || retentionDays > 730) {
    throw new TypeError("ANALYTICS_RETENTION_DAYS must be an integer between 7 and 730");
  }
  if (!Number.isInteger(maxEvents) || maxEvents < 1_000 || maxEvents > 5_000_000) {
    throw new TypeError("ANALYTICS_MAX_EVENTS must be an integer between 1000 and 5000000");
  }
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const dbPath = path.join(dataDir, filename);
  const db = new DatabaseSync(dbPath);
  try {
    fs.chmodSync(dataDir, 0o700);
    if (fs.existsSync(dbPath)) fs.chmodSync(dbPath, 0o600);
  } catch { /* Windows ACLs are host-managed. */ }

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS analytics_events (
      id TEXT PRIMARY KEY,
      event_name TEXT NOT NULL,
      session_id TEXT NOT NULL,
      visitor_id TEXT,
      path TEXT NOT NULL,
      referrer TEXT,
      device_type TEXT,
      locale TEXT,
      product_id TEXT,
      product_category TEXT,
      metadata_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_events_created_at ON analytics_events(created_at);
    CREATE INDEX IF NOT EXISTS idx_events_name_created ON analytics_events(event_name, created_at);
    CREATE INDEX IF NOT EXISTS idx_events_session ON analytics_events(session_id);
    CREATE INDEX IF NOT EXISTS idx_events_product ON analytics_events(product_id, event_name);
    CREATE INDEX IF NOT EXISTS idx_events_path ON analytics_events(path);

    CREATE TABLE IF NOT EXISTS customer_feedback (
      id TEXT PRIMARY KEY,
      rating INTEGER NOT NULL CHECK(rating >= 1 AND rating <= 5),
      category TEXT NOT NULL,
      comment TEXT,
      session_id TEXT,
      page_path TEXT,
      reviewed INTEGER NOT NULL DEFAULT 0,
      reviewed_at TEXT,
      admin_note TEXT,
      display_name TEXT,
      profile_image TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_feedback_created ON customer_feedback(created_at);
    CREATE INDEX IF NOT EXISTS idx_feedback_reviewed ON customer_feedback(reviewed);
  `);

  // Keep existing local databases compatible when new feedback display fields are added.
  const feedbackColumns = db.prepare("PRAGMA table_info(customer_feedback)").all();
  const feedbackColumnNames = new Set(feedbackColumns.map((column) => column.name));
  if (!feedbackColumnNames.has("display_name")) {
    db.exec("ALTER TABLE customer_feedback ADD COLUMN display_name TEXT");
  }
  if (!feedbackColumnNames.has("profile_image")) {
    db.exec("ALTER TABLE customer_feedback ADD COLUMN profile_image TEXT");
  }

  const insertEventStmt = db.prepare(`
    INSERT OR IGNORE INTO analytics_events (
      id, event_name, session_id, visitor_id, path, referrer,
      device_type, locale, product_id, product_category, metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertFeedbackStmt = db.prepare(`
    INSERT INTO customer_feedback (
      id, rating, category, comment, session_id, page_path, reviewed, reviewed_at, admin_note, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?)
  `);

  function clampDays(rawDays) {
    const n = Number(rawDays);
    if (!Number.isFinite(n)) return 30;
    return Math.min(365, Math.max(1, Math.floor(n)));
  }

  function cutoffIso(days) {
    return new Date(Date.now() - clampDays(days) * 24 * 60 * 60 * 1000).toISOString();
  }

  // Custom date range (من تاريخ لحد تاريخ): from/to are YYYY-MM-DD, end day inclusive.
  function parseDateKey(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const [y, m, d] = value.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
    return dt;
  }
  function dateKeyOf(dt) { return dt.toISOString().slice(0, 10); }
  function resolveRange({ days = 30, from = null, to = null } = {}) {
    const fromDt = parseDateKey(from);
    const toDt = parseDateKey(to);
    if (fromDt && toDt) {
      let start = fromDt, end = toDt;
      if (start > end) [start, end] = [end, start];
      const MAX_RANGE_DAYS = 1096;
      let rangeDays = Math.round((end - start) / 86400000) + 1;
      if (rangeDays > MAX_RANGE_DAYS) {
        start = new Date(end.getTime() - (MAX_RANGE_DAYS - 1) * 86400000);
        rangeDays = MAX_RANGE_DAYS;
      }
      return {
        custom: true,
        from: dateKeyOf(start),
        to: dateKeyOf(end),
        startIso: `${dateKeyOf(start)}T00:00:00.000Z`,
        endIso: new Date(end.getTime() + 86400000).toISOString(),
        endDate: end,
        rangeDays,
        days: rangeDays,
      };
    }
    const d = clampDays(days);
    const today = new Date();
    const endDate = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
    return {
      custom: false, from: null, to: null,
      startIso: cutoffIso(d), endIso: null, endDate, rangeDays: d, days: d,
    };
  }
  // SQL fragment + params for created_at within range.
  function rangeWhere(range) {
    return range.endIso
      ? { sql: "created_at >= ? AND created_at < ?", params: [range.startIso, range.endIso] }
      : { sql: "created_at >= ?", params: [range.startIso] };
  }
  function inRange(ts, range) {
    return ts >= range.startIso && (!range.endIso || ts < range.endIso);
  }

  let lastPruneAt = 0;
  function pruneAnalytics(force = false) {
    const now = Date.now();
    if (!force && now - lastPruneAt < 60 * 60 * 1000) return;
    lastPruneAt = now;
    const cutoff = new Date(now - retentionDays * 24 * 60 * 60 * 1000).toISOString();
    db.prepare("DELETE FROM analytics_events WHERE created_at < ?").run(cutoff);
    const count = Number(db.prepare("SELECT COUNT(*) AS count FROM analytics_events").get()?.count || 0);
    if (count > maxEvents) {
      db.prepare(
        `DELETE FROM analytics_events
         WHERE id IN (SELECT id FROM analytics_events ORDER BY created_at ASC, rowid ASC LIMIT ?)`
      ).run(count - maxEvents);
    }
  }
  pruneAnalytics(true);

  function recordEvents(rawEvents) {
    if (!Array.isArray(rawEvents)) return { inserted: 0, rejected: 0 };
    const batch = rawEvents.slice(0, 50);
    let inserted = 0;
    let rejected = rawEvents.length - batch.length;
    const receivedAt = new Date().toISOString();

    db.exec("BEGIN");
    try {
      for (const ev of batch) {
        if (!ev || typeof ev !== "object" || Array.isArray(ev)) { rejected += 1; continue; }
        const eventName = typeof ev.eventName === "string" ? ev.eventName.trim() : "";
        if (!PUBLIC_EVENT_NAMES.has(eventName)) { rejected += 1; continue; }

        const sessionId = typeof ev.sessionId === "string" ? ev.sessionId.trim() : "";
        if (!ID_PATTERN.test(sessionId)) { rejected += 1; continue; }
        const visitorId = typeof ev.visitorId === "string" && ID_PATTERN.test(ev.visitorId)
          ? ev.visitorId
          : null;
        const productId = typeof ev.productId === "string" && PRODUCT_ID_PATTERN.test(ev.productId)
          ? ev.productId
          : null;
        const productCategory = typeof ev.productCategory === "string" && CATEGORY_PATTERN.test(ev.productCategory)
          ? ev.productCategory
          : null;
        const cleanMeta = sanitizeAllowlistedMetadata(
          eventName,
          ev.metadata ?? ev.properties ?? null,
          PUBLIC_METADATA_RULES
        );

        const info = insertEventStmt.run(
          `evt_${crypto.randomUUID()}`,
          eventName,
          sessionId,
          visitorId,
          sanitizePath(ev.path),
          sanitizeReferrer(ev.referrer),
          ["mobile", "tablet", "desktop"].includes(ev.deviceType) ? ev.deviceType : "desktop",
          ["ar", "en"].includes(ev.locale) ? ev.locale : "ar",
          productId,
          productCategory,
          cleanMeta ? JSON.stringify(cleanMeta) : null,
          receivedAt
        );
        if (info.changes > 0) inserted += 1;
      }
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    pruneAnalytics();
    return { inserted, rejected };
  }

  function recordServerEvent({
    eventName,
    sessionId,
    path: pagePath = "/",
    productId = null,
    productCategory = null,
    metadata = null,
    createdAt = new Date().toISOString(),
  }) {
    if (!ALLOWED_EVENT_NAMES.has(eventName)) return;
    const safeSession =
      typeof sessionId === "string" && ID_PATTERN.test(sessionId)
        ? sessionId
        : `srv_${crypto.randomUUID()}`;
    const safeCreatedAt = Number.isFinite(Date.parse(createdAt))
      ? new Date(createdAt).toISOString()
      : new Date().toISOString();
    const cleanMeta = sanitizeAllowlistedMetadata(eventName, metadata, SERVER_METADATA_RULES);
    insertEventStmt.run(
      `evt_${crypto.randomUUID()}`,
      eventName,
      safeSession,
      null,
      sanitizePath(pagePath),
      null,
      "desktop",
      "ar",
      typeof productId === "string" && PRODUCT_ID_PATTERN.test(productId) ? productId : null,
      typeof productCategory === "string" && CATEGORY_PATTERN.test(productCategory) ? productCategory : null,
      cleanMeta ? JSON.stringify(cleanMeta) : null,
      safeCreatedAt
    );
  }

  function recordFeedback({ rating, category, comment, sessionId, pagePath }) {
    const numRating = rating;
    if (!Number.isInteger(numRating) || numRating < 1 || numRating > 5) {
      return { error: "Rating must be between 1 and 5" };
    }
    const cleanCategory = ALLOWED_FEEDBACK_CATEGORIES.has(category) ? category : "Other";
    const cleanComment =
      typeof comment === "string" ? comment.trim().slice(0, 1000) : "";
    const cleanSession =
      typeof sessionId === "string" && ID_PATTERN.test(sessionId)
        ? sessionId
        : null;
    const cleanPath = sanitizePath(pagePath);
    const id = `fb_${crypto.randomUUID()}`;
    const createdAt = new Date().toISOString();

    insertFeedbackStmt.run(
      id,
      numRating,
      cleanCategory,
      cleanComment || null,
      cleanSession,
      cleanPath,
      createdAt
    );

    recordServerEvent({
      eventName: "feedback_submitted",
      sessionId: cleanSession || `fb_${id}`,
      path: cleanPath,
      metadata: {
        rating: numRating,
        category: cleanCategory,
        hasComment: Boolean(cleanComment),
      },
      createdAt,
    });

    return {
      feedback: {
        id,
        rating: numRating,
        category: cleanCategory,
        comment: cleanComment || "",
        pagePath: cleanPath,
        reviewed: false,
        reviewedAt: null,
        adminNote: null,
        createdAt,
      },
    };
  }

  function getFeedbackSummary({ days = 30, reviewedFilter = "all" } = {}) {
    const d = clampDays(days);
    const cutoff = cutoffIso(d);

    let whereSql = "WHERE created_at >= ?";
    const params = [cutoff];
    if (reviewedFilter === "pending") {
      whereSql += " AND reviewed = 0";
    } else if (reviewedFilter === "reviewed") {
      whereSql += " AND reviewed = 1";
    }

    const items = db
      .prepare(
        `SELECT id, rating, category, comment, page_path, reviewed, reviewed_at, admin_note, display_name, profile_image, created_at
         FROM customer_feedback
         ${whereSql}
         ORDER BY created_at DESC
         LIMIT 200`
      )
      .all(...params)
      .map((r) => ({
        id: r.id,
        rating: r.rating,
        category: r.category,
        comment: r.comment || "",
        pagePath: r.page_path || "/",
        reviewed: Boolean(r.reviewed),
        reviewedAt: r.reviewed_at || null,
        adminNote: r.admin_note || null,
        displayName: r.display_name || "",
        profileImage: r.profile_image || "",
        createdAt: r.created_at,
      }));

    const stats = db
      .prepare(
        `SELECT
           COUNT(*) AS totalCount,
           ROUND(AVG(rating), 2) AS avgRating,
           SUM(CASE WHEN reviewed = 0 THEN 1 ELSE 0 END) AS pendingCount
         FROM customer_feedback
         WHERE created_at >= ?`
      )
      .get(cutoff);

    const byCategory = db
      .prepare(
        `SELECT category, COUNT(*) AS count, ROUND(AVG(rating), 2) AS avgRating
         FROM customer_feedback
         WHERE created_at >= ?
         GROUP BY category
         ORDER BY count DESC`
      )
      .all(cutoff)
      .map((r) => ({
        category: r.category,
        count: Number(r.count || 0),
        avgRating: Number(r.avgRating || 0),
      }));

    return {
      days: d,
      totalCount: Number(stats?.totalCount || 0),
      averageRating: Number(stats?.avgRating || 0),
      pendingCount: Number(stats?.pendingCount || 0),
      byCategory,
      items,
    };
  }

  function updateFeedback(id, { reviewed, adminNote, displayName, profileImage }) {
    const existing = db
      .prepare(`SELECT id, reviewed, reviewed_at, display_name, profile_image FROM customer_feedback WHERE id = ?`)
      .get(id);
    if (!existing) return null;

    const nextReviewed =
      typeof reviewed === "boolean" ? (reviewed ? 1 : 0) : existing.reviewed;
    const reviewedAt = nextReviewed
      ? existing.reviewed ? existing.reviewed_at || new Date().toISOString() : new Date().toISOString()
      : null;
    const cleanNote =
      typeof adminNote === "string" ? adminNote.trim().slice(0, 500) : null;

    const updates = ["reviewed = ?", "reviewed_at = ?", "admin_note = COALESCE(?, admin_note)"];
    const params = [nextReviewed, reviewedAt, cleanNote];
    if (typeof displayName === "string") {
      updates.push("display_name = ?");
      params.push(displayName.trim().slice(0, 80));
    }
    if (typeof profileImage === "string") {
      const safeImage = sanitizeProfileImage(profileImage);
      if (safeImage !== null) {
        updates.push("profile_image = ?");
        params.push(safeImage);
      }
    }
    params.push(id);
    db.prepare(`UPDATE customer_feedback SET ${updates.join(", ")} WHERE id = ?`).run(...params);

    const row = db
      .prepare(
        `SELECT id, rating, category, comment, page_path, reviewed, reviewed_at, admin_note, display_name, profile_image, created_at
         FROM customer_feedback WHERE id = ?`
      )
      .get(id);

    return {
      id: row.id,
      rating: row.rating,
      category: row.category,
      comment: row.comment || "",
      pagePath: row.page_path || "/",
      reviewed: Boolean(row.reviewed),
      reviewedAt: row.reviewed_at || null,
      adminNote: row.admin_note || null,
      displayName: row.display_name || "",
      profileImage: row.profile_image || "",
      createdAt: row.created_at,
    };
  }

  function deleteFeedback(id) {
    const res = db
      .prepare(`DELETE FROM customer_feedback WHERE id = ?`)
      .run(id);
    return Number(res?.changes || 0) > 0;
  }

  function computeCodOrderMetrics(orders, range) {
    const periodOrders = orders.filter((o) => inRange(o.createdAt || "", range));

    const submittedOrders = periodOrders.length;
    const preparingOrders = periodOrders.filter((o) =>
      ["طلب جديد", "قيد التجهيز"].includes(o.status)
    ).length;
    const confirmedOnlyOrders = periodOrders.filter((o) => o.status === "تم التأكيد").length;
    const confirmedOrBeyondOrders = periodOrders.filter((o) =>
      ["تم التأكيد", "تم الشحن", "تم التسليم"].includes(o.status)
    ).length;
    const shippedInTransitOrders = periodOrders.filter((o) => o.status === "تم الشحن").length;
    const shippedOrDeliveredOrders = periodOrders.filter((o) =>
      ["تم الشحن", "تم التسليم"].includes(o.status)
    ).length;
    const deliveredOrdersList = periodOrders.filter((o) => o.status === "تم التسليم");
    const deliveredOrders = deliveredOrdersList.length;
    const cancelledOrders = periodOrders.filter((o) => o.status === "ملغي").length;
    const returnedOrders = periodOrders.filter((o) => o.status === "مرتجع").length;

    // COD Revenue Rules: ONLY delivered orders count as realized revenue
    const realizedRevenueEgp = deliveredOrdersList.reduce(
      (sum, o) => sum + (Number(o.totalEgp) || 0),
      0
    );

    // Pipeline value = new + preparing(legacy) + confirmed + shipped (undelivered)
    const pipelineValueEgp = periodOrders
      .filter((o) => ["طلب جديد", "قيد التجهيز", "تم التأكيد", "تم الشحن"].includes(o.status))
      .reduce((sum, o) => sum + (Number(o.totalEgp) || 0), 0);

    const cancelledOrReturnedValueEgp = periodOrders
      .filter((o) => o.status === "ملغي" || o.status === "مرتجع")
      .reduce((sum, o) => sum + (Number(o.totalEgp) || 0), 0);

    // Delivery Success Rate = Delivered / (Delivered + Cancelled + Returned) * 100
    const completedOutcomes = deliveredOrders + cancelledOrders + returnedOrders;
    const deliverySuccessRate =
      completedOutcomes > 0
        ? Math.round((deliveredOrders / completedOutcomes) * 1000) / 10
        : 0;

    const cancellationRate =
      submittedOrders > 0
        ? Math.round((cancelledOrders / submittedOrders) * 1000) / 10
        : 0;

    const returnRate =
      submittedOrders > 0
        ? Math.round((returnedOrders / submittedOrders) * 1000) / 10
        : 0;

    const deliveredShareOfSubmittedRate =
      submittedOrders > 0
        ? Math.round((deliveredOrders / submittedOrders) * 1000) / 10
        : 0;

    const avgDeliveredOrderEgp =
      deliveredOrders > 0 ? Math.round(realizedRevenueEgp / deliveredOrders) : 0;

    return {
      periodOrders,
      submittedOrders,
      preparingOrders,
      confirmedOnlyOrders,
      confirmedOrBeyondOrders,
      shippedInTransitOrders,
      shippedOrDeliveredOrders,
      deliveredOrders,
      cancelledOrders,
      returnedOrders,
      realizedRevenueEgp,
      pipelineValueEgp,
      cancelledOrReturnedValueEgp,
      deliverySuccessRate,
      deliverySuccessFormula: "delivered / (delivered + cancelled + returned) * 100",
      completedOutcomes,
      deliveredShareOfSubmittedRate,
      cancellationRate,
      returnRate,
      avgDeliveredOrderEgp,
    };
  }

  function getSummary({ days = 30, from = null, to = null, orders = [] } = {}) {
    const range = resolveRange({ days, from, to });
    const d = range.days;
    const cutoff = range.startIso;
    const rw = rangeWhere(range);

    const countsRow = db
      .prepare(
        `SELECT
           COUNT(DISTINCT session_id) AS totalVisitors,
           SUM(CASE WHEN event_name = 'page_view' THEN 1 ELSE 0 END) AS totalPageViews,
           SUM(CASE WHEN event_name = 'product_view' THEN 1 ELSE 0 END) AS totalProductViews,
           SUM(CASE WHEN event_name = 'add_to_cart' THEN 1 ELSE 0 END) AS totalAddToCart,
           SUM(CASE WHEN event_name = 'remove_from_cart' THEN 1 ELSE 0 END) AS totalRemoveFromCart,
           SUM(CASE WHEN event_name = 'search_performed' THEN 1 ELSE 0 END) AS totalSearches,
           SUM(CASE WHEN event_name = 'checkout_started' THEN 1 ELSE 0 END) AS totalCheckoutStarted,
           SUM(CASE WHEN event_name = 'checkout_abandoned' THEN 1 ELSE 0 END) AS totalCheckoutAbandoned
         FROM analytics_events
         WHERE ${rw.sql}`
      )
      .get(...rw.params);

    const cod = computeCodOrderMetrics(orders, range);
    const totalVisitors = Number(countsRow?.totalVisitors || 0);
    const conversionRate =
      totalVisitors > 0
        ? Math.round((cod.submittedOrders / totalVisitors) * 10000) / 100
        : 0;
    const deliveredConversionRate =
      totalVisitors > 0
        ? Math.round((cod.deliveredOrders / totalVisitors) * 10000) / 100
        : 0;

    // Daily series: last 14 days for presets, last 31 days of a custom range.
    const chartDaysCount = range.custom ? Math.min(range.rangeDays, 31) : Math.min(d, 14);
    const dailySeries = [];
    for (let i = chartDaysCount - 1; i >= 0; i--) {
      const dayDate = new Date(range.endDate.getTime() - i * 86400 * 1000);
      const dayKey = dayDate.toISOString().slice(0, 10);
      const dayOrders = orders.filter((o) => (o.createdAt || "").slice(0, 10) === dayKey);
      const deliveredRev = dayOrders
        .filter((o) => o.status === "تم التسليم")
        .reduce((s, o) => s + (Number(o.totalEgp) || 0), 0);
      const pipelineRev = dayOrders
        .filter((o) => ["طلب جديد", "قيد التجهيز", "تم التأكيد", "تم الشحن"].includes(o.status))
        .reduce((s, o) => s + (Number(o.totalEgp) || 0), 0);
      dailySeries.push({
        date: dayKey,
        dayNumber: dayDate.getUTCDate(),
        submittedOrders: dayOrders.length,
        deliveredOrders: dayOrders.filter((o) => o.status === "تم التسليم").length,
        realizedRevenueEgp: deliveredRev,
        pipelineValueEgp: pipelineRev,
      });
    }

    return {
      days: d,
      from: range.from,
      to: range.to,
      cutoff,
      totalVisitors,
      totalPageViews: Number(countsRow?.totalPageViews || 0),
      totalProductViews: Number(countsRow?.totalProductViews || 0),
      totalAddToCart: Number(countsRow?.totalAddToCart || 0),
      totalRemoveFromCart: Number(countsRow?.totalRemoveFromCart || 0),
      totalSearches: Number(countsRow?.totalSearches || 0),
      totalCheckoutStarted: Number(countsRow?.totalCheckoutStarted || 0),
      totalCheckoutAbandoned: Number(countsRow?.totalCheckoutAbandoned || 0),
      submittedOrders: cod.submittedOrders,
      preparingOrders: cod.preparingOrders,
      confirmedOnlyOrders: cod.confirmedOnlyOrders,
      confirmedOrders: cod.confirmedOrBeyondOrders,
      shippedInTransitOrders: cod.shippedInTransitOrders,
      shippedOrders: cod.shippedOrDeliveredOrders,
      deliveredOrders: cod.deliveredOrders,
      cancelledOrders: cod.cancelledOrders,
      returnedOrders: cod.returnedOrders,
      realizedRevenueEgp: cod.realizedRevenueEgp,
      pipelineValueEgp: cod.pipelineValueEgp,
      cancelledOrReturnedValueEgp: cod.cancelledOrReturnedValueEgp,
      avgDeliveredOrderEgp: cod.avgDeliveredOrderEgp,
      deliverySuccessRate: cod.deliverySuccessRate,
      deliverySuccessFormula: cod.deliverySuccessFormula,
      completedOutcomes: cod.completedOutcomes,
      deliveredShareOfSubmittedRate: cod.deliveredShareOfSubmittedRate,
      cancellationRate: cod.cancellationRate,
      returnRate: cod.returnRate,
      conversionRate,
      deliveredConversionRate,
      dailySeries,
    };
  }

  function getFunnel({ days = 30, from = null, to = null, orders = [] } = {}) {
    const range = resolveRange({ days, from, to });
    const d = range.days;
    const rw = rangeWhere(range);
    const cod = computeCodOrderMetrics(orders, range);

    const rows = db
      .prepare(
        `SELECT
           COUNT(DISTINCT session_id) AS visitors,
           COUNT(DISTINCT CASE WHEN event_name = 'product_view' THEN session_id END) AS productViewers,
           COUNT(DISTINCT CASE WHEN event_name IN ('add_to_cart', 'cart_viewed') THEN session_id END) AS cartUsers,
           COUNT(DISTINCT CASE WHEN event_name = 'checkout_started' THEN session_id END) AS checkoutStarters,
           COUNT(DISTINCT CASE WHEN event_name = 'checkout_abandoned' THEN session_id END) AS checkoutAbandoners,
           COUNT(DISTINCT CASE WHEN event_name = 'order_submitted' THEN session_id END) AS sessionSubmittedOrders
         FROM analytics_events
         WHERE ${rw.sql}`
      )
      .get(...rw.params);

    const visitors = Number(rows?.visitors || 0);
    const productViewers = Number(rows?.productViewers || 0);
    const cartUsers = Number(rows?.cartUsers || 0);
    const checkoutStarters = Number(rows?.checkoutStarters || 0);
    const checkoutAbandoners = Number(rows?.checkoutAbandoners || 0);

    const steps = [
      { key: "visitors", labelAr: "الزوار (جلسات)", labelEn: "Visitors (Sessions)", count: visitors },
      { key: "product_viewers", labelAr: "مشاهدو المنتجات", labelEn: "Product Viewers", count: productViewers },
      { key: "cart_users", labelAr: "مستخدمو السلة", labelEn: "Cart Users", count: cartUsers },
      { key: "checkout_starters", labelAr: "بدء إتمام الطلب", labelEn: "Checkout Starters", count: checkoutStarters },
      { key: "submitted_orders", labelAr: "طلبات مُرسلة (COD)", labelEn: "Submitted Orders (COD)", count: cod.submittedOrders },
      { key: "confirmed_orders", labelAr: "طلبات مؤكدة", labelEn: "Confirmed Orders", count: cod.confirmedOrBeyondOrders },
      { key: "shipped_orders", labelAr: "طلبات مشحونة", labelEn: "Shipped Orders", count: cod.shippedOrDeliveredOrders },
      { key: "delivered_orders", labelAr: "طلبات مُسلَّمة (إيراد فعلي)", labelEn: "Delivered Orders (Realized)", count: cod.deliveredOrders },
    ];

    return {
      days: d,
      from: range.from,
      to: range.to,
      steps,
      checkoutAbandoners,
      cancelledOrders: cod.cancelledOrders,
      returnedOrders: cod.returnedOrders,
      sessionSubmittedOrders: Number(rows?.sessionSubmittedOrders || 0),
    };
  }

  function getProducts({ days = 30, from = null, to = null, products = [], orders = [] } = {}) {
    const range = resolveRange({ days, from, to });
    const d = range.days;
    const rw = rangeWhere(range);
    const periodOrders = orders.filter((o) => inRange(o.createdAt || "", range));

    const eventRows = db
      .prepare(
        `SELECT
           product_id,
           SUM(CASE WHEN event_name = 'product_view' THEN 1 ELSE 0 END) AS views,
           COUNT(DISTINCT CASE WHEN event_name = 'product_view' THEN session_id END) AS uniqueViewers,
           SUM(CASE WHEN event_name = 'add_to_cart' THEN 1 ELSE 0 END) AS addToCarts,
           SUM(CASE WHEN event_name = 'remove_from_cart' THEN 1 ELSE 0 END) AS removeFromCarts
         FROM analytics_events
         WHERE ${rw.sql} AND product_id IS NOT NULL
         GROUP BY product_id`
      )
      .all(...rw.params);

    const evMap = new Map(eventRows.map((r) => [String(r.product_id), r]));
    const orderStatsMap = new Map();

    for (const o of periodOrders) {
      if (!Array.isArray(o.items)) continue;
      for (const item of o.items) {
        const pid = String(item.id);
        const cur = orderStatsMap.get(pid) || {
          submittedUnits: 0,
          submittedOrders: 0,
          deliveredUnits: 0,
          deliveredRevenueEgp: 0,
          cancelledUnits: 0,
        };
        const qty = Number(item.quantity) || 1;
        const rev = (Number(item.priceEgp) || 0) * qty;
        cur.submittedUnits += qty;
        cur.submittedOrders += 1;
        if (o.status === "تم التسليم") {
          cur.deliveredUnits += qty;
          cur.deliveredRevenueEgp += rev;
        } else if (o.status === "ملغي" || o.status === "مرتجع") {
          cur.cancelledUnits += qty;
        }
        orderStatsMap.set(pid, cur);
      }
    }

    const allIds = new Set([
      ...products.map((p) => String(p.id)),
      ...evMap.keys(),
      ...orderStatsMap.keys(),
    ]);

    const items = Array.from(allIds).map((pid) => {
      const prod = products.find((p) => String(p.id) === pid);
      const ev = evMap.get(pid);
      const os = orderStatsMap.get(pid) || {
        submittedUnits: 0,
        submittedOrders: 0,
        deliveredUnits: 0,
        deliveredRevenueEgp: 0,
        cancelledUnits: 0,
      };
      const views = Number(ev?.views || 0);
      const addToCarts = Number(ev?.addToCarts || 0);
      const removeFromCarts = Number(ev?.removeFromCarts || 0);
      const viewToCartRate =
        views > 0 ? Math.round((addToCarts / views) * 1000) / 10 : 0;
      const viewToSubmittedRate =
        views > 0 ? Math.round((os.submittedOrders / views) * 1000) / 10 : 0;

      return {
        productId: pid,
        titleAr: prod?.titleAr || `منتج #${pid}`,
        titleEn: prod?.titleEn || `Product #${pid}`,
        priceEgp: prod?.priceEgp ?? 0,
        stock: prod?.stock ?? 0,
        views,
        uniqueViewers: Number(ev?.uniqueViewers || 0),
        addToCarts,
        removeFromCarts,
        submittedUnits: os.submittedUnits,
        submittedOrders: os.submittedOrders,
        deliveredUnits: os.deliveredUnits,
        deliveredRevenueEgp: os.deliveredRevenueEgp,
        cancelledUnits: os.cancelledUnits,
        viewToCartRate,
        viewToSubmittedRate,
        highViewsLowOrders: views >= 5 && os.submittedOrders === 0,
      };
    });

    items.sort((a, b) => b.views - a.views || b.addToCarts - a.addToCarts || b.deliveredUnits - a.deliveredUnits);

    return { days: d, from: range.from, to: range.to, items };
  }

  function getTraffic({ days = 30, from = null, to = null } = {}) {
    const range = resolveRange({ days, from, to });
    const d = range.days;
    const rw = rangeWhere(range);

    const rawDaily = db
      .prepare(
        `SELECT
           substr(created_at, 1, 10) AS date,
           COUNT(DISTINCT session_id) AS visits,
           SUM(CASE WHEN event_name = 'page_view' THEN 1 ELSE 0 END) AS pageViews
         FROM analytics_events
         WHERE ${rw.sql}
         GROUP BY substr(created_at, 1, 10)
         ORDER BY date ASC`
      )
      .all(...rw.params);

    const dailyMap = new Map(rawDaily.map((r) => [r.date, r]));
    const trendDays = range.custom ? Math.min(range.rangeDays, 31) : Math.min(d, 30);
    const daily = [];
    for (let i = trendDays - 1; i >= 0; i--) {
      const dt = new Date(range.endDate.getTime() - i * 86400 * 1000);
      const key = dt.toISOString().slice(0, 10);
      const rec = dailyMap.get(key);
      daily.push({
        date: key,
        dayNumber: dt.getUTCDate(),
        visits: Number(rec?.visits || 0),
        pageViews: Number(rec?.pageViews || 0),
      });
    }

    const topPages = db
      .prepare(
        `SELECT
           path,
           COUNT(*) AS views,
           COUNT(DISTINCT session_id) AS uniqueVisitors
         FROM analytics_events
         WHERE ${rw.sql} AND event_name = 'page_view'
         GROUP BY path
         ORDER BY views DESC
         LIMIT 15`
      )
      .all(...rw.params)
      .map((r) => ({
        path: r.path,
        views: Number(r.views || 0),
        uniqueVisitors: Number(r.uniqueVisitors || 0),
      }));

    const devices = db
      .prepare(
        `SELECT
           COALESCE(device_type, 'desktop') AS deviceType,
           COUNT(DISTINCT session_id) AS sessions
         FROM analytics_events
         WHERE ${rw.sql}
         GROUP BY deviceType
         ORDER BY sessions DESC`
      )
      .all(...rw.params)
      .map((r) => ({
        deviceType: r.deviceType,
        sessions: Number(r.sessions || 0),
      }));

    // Top search terms & checkout abandonment points from metadata_json
    const searchRows = db
      .prepare(
        `SELECT metadata_json FROM analytics_events
         WHERE ${rw.sql} AND event_name = 'search_performed' AND metadata_json IS NOT NULL
         ORDER BY created_at DESC LIMIT 500`
      )
      .all(...rw.params);

    const searchMap = new Map();
    for (const row of searchRows) {
      try {
        const m = JSON.parse(row.metadata_json);
        const q = String(m.query || "").trim().toLowerCase();
        if (!q) continue;
        const cur = searchMap.get(q) || { query: q, count: 0, zeroResults: 0 };
        cur.count += 1;
        if (Number(m.resultsCount) === 0) cur.zeroResults += 1;
        searchMap.set(q, cur);
      } catch {
        // ignore malformed row
      }
    }
    const topSearches = Array.from(searchMap.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 15);

    const abandonRows = db
      .prepare(
        `SELECT event_name, metadata_json FROM analytics_events
         WHERE ${rw.sql} AND event_name IN ('checkout_abandoned', 'checkout_validation_failed')
         ORDER BY created_at DESC LIMIT 500`
      )
      .all(...rw.params);

    const abandonPointMap = new Map();
    let abandonedCount = 0;
    let validationFailCount = 0;
    for (const row of abandonRows) {
      try {
        const m = JSON.parse(row.metadata_json || "{}");
        if (row.event_name === "checkout_abandoned") {
          abandonedCount += 1;
          const pt = String(m.lastField || "page_load_before_form");
          abandonPointMap.set(pt, (abandonPointMap.get(pt) || 0) + 1);
        } else if (row.event_name === "checkout_validation_failed") {
          validationFailCount += 1;
        }
      } catch {
        // ignore
      }
    }
    const checkoutAbandonmentPoints = Array.from(abandonPointMap.entries())
      .map(([point, count]) => ({ point, count }))
      .sort((a, b) => b.count - a.count);

    return {
      days: d,
      from: range.from,
      to: range.to,
      daily,
      topPages,
      devices,
      topSearches,
      abandonedCount,
      validationFailCount,
      checkoutAbandonmentPoints,
    };
  }

  function close() {
    db.close();
  }

  return {
    dbPath,
    recordEvents,
    recordServerEvent,
    recordFeedback,
    getFeedbackSummary,
    updateFeedback,
    deleteFeedback,
    getSummary,
    getFunnel,
    getProducts,
    getTraffic,
    close,
  };
}
