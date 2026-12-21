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

export const ALLOWED_FEEDBACK_CATEGORIES = new Set([
  "Product quality",
  "Website experience",
  "Delivery experience",
  "Customer service",
  "Other",
]);

const FORBIDDEN_METADATA_KEYS = new Set([
  "fullname",
  "name",
  "customername",
  "phone",
  "whatsapp",
  "altphone",
  "mobile",
  "address",
  "street",
  "email",
  "password",
  "token",
  "secret",
  "card",
  "cvv",
  "ip",
]);

function sanitizeNonSensitiveMetadata(input, depth = 0) {
  if (input === null || input === undefined || depth > 2) return null;
  if (typeof input === "number" || typeof input === "boolean") return input;
  if (typeof input === "string") {
    return input.slice(0, 200);
  }
  if (Array.isArray(input)) {
    return input.slice(0, 20).map((v) => sanitizeNonSensitiveMetadata(v, depth + 1));
  }
  if (typeof input === "object") {
    const out = {};
    for (const [k, v] of Object.entries(input).slice(0, 25)) {
      const lower = k.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (FORBIDDEN_METADATA_KEYS.has(lower)) continue;
      out[String(k).slice(0, 50)] = sanitizeNonSensitiveMetadata(v, depth + 1);
    }
    return out;
  }
  return null;
}

export function createAnalyticsDb(dataDir, filename = "analytics.db") {
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const dbPath = path.join(dataDir, filename);
  const db = new DatabaseSync(dbPath);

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

  function recordEvents(rawEvents) {
    if (!Array.isArray(rawEvents)) return { inserted: 0 };
    const batch = rawEvents.slice(0, 50);
    let inserted = 0;

    db.exec("BEGIN");
    try {
      for (const ev of batch) {
        if (!ev || typeof ev !== "object") continue;
        const eventName = String(ev.eventName || "").trim();
        if (!ALLOWED_EVENT_NAMES.has(eventName)) continue;

        const sessionId = String(ev.sessionId || "").trim().slice(0, 80);
        if (!sessionId || !/^[a-zA-Z0-9_-]{6,80}$/.test(sessionId)) continue;

        const eventId =
          typeof ev.eventId === "string" && /^[a-zA-Z0-9_-]{6,80}$/.test(ev.eventId)
            ? ev.eventId
            : `evt_${crypto.randomUUID()}`;

        const visitorId =
          typeof ev.visitorId === "string" && /^[a-zA-Z0-9_-]{6,80}$/.test(ev.visitorId)
            ? ev.visitorId
            : null;

        const pagePath = String(ev.path || "/").slice(0, 200);
        const referrer = ev.referrer ? String(ev.referrer).slice(0, 300) : null;
        const deviceType = ["mobile", "tablet", "desktop"].includes(ev.deviceType)
          ? ev.deviceType
          : "desktop";
        const locale = ["ar", "en"].includes(ev.locale) ? ev.locale : "ar";
        const productId = ev.productId ? String(ev.productId).slice(0, 64) : null;
        const productCategory = ev.productCategory
          ? String(ev.productCategory).slice(0, 64)
          : null;

        const cleanMeta = sanitizeNonSensitiveMetadata(ev.metadata ?? ev.properties ?? null);
        const metadataJson = cleanMeta ? JSON.stringify(cleanMeta) : null;

        let createdAt = new Date().toISOString();
        if (typeof ev.timestamp === "string") {
          const parsed = Date.parse(ev.timestamp);
          if (Number.isFinite(parsed)) {
            // Reject timestamps too far in the future/past (> 7 days future)
            const nowMs = Date.now();
            if (parsed <= nowMs + 5 * 60 * 1000 && parsed >= nowMs - 365 * 86400 * 1000) {
              createdAt = new Date(parsed).toISOString();
            }
          }
        }

        const info = insertEventStmt.run(
          eventId,
          eventName,
          sessionId,
          visitorId,
          pagePath,
          referrer,
          deviceType,
          locale,
          productId,
          productCategory,
          metadataJson,
          createdAt
        );
        if (info.changes > 0) inserted += 1;
      }
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }

    return { inserted };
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
      typeof sessionId === "string" && /^[a-zA-Z0-9_-]{6,80}$/.test(sessionId)
        ? sessionId
        : `srv_${crypto.randomUUID()}`;
    insertEventStmt.run(
      `evt_${crypto.randomUUID()}`,
      eventName,
      safeSession,
      null,
      String(pagePath).slice(0, 200),
      null,
      "desktop",
      "ar",
      productId ? String(productId).slice(0, 64) : null,
      productCategory ? String(productCategory).slice(0, 64) : null,
      metadata ? JSON.stringify(sanitizeNonSensitiveMetadata(metadata)) : null,
      createdAt
    );
  }

  function recordFeedback({ rating, category, comment, sessionId, pagePath }) {
    const numRating = Math.round(Number(rating));
    if (!Number.isFinite(numRating) || numRating < 1 || numRating > 5) {
      return { error: "Rating must be between 1 and 5" };
    }
    const cleanCategory = ALLOWED_FEEDBACK_CATEGORIES.has(category) ? category : "Other";
    const cleanComment =
      typeof comment === "string" ? comment.trim().slice(0, 1000) : "";
    const cleanSession =
      typeof sessionId === "string" && /^[a-zA-Z0-9_-]{6,80}$/.test(sessionId)
        ? sessionId
        : null;
    const cleanPath = typeof pagePath === "string" ? pagePath.slice(0, 200) : "/";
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
      const trimmedImage = profileImage.trim().slice(0, 500);
      const isSafeImage =
        !trimmedImage ||
        /^\/uploads\/[a-zA-Z0-9._-]+$/.test(trimmedImage) ||
        /^https?:\/\//i.test(trimmedImage);
      if (isSafeImage) {
        updates.push("profile_image = ?");
        params.push(trimmedImage);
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

  function computeCodOrderMetrics(orders, cutoff) {
    const periodOrders = orders.filter((o) => {
      const ts = o.createdAt || "";
      return ts >= cutoff;
    });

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

  function getSummary({ days = 30, orders = [] } = {}) {
    const d = clampDays(days);
    const cutoff = cutoffIso(d);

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
         WHERE created_at >= ?`
      )
      .get(cutoff);

    const cod = computeCodOrderMetrics(orders, cutoff);
    const totalVisitors = Number(countsRow?.totalVisitors || 0);
    const conversionRate =
      totalVisitors > 0
        ? Math.round((cod.submittedOrders / totalVisitors) * 10000) / 100
        : 0;
    const deliveredConversionRate =
      totalVisitors > 0
        ? Math.round((cod.deliveredOrders / totalVisitors) * 10000) / 100
        : 0;

    // Daily realized vs submitted series for the last min(d, 30) days
    const chartDaysCount = Math.min(d, 14);
    const dailySeries = [];
    for (let i = chartDaysCount - 1; i >= 0; i--) {
      const dayDate = new Date(Date.now() - i * 86400 * 1000);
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
        dayNumber: dayDate.getDate(),
        submittedOrders: dayOrders.length,
        deliveredOrders: dayOrders.filter((o) => o.status === "تم التسليم").length,
        realizedRevenueEgp: deliveredRev,
        pipelineValueEgp: pipelineRev,
      });
    }

    return {
      days: d,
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

  function getFunnel({ days = 30, orders = [] } = {}) {
    const d = clampDays(days);
    const cutoff = cutoffIso(d);
    const cod = computeCodOrderMetrics(orders, cutoff);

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
         WHERE created_at >= ?`
      )
      .get(cutoff);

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
      steps,
      checkoutAbandoners,
      cancelledOrders: cod.cancelledOrders,
      returnedOrders: cod.returnedOrders,
      sessionSubmittedOrders: Number(rows?.sessionSubmittedOrders || 0),
    };
  }

  function getProducts({ days = 30, products = [], orders = [] } = {}) {
    const d = clampDays(days);
    const cutoff = cutoffIso(d);
    const periodOrders = orders.filter((o) => (o.createdAt || "") >= cutoff);

    const eventRows = db
      .prepare(
        `SELECT
           product_id,
           SUM(CASE WHEN event_name = 'product_view' THEN 1 ELSE 0 END) AS views,
           COUNT(DISTINCT CASE WHEN event_name = 'product_view' THEN session_id END) AS uniqueViewers,
           SUM(CASE WHEN event_name = 'add_to_cart' THEN 1 ELSE 0 END) AS addToCarts,
           SUM(CASE WHEN event_name = 'remove_from_cart' THEN 1 ELSE 0 END) AS removeFromCarts
         FROM analytics_events
         WHERE created_at >= ? AND product_id IS NOT NULL
         GROUP BY product_id`
      )
      .all(cutoff);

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

    return { days: d, items };
  }

  function getTraffic({ days = 30 } = {}) {
    const d = clampDays(days);
    const cutoff = cutoffIso(d);

    const rawDaily = db
      .prepare(
        `SELECT
           substr(created_at, 1, 10) AS date,
           COUNT(DISTINCT session_id) AS visits,
           SUM(CASE WHEN event_name = 'page_view' THEN 1 ELSE 0 END) AS pageViews
         FROM analytics_events
         WHERE created_at >= ?
         GROUP BY substr(created_at, 1, 10)
         ORDER BY date ASC`
      )
      .all(cutoff);

    const dailyMap = new Map(rawDaily.map((r) => [r.date, r]));
    const trendDays = Math.min(d, 30);
    const daily = [];
    for (let i = trendDays - 1; i >= 0; i--) {
      const dt = new Date(Date.now() - i * 86400 * 1000);
      const key = dt.toISOString().slice(0, 10);
      const rec = dailyMap.get(key);
      daily.push({
        date: key,
        dayNumber: dt.getDate(),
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
         WHERE created_at >= ? AND event_name = 'page_view'
         GROUP BY path
         ORDER BY views DESC
         LIMIT 15`
      )
      .all(cutoff)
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
         WHERE created_at >= ?
         GROUP BY deviceType
         ORDER BY sessions DESC`
      )
      .all(cutoff)
      .map((r) => ({
        deviceType: r.deviceType,
        sessions: Number(r.sessions || 0),
      }));

    // Top search terms & checkout abandonment points from metadata_json
    const searchRows = db
      .prepare(
        `SELECT metadata_json FROM analytics_events
         WHERE created_at >= ? AND event_name = 'search_performed' AND metadata_json IS NOT NULL
         ORDER BY created_at DESC LIMIT 500`
      )
      .all(cutoff);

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
         WHERE created_at >= ? AND event_name IN ('checkout_abandoned', 'checkout_validation_failed')
         ORDER BY created_at DESC LIMIT 500`
      )
      .all(cutoff);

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
