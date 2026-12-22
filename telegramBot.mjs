import fs from "node:fs";
import path from "node:path";

const DEFAULT_TIMEZONE = "Africa/Cairo";
const LOW_STOCK_THRESHOLD = 5;
const MAX_ORDERS_IN_LIST = 10;
const STATUS_CODE_MAP = {
  new: "طلب جديد",
  prep: "طلب جديد",
  conf: "تم التأكيد",
  ship: "تم الشحن",
  deliv: "تم التسليم",
  ret: "مرتجع",
  canc: "ملغي",
};
const STATUS_TO_CODE = {
  "طلب جديد": "new",
  "قيد التجهيز": "new",
  "تم التأكيد": "conf",
  "تم الشحن": "ship",
  "تم التسليم": "deliv",
  "مرتجع": "ret",
  "ملغي": "canc",
};
const STATUS_LABELS = {
  "طلب جديد": "🆕 طلب جديد",
  "قيد التجهيز": "🆕 طلب جديد",
  "تم التأكيد": "✅ تم التأكيد",
  "تم الشحن": "🚚 تم الشحن",
  "تم التسليم": "📦 تم التسليم",
  "مرتجع": "↩️ مرتجع",
  "ملغي": "❌ ملغي",
};

function normalizeDigits(value) {
  return String(value || "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
}

function getDateKey(value, timeZone) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: DEFAULT_TIMEZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  }
}

function shiftDateKey(dateKey, deltaDays) {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function parseSingleDateToken(raw) {
  const token = normalizeDigits(raw).trim().replace(/\//g, "-");
  let match = token.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  let y, m, d;
  if (match) {
    [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  } else {
    match = token.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
    if (!match) return null;
    [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function parseDateQuery(rawInput, timeZone) {
  const cleaned = normalizeDigits(rawInput).trim();
  if (!cleaned) return null;
  const lower = cleaned.toLowerCase();
  const today = getDateKey(new Date(), timeZone);
  if (["اليوم", "today"].includes(lower)) return { from: today, to: today, label: `اليوم (${today})` };
  if (["امس", "أمس", "yesterday"].includes(lower)) {
    const yest = shiftDateKey(today, -1);
    return { from: yest, to: yest, label: `أمس (${yest})` };
  }

  const rangeMatch = cleaned.match(/^([\d/-]+)\s*(?:\.\.|إلى|الى|to|\s)\s*([\d/-]+)$/i);
  if (rangeMatch) {
    const d1 = parseSingleDateToken(rangeMatch[1]);
    const d2 = parseSingleDateToken(rangeMatch[2]);
    if (!d1 || !d2) return null;
    const [from, to] = d1 <= d2 ? [d1, d2] : [d2, d1];
    return { from, to, label: from === to ? from : `من ${from} إلى ${to}` };
  }

  const single = parseSingleDateToken(cleaned);
  if (single) return { from: single, to: single, label: single };
  return null;
}

function formatMoney(value) {
  return `${Number(value || 0).toLocaleString("en-US")} ج.م`;
}

function formatOrderShortTime(iso, timeZone) {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  try {
    return dt.toLocaleString("ar-EG", {
      timeZone,
      day: "numeric",
      month: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return dt.toISOString().slice(0, 16).replace("T", " ");
  }
}

function truncateText(text, max = 3900) {
  const str = String(text || "");
  if (str.length <= max) return str;
  return `${str.slice(0, max - 20)}\n... (تم اختصار الباقي)`;
}

function summarizeOrders(orders) {
  const counts = {
    total: orders.length,
    preparing: 0,
    confirmed: 0,
    shipped: 0,
    delivered: 0,
    cancelled: 0,
    returned: 0,
  };
  let realizedRevenue = 0;
  let pipelineValue = 0;

  for (const o of orders) {
    const total = Number(o.totalEgp) || 0;
    switch (o.status) {
      case "طلب جديد":
      case "قيد التجهيز":
        counts.preparing += 1;
        pipelineValue += total;
        break;
      case "تم التأكيد":
        counts.confirmed += 1;
        pipelineValue += total;
        break;
      case "تم الشحن":
        counts.shipped += 1;
        pipelineValue += total;
        break;
      case "تم التسليم":
        counts.delivered += 1;
        realizedRevenue += total;
        break;
      case "ملغي":
        counts.cancelled += 1;
        break;
      case "مرتجع":
        counts.returned += 1;
        break;
      default:
        break;
    }
  }

  return { counts, realizedRevenue, pipelineValue };
}

function isEgyptianMobile(value) {
  return /^01\d{9}$/.test(String(value || ""));
}

export function createTelegramAdminBot({
  botToken,
  primaryChatId,
  allowedChatIds = [],
  allowedUserIds = [],
  stateFile = "",
  adminAppUrl = "",
  pollingEnabled = false,
  timeZone = DEFAULT_TIMEZONE,
  readStore,
  analyticsDb,
  orderStatusTransitions,
  updateOrderStatus,
}) {
  const token = String(botToken || "").trim();
  const chatId = String(primaryChatId || "").trim();
  const allowedSet = new Set(
    [chatId, ...allowedChatIds].map((id) => String(id || "").trim()).filter(Boolean)
  );
  const allowedUserSet = new Set(
    allowedUserIds.map((id) => String(id || "").trim()).filter(Boolean)
  );

  function isAuthorizedActor(chat, from) {
    const actorChatId = String(chat?.id || "");
    const actorUserId = String(from?.id || "");
    if (!allowedSet.has(actorChatId) || !actorUserId || from?.is_bot) return false;
    if (allowedUserSet.size > 0) return allowedUserSet.has(actorUserId);
    // Without an explicit user allow-list, only the owner of a private chat
    // may run admin commands. Group membership alone is not authorization;
    // set TELEGRAM_ALLOWED_USER_IDS before using the bot in a group.
    return chat?.type === "private" && actorUserId === actorChatId;
  }
  const enabledNotifications = Boolean(token && chatId);
  const enabledPolling = Boolean(pollingEnabled && token && allowedSet.size > 0);
  const apiUrl = token ? `https://api.telegram.org/bot${token}` : "";

  let running = false;
  let updateOffset = 0;
  if (stateFile) {
    try {
      const saved = JSON.parse(fs.readFileSync(stateFile, "utf8"));
      if (Number.isSafeInteger(saved?.updateOffset) && saved.updateOffset > 0) {
        updateOffset = saved.updateOffset;
      }
    } catch {
      // First run or unreadable state: Telegram will replay recent updates,
      // and the actor check above still protects admin commands.
    }
  }
  function persistUpdateOffset() {
    if (!stateFile) return;
    try {
      fs.mkdirSync(path.dirname(stateFile), { recursive: true });
      const tempFile = `${stateFile}.tmp`;
      fs.writeFileSync(tempFile, JSON.stringify({ updateOffset }), "utf8");
      fs.renameSync(tempFile, stateFile);
    } catch (error) {
      console.error("Telegram offset state error:", error instanceof Error ? error.message : error);
    }
  }
  let pollAbortController = null;
  let retryTimer = null;

  async function callApi(method, payload, { timeoutMs = 10_000, signal } = {}) {
    if (!apiUrl) return null;
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const combinedSignal =
      signal && typeof AbortSignal.any === "function"
        ? AbortSignal.any([signal, timeoutSignal])
        : signal || timeoutSignal;

    const res = await fetch(`${apiUrl}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: combinedSignal,
      body: JSON.stringify(payload || {}),
    });
    if (!res.ok) {
      const err = new Error(`Telegram ${method} HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  async function sendMessage(targetChatId, text, replyMarkup) {
    return callApi("sendMessage", {
      chat_id: targetChatId,
      text: truncateText(text),
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    });
  }

  async function answerCallback(callbackQueryId, text = "") {
    try {
      await callApi(
        "answerCallbackQuery",
        { callback_query_id: callbackQueryId, ...(text ? { text: String(text).slice(0, 180) } : {}) },
        { timeoutMs: 5000 }
      );
    } catch {
      // ignore expired callback queries
    }
  }

  function mainMenuKeyboard() {
    const rows = [
      [
        { text: "📊 ملخص اليوم", callback_data: "sum:today" },
        { text: "📅 ملخص أمس", callback_data: "sum:yesterday" },
      ],
      [
        { text: "🆕 طلبات جديدة", callback_data: "pending" },
        { text: "📦 آخر الطلبات", callback_data: "recent" },
      ],
      [
        { text: "🗓️ طلبات بتاريخ", callback_data: "dates" },
        { text: "📈 إحصائيات 30 يوم", callback_data: "stats:30" },
      ],
      [
        { text: "⚠️ نواقص المخزون", callback_data: "lowstock" },
        { text: "💬 تقييمات معلقة", callback_data: "reviews" },
      ],
    ];
    if (adminAppUrl) {
      rows.push([{ text: "🌐 فتح لوحة الأدمن", url: adminAppUrl }]);
    }
    return { inline_keyboard: rows };
  }

  function orderButtonsKeyboard(order) {
    const rows = [];
    const allowedNext = orderStatusTransitions[order.status] || [];
    const actionButtons = allowedNext
      .map((nextStatus) => {
        const code = STATUS_TO_CODE[nextStatus];
        if (!code) return null;
        return {
          text: STATUS_LABELS[nextStatus] || nextStatus,
          callback_data: `st:${order.id}:${code}`,
        };
      })
      .filter(Boolean);

    for (let i = 0; i < actionButtons.length; i += 2) {
      rows.push(actionButtons.slice(i, i + 2));
    }

    const linkRow = [];
    if (isEgyptianMobile(order.whatsapp)) {
      linkRow.push({
        text: "💬 واتساب العميل",
        url: `https://wa.me/20${order.whatsapp.slice(1)}`,
      });
    }
    if (adminAppUrl) {
      linkRow.push({ text: "🌐 لوحة الأدمن", url: adminAppUrl });
    }
    if (linkRow.length) rows.push(linkRow);
    rows.push([{ text: "🏠 القائمة الرئيسية", callback_data: "menu" }]);
    return { inline_keyboard: rows };
  }

  function orderListKeyboard(orders) {
    const rows = [];
    const slice = orders.slice(0, 6);
    for (let i = 0; i < slice.length; i += 2) {
      rows.push(
        slice.slice(i, i + 2).map((o) => ({
          text: `📄 ${o.orderNumber}`,
          callback_data: `ord:${o.id}`,
        }))
      );
    }
    rows.push([{ text: "🏠 القائمة الرئيسية", callback_data: "menu" }]);
    return { inline_keyboard: rows };
  }

  function formatOrderMessage(order) {
    const lines = Array.isArray(order.items)
      ? order.items.map((item) => `• ${item.name} × ${item.quantity} (${formatMoney(item.priceEgp * item.quantity)})`)
      : [];
    const parts = [
      `📦 طلب رقم: ${order.orderNumber}`,
      `الحالة: ${STATUS_LABELS[order.status] || order.status}`,
      `الوقت: ${formatOrderShortTime(order.createdAt, timeZone)}`,
      "",
      `العميل: ${order.fullName}`,
      `واتساب: ${order.whatsapp}`,
    ];
    if (order.altPhone) parts.push(`هاتف بديل: ${order.altPhone}`);
    parts.push(
      `المحافظة: ${order.governorate}`,
      `العنوان: ${order.address}`,
      "",
      "المنتجات:",
      ...lines,
      "",
      `الإجمالي عند الاستلام: ${formatMoney(order.totalEgp)}`
    );
    return parts.join("\n");
  }

  function formatSummaryForRange(label, fromKey, toKey) {
    const store = readStore();
    const matched = store.orders.filter((o) => {
      const key = getDateKey(o.createdAt, timeZone);
      return key >= fromKey && key <= toKey;
    });
    const { counts, realizedRevenue, pipelineValue } = summarizeOrders(matched);

    const header = [
      `📊 ملخص طلبات عسل جاد — ${label}`,
      "",
      `إجمالي الطلبات: ${counts.total}`,
      `• طلب جديد: ${counts.preparing}`,
      `• تم التأكيد: ${counts.confirmed}`,
      `• تم الشحن: ${counts.shipped}`,
      `• تم التسليم: ${counts.delivered}`,
      `• ملغي: ${counts.cancelled} | مرتجع: ${counts.returned}`,
      "",
      `💰 الإيراد المحقق (تم التسليم فقط): ${formatMoney(realizedRevenue)}`,
      `🕒 قيمة طلبات قيد التنفيذ: ${formatMoney(pipelineValue)}`,
    ];

    if (matched.length > 0) {
      header.push("", "الطلبات:");
      matched.slice(0, MAX_ORDERS_IN_LIST).forEach((o) => {
        header.push(
          `• ${o.orderNumber} — ${o.fullName} — ${formatMoney(o.totalEgp)} (${o.status})`
        );
      });
      if (matched.length > MAX_ORDERS_IN_LIST) {
        header.push(`... وهناك ${matched.length - MAX_ORDERS_IN_LIST} طلبات أخرى.`);
      }
    } else {
      header.push("", "لا توجد طلبات مسجّلة في هذه الفترة.");
    }

    return {
      text: header.join("\n"),
      keyboard: orderListKeyboard(matched),
    };
  }

  function sendMainMenu(targetChatId) {
    return sendMessage(
      targetChatId,
      [
        "مرحباً في لوحة أدمن عسل جاد على تيليجرام 🍯",
        "اختر من الأزرار بالأسفل أو أرسل:",
        "• تاريخ محدد مثل: 2026-12-20",
        "• فترة مثل: 2026-12-01..2026-12-20",
        "• أو رقم طلب / هاتف / اسم للبحث: /search 010",
      ].join("\n"),
      mainMenuKeyboard()
    );
  }

  async function showOrderList(targetChatId, title, orders) {
    if (!orders.length) {
      return sendMessage(targetChatId, `${title}\n\nلا توجد طلبات مطابقة حالياً.`, {
        inline_keyboard: [[{ text: "🏠 القائمة الرئيسية", callback_data: "menu" }]],
      });
    }
    const lines = [title, ""];
    orders.slice(0, MAX_ORDERS_IN_LIST).forEach((o) => {
      lines.push(
        `• ${o.orderNumber} | ${o.fullName} | ${formatMoney(o.totalEgp)} | ${o.status}\n  ${formatOrderShortTime(o.createdAt, timeZone)}`
      );
    });
    if (orders.length > MAX_ORDERS_IN_LIST) {
      lines.push("", `... وهناك ${orders.length - MAX_ORDERS_IN_LIST} طلبات أخرى.`);
    }
    return sendMessage(targetChatId, lines.join("\n"), orderListKeyboard(orders));
  }

  async function showStats(targetChatId, rawDays = 30) {
    const days = Math.min(365, Math.max(1, Math.floor(Number(rawDays) || 30)));
    const store = readStore();
    const summary = analyticsDb.getSummary({ days, orders: store.orders });
    const text = [
      `📈 إحصائيات آخر ${days} يوم`,
      "",
      `الزوار (جلسات): ${summary.totalVisitors}`,
      `مشاهدات الصفحات: ${summary.totalPageViews}`,
      `مشاهدات المنتجات: ${summary.totalProductViews}`,
      `الإضافة للسلة: ${summary.totalAddToCart}`,
      `بدء إتمام الطلب: ${summary.totalCheckoutStarted}`,
      "",
      `إجمالي الطلبات: ${summary.submittedOrders}`,
      `تم التسليم: ${summary.deliveredOrders}`,
      `ملغي: ${summary.cancelledOrders} | مرتجع: ${summary.returnedOrders}`,
      `نسبة نجاح التوصيل: ${summary.deliverySuccessRate}%`,
      "",
      `💰 الإيراد المحقق (تم التسليم فقط): ${formatMoney(summary.realizedRevenueEgp)}`,
      `🕒 قيمة قيد التنفيذ: ${formatMoney(summary.pipelineValueEgp)}`,
    ].join("\n");

    return sendMessage(targetChatId, text, {
      inline_keyboard: [
        [
          { text: "7 أيام", callback_data: "stats:7" },
          { text: "30 يوم", callback_data: "stats:30" },
          { text: "90 يوم", callback_data: "stats:90" },
        ],
        [{ text: "🏠 القائمة الرئيسية", callback_data: "menu" }],
      ],
    });
  }

  async function showLowStock(targetChatId) {
    const store = readStore();
    const low = store.products
      .filter((p) => p.active !== false && Number(p.stock) <= LOW_STOCK_THRESHOLD)
      .sort((a, b) => Number(a.stock) - Number(b.stock));
    if (!low.length) {
      return sendMessage(targetChatId, "✅ المخزون ممتاز — لا توجد منتجات منخفضة حالياً.", {
        inline_keyboard: [[{ text: "🏠 القائمة الرئيسية", callback_data: "menu" }]],
      });
    }
    const lines = [`⚠️ منتجات منخفضة المخزون (≤ ${LOW_STOCK_THRESHOLD}):`, ""];
    low.slice(0, 20).forEach((p) => {
      const stock = Number(p.stock) || 0;
      const icon = stock === 0 ? "🔴 نفد" : `🟡 متبقي ${stock}`;
      lines.push(`• ${p.titleAr} — ${icon}`);
    });
    return sendMessage(targetChatId, lines.join("\n"), {
      inline_keyboard: [[{ text: "🏠 القائمة الرئيسية", callback_data: "menu" }]],
    });
  }

  async function showPendingReviews(targetChatId) {
    const data = analyticsDb.getFeedbackSummary({ days: 365, reviewedFilter: "pending" });
    if (!data.items.length) {
      return sendMessage(targetChatId, "✅ لا توجد تقييمات بانتظار المراجعة حالياً.", {
        inline_keyboard: [[{ text: "🏠 القائمة الرئيسية", callback_data: "menu" }]],
      });
    }
    const lines = [`💬 تقييمات بانتظار المراجعة (${data.items.length}):`, ""];
    data.items.slice(0, 6).forEach((it) => {
      const stars = "★".repeat(Math.max(1, Math.min(5, Number(it.rating) || 0)));
      lines.push(`• ${stars} (${it.category})\n  ${it.comment || "بدون تعليق"}`);
    });
    if (adminAppUrl) {
      return sendMessage(targetChatId, lines.join("\n"), {
        inline_keyboard: [
          [{ text: "🌐 مراجعة في لوحة الأدمن", url: adminAppUrl }],
          [{ text: "🏠 القائمة الرئيسية", callback_data: "menu" }],
        ],
      });
    }
    return sendMessage(targetChatId, lines.join("\n"), {
      inline_keyboard: [[{ text: "🏠 القائمة الرئيسية", callback_data: "menu" }]],
    });
  }

  async function showOrderById(targetChatId, orderId) {
    const store = readStore();
    const order = store.orders.find((o) => o.id === orderId);
    if (!order) {
      return sendMessage(targetChatId, "لم يتم العثور على هذا الطلب.", {
        inline_keyboard: [[{ text: "🏠 القائمة الرئيسية", callback_data: "menu" }]],
      });
    }
    return sendMessage(targetChatId, formatOrderMessage(order), orderButtonsKeyboard(order));
  }

  async function handleSearch(targetChatId, rawQuery) {
    const query = normalizeDigits(rawQuery).trim().toLowerCase();
    if (!query) {
      return sendMessage(targetChatId, "اكتب بعد /search رقم الطلب أو الاسم أو رقم الموبايل. مثال:\n/search 010");
    }
    const digitsOnly = query.replace(/\D/g, "");
    const store = readStore();
    const matches = store.orders.filter((o) => {
      if (String(o.orderNumber || "").toLowerCase().includes(query)) return true;
      if (String(o.fullName || "").toLowerCase().includes(query)) return true;
      if (String(o.governorate || "").toLowerCase().includes(query)) return true;
      if (digitsOnly) {
        const wa = String(o.whatsapp || "").replace(/\D/g, "");
        const alt = String(o.altPhone || "").replace(/\D/g, "");
        if (wa.includes(digitsOnly) || alt.includes(digitsOnly)) return true;
      }
      return false;
    });
    if (matches.length === 1) {
      return sendMessage(targetChatId, formatOrderMessage(matches[0]), orderButtonsKeyboard(matches[0]));
    }
    return showOrderList(targetChatId, `🔎 نتائج البحث عن «${rawQuery.trim()}» (${matches.length})`, matches);
  }

  async function handleDateCommand(targetChatId, rawDate) {
    const parsed = parseDateQuery(rawDate, timeZone);
    if (!parsed) {
      return sendMessage(
        targetChatId,
        [
          "صيغة التاريخ غير واضحة. أمثلة صحيحة:",
          "• 2026-12-20",
          "• 2026-12-01..2026-12-20",
          "• اليوم / أمس",
        ].join("\n")
      );
    }
    const { text, keyboard } = formatSummaryForRange(parsed.label, parsed.from, parsed.to);
    return sendMessage(targetChatId, text, keyboard);
  }

  async function handleCallbackQuery(cb) {
    const fromChatId = String(cb.message?.chat?.id || "");
    if (!isAuthorizedActor(cb.message?.chat, cb.from)) return;

    const data = String(cb.data || "");
    if (data === "menu") {
      await answerCallback(cb.id);
      return sendMainMenu(fromChatId);
    }
    if (data === "sum:today") {
      await answerCallback(cb.id);
      const today = getDateKey(new Date(), timeZone);
      const { text, keyboard } = formatSummaryForRange(`اليوم (${today})`, today, today);
      return sendMessage(fromChatId, text, keyboard);
    }
    if (data === "sum:yesterday") {
      await answerCallback(cb.id);
      const yest = shiftDateKey(getDateKey(new Date(), timeZone), -1);
      const { text, keyboard } = formatSummaryForRange(`أمس (${yest})`, yest, yest);
      return sendMessage(fromChatId, text, keyboard);
    }
    if (data === "pending") {
      await answerCallback(cb.id);
      const orders = readStore().orders.filter((o) => ["طلب جديد", "قيد التجهيز"].includes(o.status));
      return showOrderList(fromChatId, `🆕 طلبات جديدة بانتظار التأكيد (${orders.length})`, orders);
    }
    if (data === "recent") {
      await answerCallback(cb.id);
      const orders = readStore().orders.slice(0, 5);
      return showOrderList(fromChatId, "📦 آخر 5 طلبات", orders);
    }
    if (data === "dates") {
      await answerCallback(cb.id);
      return sendMessage(
        fromChatId,
        [
          "🗓️ اختر فترة سريعة أو أرسل تاريخاً مباشرة مثل:",
          "• 2026-12-20",
          "• 2026-12-01..2026-12-20",
        ].join("\n"),
        {
          inline_keyboard: [
            [
              { text: "اليوم", callback_data: "sum:today" },
              { text: "أمس", callback_data: "sum:yesterday" },
            ],
            [
              { text: "آخر 7 أيام", callback_data: "range:7" },
              { text: "آخر 30 يوم", callback_data: "range:30" },
            ],
            [{ text: "🏠 القائمة الرئيسية", callback_data: "menu" }],
          ],
        }
      );
    }
    if (data.startsWith("range:")) {
      await answerCallback(cb.id);
      const days = Math.min(365, Math.max(1, Number(data.slice(6)) || 7));
      const today = getDateKey(new Date(), timeZone);
      const from = shiftDateKey(today, -(days - 1));
      const { text, keyboard } = formatSummaryForRange(`آخر ${days} يوم`, from, today);
      return sendMessage(fromChatId, text, keyboard);
    }
    if (data.startsWith("stats:")) {
      await answerCallback(cb.id);
      return showStats(fromChatId, Number(data.slice(6)) || 30);
    }
    if (data === "lowstock") {
      await answerCallback(cb.id);
      return showLowStock(fromChatId);
    }
    if (data === "reviews") {
      await answerCallback(cb.id);
      return showPendingReviews(fromChatId);
    }
    if (data.startsWith("ord:")) {
      await answerCallback(cb.id);
      return showOrderById(fromChatId, data.slice(4));
    }
    if (data.startsWith("st:")) {
      const parts = data.split(":");
      const orderId = parts[1] || "";
      const nextStatus = STATUS_CODE_MAP[parts[2] || ""];
      if (!orderId || !nextStatus) {
        return answerCallback(cb.id, "أمر غير صالح");
      }
      const result = updateOrderStatus(orderId, nextStatus, "تم التحديث من بوت تيليجرام");
      if (result.error) {
        return answerCallback(cb.id, result.error);
      }
      await answerCallback(cb.id, `تم التحديث إلى: ${nextStatus}`);
      const stockLine = result.stockChangedNote ? `\n📦 ${result.stockChangedNote}` : "";
      return sendMessage(
        fromChatId,
        `✅ تم تحديث حالة الطلب ${result.order.orderNumber} إلى «${nextStatus}»${stockLine}\n\n${formatOrderMessage(result.order)}`,
        orderButtonsKeyboard(result.order)
      );
    }
    return answerCallback(cb.id);
  }

  async function handleTextMessage(msg) {
    const fromChatId = String(msg.chat?.id || "");
    if (!isAuthorizedActor(msg.chat, msg.from)) return;

    const text = String(msg.text || "").trim();
    if (!text) return;

    const normalized = text.replace(/@\S+/, (m) => (text.startsWith("/") ? "" : m)).trim();
    if (["/start", "/menu", "القائمة", "منيو"].includes(normalized)) {
      return sendMainMenu(fromChatId);
    }
    if (normalized === "/help") {
      return sendMessage(
        fromChatId,
        [
          "أوامر بوت أدمن عسل جاد:",
          "/menu — القائمة الرئيسية",
          "/today — ملخص وطلبات اليوم",
          "/yesterday — ملخص وطلبات أمس",
          "/pending — طلبات جديدة بانتظار التأكيد",
          "/recent — آخر 5 طلبات",
          "/date 2026-12-20 — طلبات تاريخ محدد",
          "/date 2026-12-01..2026-12-20 — طلبات فترة",
          "/stats 30 — إحصائيات آخر 30 يوم",
          "/search <كلمة> — بحث برقم الطلب أو الهاتف أو الاسم",
          "/order <رقم الطلب> — عرض تفاصيل طلب",
          "/lowstock — نواقص المخزون",
          "/reviews — التقييمات بانتظار المراجعة",
        ].join("\n"),
        mainMenuKeyboard()
      );
    }
    if (normalized === "/today" || normalized === "اليوم") {
      const today = getDateKey(new Date(), timeZone);
      const { text: summaryText, keyboard } = formatSummaryForRange(`اليوم (${today})`, today, today);
      return sendMessage(fromChatId, summaryText, keyboard);
    }
    if (normalized === "/yesterday" || normalized === "أمس" || normalized === "امس") {
      const yest = shiftDateKey(getDateKey(new Date(), timeZone), -1);
      const { text: summaryText, keyboard } = formatSummaryForRange(`أمس (${yest})`, yest, yest);
      return sendMessage(fromChatId, summaryText, keyboard);
    }
    if (normalized === "/pending") {
      const orders = readStore().orders.filter((o) => ["طلب جديد", "قيد التجهيز"].includes(o.status));
      return showOrderList(fromChatId, `🆕 طلبات جديدة بانتظار التأكيد (${orders.length})`, orders);
    }
    if (normalized === "/recent") {
      const orders = readStore().orders.slice(0, 5);
      return showOrderList(fromChatId, "📦 آخر 5 طلبات", orders);
    }
    if (normalized === "/lowstock") {
      return showLowStock(fromChatId);
    }
    if (normalized === "/reviews") {
      return showPendingReviews(fromChatId);
    }
    if (normalized.startsWith("/stats")) {
      const days = Number(normalizeDigits(normalized.slice(6).trim())) || 30;
      return showStats(fromChatId, days);
    }
    if (normalized.startsWith("/date")) {
      return handleDateCommand(fromChatId, normalized.slice(5).trim());
    }
    if (normalized.startsWith("/search") || normalized.startsWith("/order")) {
      const arg = normalized.replace(/^\/(search|order)\s*/i, "");
      return handleSearch(fromChatId, arg);
    }

    // Direct date or date range typed without slash command
    if (parseDateQuery(normalized, timeZone)) {
      return handleDateCommand(fromChatId, normalized);
    }

    return sendMainMenu(fromChatId);
  }

  async function notifyNewOrder(order) {
    if (!enabledNotifications) return;

    const lines = order.items
      .map((item) => `• ${item.name} × ${item.quantity}`)
      .join("\n");
    const details = [
      "🛒 طلب جديد — عسل جاد",
      `رقم الطلب: ${order.orderNumber}`,
      `العميل: ${order.fullName}`,
      `واتساب: ${order.whatsapp}`,
    ];
    if (order.altPhone) {
      details.push(`هاتف بديل: ${order.altPhone}`);
    }
    details.push(
      `المحافظة: ${order.governorate}`,
      `العنوان: ${order.address}`,
      "",
      "المنتجات:",
      lines,
      "",
      `الإجمالي عند الاستلام: ${formatMoney(order.totalEgp)}`
    );

    const buttons = [];
    if (enabledPolling) {
      buttons.push([{ text: "📄 تفاصيل وإدارة الطلب", callback_data: `ord:${order.id}` }]);
    }
    if (adminAppUrl) {
      buttons.push([{ text: "فتح لوحة الأدمن", url: adminAppUrl }]);
    }
    if (isEgyptianMobile(order.whatsapp)) {
      buttons.push([
        {
          text: "مراسلة العميل على واتساب",
          url: `https://wa.me/20${order.whatsapp.slice(1)}`,
        },
      ]);
    }

    try {
      await sendMessage(
        chatId,
        details.join("\n"),
        buttons.length ? { inline_keyboard: buttons } : undefined
      );
    } catch (error) {
      console.error("Telegram order notification error:", error instanceof Error ? error.message : error);
    }
  }

  function scheduleNextPoll(delayMs) {
    if (!running) return;
    retryTimer = setTimeout(() => {
      void pollLoop();
    }, delayMs);
    retryTimer.unref?.();
  }

  async function pollLoop() {
    if (!running) return;
    pollAbortController = new AbortController();
    try {
      const data = await callApi(
        "getUpdates",
        {
          offset: updateOffset,
          timeout: 25,
          allowed_updates: ["message", "callback_query"],
        },
        { timeoutMs: 32_000, signal: pollAbortController.signal }
      );
      const updates = Array.isArray(data?.result) ? data.result : [];
      for (const update of updates) {
        updateOffset = Math.max(updateOffset, Number(update.update_id) + 1);
        persistUpdateOffset();
        if (update.callback_query) {
          await handleCallbackQuery(update.callback_query);
        } else if (update.message) {
          await handleTextMessage(update.message);
        }
      }
      scheduleNextPoll(250);
    } catch (error) {
      if (!running) return;
      const status = error?.status;
      if (status === 409) {
        console.error(
          "Telegram bot polling conflict (409): another instance is polling the same token. Retrying in 15s."
        );
        scheduleNextPoll(15_000);
        return;
      }
      console.error("Telegram bot polling error:", error instanceof Error ? error.message : error);
      scheduleNextPoll(5_000);
    }
  }

  function start() {
    if (!enabledPolling || running) return false;
    running = true;
    console.log("Telegram admin bot polling started (authorized chats:", allowedSet.size, ")");
    void callApi("setMyCommands", {
      commands: [
        { command: "menu", description: "القائمة الرئيسية" },
        { command: "today", description: "ملخص وطلبات اليوم" },
        { command: "yesterday", description: "ملخص وطلبات أمس" },
        { command: "pending", description: "طلبات جديدة بانتظار التأكيد" },
        { command: "recent", description: "آخر 5 طلبات" },
        { command: "date", description: "طلبات تاريخ أو فترة" },
        { command: "stats", description: "إحصائيات آخر 30 يوم" },
        { command: "search", description: "بحث عن طلب" },
        { command: "lowstock", description: "نواقص المخزون" },
        { command: "reviews", description: "تقييمات بانتظار المراجعة" },
      ],
    }).catch(() => {});
    void pollLoop();
    return true;
  }

  function stop() {
    running = false;
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (pollAbortController) {
      pollAbortController.abort();
      pollAbortController = null;
    }
  }

  return {
    start,
    stop,
    notifyNewOrder,
    isPollingEnabled: enabledPolling,
    _parseDateQuery: (q) => parseDateQuery(q, timeZone),
  };
}
