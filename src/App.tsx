import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  BarChart3,
  Boxes,
  Check,
  ChevronDown,
  CheckCircle2,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  MessageCircle,
  Package,
  Plus,
  Save,
  Search,
  Settings,
  ShoppingBag,
  Sprout,
  Trash2,
  TrendingUp,
  Users,
  X,
} from "lucide-react";
import {
  DashboardStore,
  HarvestBatch,
  NEXT_ORDER_STEP,
  Order,
  OrderStatus,
  ORDER_STATUS_TRANSITIONS,
  Product,
} from "./types";
import ProductModal, { resolveAdminImageUrl } from "./components/ProductModal";
import OrderDetailModal from "./components/OrderDetailModal";
import AnalyticsSection from "./components/AnalyticsSection";
import { buildOrderWhatsappUrl } from "./orderWhatsapp";
import {
  AdminAuthError,
  adminFetch,
  csvRow,
  isAllowedFacebookUrl,
  resolveApiBase,
  resolveStorefrontUrl,
} from "./security";


function WhatsAppIcon({ className = "w-5 h-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z" />
    </svg>
  );
}

type NavSection =
  | "overview"
  | "orders"
  | "feedback"
  | "analytics"
  | "inventory"
  | "products"
  | "customers"
  | "harvest"
  | "reports"
  | "settings";

const API_CONFIG = resolveApiBase(import.meta.env.VITE_API_BASE);
const API_BASE = API_CONFIG.base;
const API_CONFIG_ERROR = API_CONFIG.error;
const STOREFRONT_URL = resolveStorefrontUrl(import.meta.env.VITE_STOREFRONT_URL);
const ADMIN_TOKEN_KEY = "gadAdminToken";
const ADMIN_USER_KEY = "gadAdminUser";
const ADMIN_TOKEN_EXPIRES_KEY = "gadAdminTokenExpiresAt";
const ADMIN_IDLE_TIMEOUT_MS = 30 * 60 * 1000;

function readStoredAdminSession(): { token: string; user: string } {
  try {
    const token = sessionStorage.getItem(ADMIN_TOKEN_KEY) || "";
    const user = sessionStorage.getItem(ADMIN_USER_KEY) || "";
    const expiresAt = Number(sessionStorage.getItem(ADMIN_TOKEN_EXPIRES_KEY) || 0);
    if (!token || (expiresAt > 0 && Date.now() >= expiresAt)) {
      sessionStorage.removeItem(ADMIN_TOKEN_KEY);
      sessionStorage.removeItem(ADMIN_USER_KEY);
      sessionStorage.removeItem(ADMIN_TOKEN_EXPIRES_KEY);
      return { token: "", user: "" };
    }
    return { token, user };
  } catch {
    return { token: "", user: "" };
  }
}

const ORDER_STATUSES: OrderStatus[] = [
  "طلب جديد",
  "تم التأكيد",
  "تم الشحن",
  "تم التسليم",
  "مرتجع",
  "ملغي",
];

function getInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "ع";
  if (parts.length === 1) return parts[0].slice(0, 2);
  return `${parts[0][0]} ${parts[1][0]}`;
}

function formatArabicDate(d: Date) {
  const weekday = d.toLocaleDateString("ar-EG", { weekday: "long" });
  return `${weekday} ${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
}

function formatRelativeTime(iso: string) {
  const diffMin = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (diffMin < 1) return "الآن";
  if (diffMin < 60) return `منذ ${diffMin} دقيقة`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `منذ ${diffHours} ساعة`;
  const diffDays = Math.floor(diffHours / 24);
  return `منذ ${diffDays} يوم`;
}

function statusPillClasses(status: OrderStatus) {
  switch (status) {
    case "تم التسليم":
    case "تم التأكيد":
      return {
        pill: "bg-[#EEF5F0] text-[#1F4D2B] border-[#1F4D2B]/20",
        dot: "bg-[#1F4D2B]",
      };
    case "تم الشحن":
      return {
        pill: "bg-[#FBF1D9] text-[#B87A14] border-[#E8A317]/50",
        dot: "bg-[#E8A317]",
      };
    case "مرتجع":
    case "ملغي":
      return {
        pill: "bg-[#FDF0F2] text-[#6B1B2A] border-[#6B1B2A]/25",
        dot: "bg-[#6B1B2A]",
      };
    default:
      return {
        pill: "bg-[#F8F3E6] text-[#6B1B2A] border-[#E6D5AD]",
        dot: "bg-[#B87A14]",
      };
  }
}

export default function App() {
  const [initialSession] = useState(readStoredAdminSession);
  const [authToken, setAuthToken] = useState<string>(initialSession.token);
  const [adminUser, setAdminUser] = useState<string>(initialSession.user);
  const [loginUsername, setLoginUsername] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [loginSubmitting, setLoginSubmitting] = useState(false);

  const [section, setSection] = useState<NavSection>("overview");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [data, setData] = useState<DashboardStore>({
    products: [],
    orders: [],
    harvests: [],
    activities: [],
  });
  const [loading, setLoading] = useState(true);
  const [apiConnected, setApiConnected] = useState(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date>(new Date());

  // Modals
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [selectedCustomerKey, setSelectedCustomerKey] = useState<string | null>(null);

  // Filters
  const [orderSearch, setOrderSearch] = useState("");
  const [orderStatusFilter, setOrderStatusFilter] = useState<string>("الكل");
  const [openOrderStatusMenu, setOpenOrderStatusMenu] = useState<{
    id: string;
    top: number;
    right: number;
  } | null>(null);
  const [productSearch, setProductSearch] = useState("");
  const [inventoryFilter, setInventoryFilter] = useState<"all" | "low">("all");

  // Contact settings state
  const [settingsForm, setSettingsForm] = useState({
    whatsappNumber: "",
    facebookUrl: "https://www.facebook.com/share/1A68JDmeHz/",
    shippingFeeEgp: "0",
  });
  const settingsLoadedRef = useRef(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsMessage, setSettingsMessage] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  // Harvest form state
  const [harvestFormOpen, setHarvestFormOpen] = useState(false);
  const [newHarvest, setNewHarvest] = useState({
    batchCode: "",
    apiaryName: "منحل عسل جاد الرئيسي",
    honeyType: "عسل زهور طبيعي خام",
    quantityKg: "40",
    status: "متاح في المخزن",
  });

  // Floating toast notification state
  const [toast, setToast] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = (type: "success" | "error", text: string) => {
    setToast({ type, text });
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 4000);
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const clearAdminSession = () => {
    try {
      sessionStorage.removeItem(ADMIN_TOKEN_KEY);
      sessionStorage.removeItem(ADMIN_USER_KEY);
      sessionStorage.removeItem(ADMIN_TOKEN_EXPIRES_KEY);
    } catch {
      // Storage may be unavailable; in-memory state is still cleared below.
    }
    setAuthToken("");
    setAdminUser("");
    setLoginPassword("");
  };

  const handleLogout = async () => {
    const tokenToRevoke = authToken;
    clearAdminSession();
    if (!tokenToRevoke || !API_BASE) return;
    try {
      await fetch(`${API_BASE}/admin/logout`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenToRevoke}` },
        credentials: "omit",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        keepalive: true,
      });
    } catch {
      // Older servers may not expose logout yet; local session is already gone.
    }
  };

  useEffect(() => {
    if (!authToken) return;
    let idleTimer = window.setTimeout(clearAdminSession, ADMIN_IDLE_TIMEOUT_MS);
    const resetIdleTimer = () => {
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(clearAdminSession, ADMIN_IDLE_TIMEOUT_MS);
    };
    const events: Array<keyof WindowEventMap> = [
      "pointerdown",
      "keydown",
      "touchstart",
    ];
    events.forEach((event) =>
      window.addEventListener(event, resetIdleTimer, { passive: true })
    );
    return () => {
      window.clearTimeout(idleTimer);
      events.forEach((event) => window.removeEventListener(event, resetIdleTimer));
    };
  }, [authToken]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError("");
    if (API_CONFIG_ERROR || !API_BASE) {
      setLoginError(API_CONFIG_ERROR || "إعداد الاتصال بالخادم غير آمن.");
      setLoginPassword("");
      return;
    }
    setLoginSubmitting(true);
    try {
      const res = await fetch(`${API_BASE}/admin/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "omit",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        body: JSON.stringify({
          username: loginUsername.trim(),
          password: loginPassword,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || typeof json.token !== "string" || !json.token) {
        setLoginError("بيانات الدخول غير صحيحة أو تعذر الاتصال بالخادم.");
        return;
      }
      const username =
        typeof json.username === "string" && json.username.trim()
          ? json.username.trim()
          : loginUsername.trim();
      const expiresInMs = Number(json.expiresInMs);
      try {
        sessionStorage.setItem(ADMIN_TOKEN_KEY, json.token);
        sessionStorage.setItem(ADMIN_USER_KEY, username);
        if (Number.isFinite(expiresInMs) && expiresInMs > 0) {
          sessionStorage.setItem(
            ADMIN_TOKEN_EXPIRES_KEY,
            String(Date.now() + expiresInMs)
          );
        } else {
          sessionStorage.removeItem(ADMIN_TOKEN_EXPIRES_KEY);
        }
      } catch {
        // Keep the in-memory session if sessionStorage is unavailable.
      }
      setAuthToken(json.token);
      setAdminUser(username);
    } catch {
      setLoginError("تعذر الاتصال بالخادم. تأكد من تشغيل server.mjs.");
    } finally {
      setLoginPassword("");
      setLoginSubmitting(false);
    }
  };

  const authHeaders = (extra?: Record<string, string>) => ({
    ...(extra || {}),
    Authorization: `Bearer ${authToken}`,
  });

  const authenticatedFetch = async (
    url: string,
    init: RequestInit = {}
  ): Promise<Response> => {
    try {
      return await adminFetch(url, authToken, init, clearAdminSession);
    } catch (error) {
      if (error instanceof AdminAuthError) {
        return new Response(
          JSON.stringify({ error: "انتهت جلسة الأدمن. سجّل الدخول مرة أخرى." }),
          {
            status: error.status,
            headers: { "Content-Type": "application/json" },
          }
        );
      }
      throw error;
    }
  };

  const fetchDashboard = async (silent = false) => {
    if (!authToken || !API_BASE) return;
    if (!silent) setLoading(true);
    try {
      const res = await authenticatedFetch(`${API_BASE}/dashboard`);
      if (!res.ok) throw new Error("API error");
      const json: DashboardStore = await res.json();
      setData(json);
      if (json.settings && !settingsLoadedRef.current) {
        setSettingsForm({
          whatsappNumber: json.settings.whatsappNumber || "",
          facebookUrl:
            json.settings.facebookUrl ||
            "https://www.facebook.com/share/1A68JDmeHz/",
          shippingFeeEgp: String(json.settings.shippingFeeEgp ?? 0),
        });
        settingsLoadedRef.current = true;
      }
      setApiConnected(true);
      setLastSyncedAt(new Date());
    } catch {
      setApiConnected(false);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!authToken) return;
    fetchDashboard();
    const interval = setInterval(() => fetchDashboard(true), 5000);
    return () => clearInterval(interval);
  }, [authToken]);

  // Real COD Metrics calculations (strict separation: Delivered Revenue vs Pipeline COD)
  const pendingOrdersCount = useMemo(
    () =>
      data.orders.filter(
        (o) => o.status === "طلب جديد" || o.status === "تم التأكيد"
      ).length,
    [data.orders]
  );

  const lowStockCount = useMemo(
    () =>
      data.products.filter(
        (p) => p.stock === 0 || p.stock / Math.max(1, p.maxStock) <= 0.25
      ).length,
    [data.products]
  );

  const deliveredOrders = useMemo(
    () => data.orders.filter((o) => o.status === "تم التسليم"),
    [data.orders]
  );

  const realizedRevenue = useMemo(
    () => deliveredOrders.reduce((acc, o) => acc + (o.totalEgp || 0), 0),
    [deliveredOrders]
  );

  const pipelineValue = useMemo(
    () =>
      data.orders
        .filter((o) =>
          ["طلب جديد", "تم التأكيد", "تم الشحن"].includes(o.status)
        )
        .reduce((acc, o) => acc + (o.totalEgp || 0), 0),
    [data.orders]
  );

  const avgOrderValue = useMemo(() => {
    if (deliveredOrders.length === 0) return 0;
    return Math.round(realizedRevenue / deliveredOrders.length);
  }, [deliveredOrders, realizedRevenue]);

  const deliverySuccessRate = useMemo(() => {
    const completed = data.orders.filter((o) =>
      ["تم التسليم", "ملغي", "مرتجع"].includes(o.status)
    ).length;
    if (completed === 0) return 0;
    return Math.round((deliveredOrders.length / completed) * 1000) / 10;
  }, [data.orders, deliveredOrders.length]);

  // Real 7-day bar chart data directly from stored orders (no hardcoded mock data)
  const chartDays = useMemo(() => {
    const days: {
      dateKey: string;
      day: string;
      deliveredValue: number;
      submittedCount: number;
      isToday: boolean;
    }[] = [];

    for (let i = 6; i >= 0; i--) {
      const dt = new Date(Date.now() - i * 86400 * 1000);
      const dateKey = dt.toISOString().slice(0, 10);
      const dayOrders = data.orders.filter(
        (o) => (o.createdAt || "").slice(0, 10) === dateKey
      );
      const deliveredValue = dayOrders
        .filter((o) => o.status === "تم التسليم")
        .reduce((sum, o) => sum + (o.totalEgp || 0), 0);

      days.push({
        dateKey,
        day: i === 0 ? "النهارده" : ["الأحد","الاثنين","الثلاثاء","الأربعاء","الخميس","الجمعة","السبت"][dt.getDay()],
        deliveredValue,
        submittedCount: dayOrders.length,
        isToday: i === 0,
      });
    }

    const maxVal = Math.max(...days.map((d) => d.deliveredValue), 1);
    return days.map((d) => ({
      ...d,
      pct: d.deliveredValue > 0 ? Math.max(12, Math.round((d.deliveredValue / maxVal) * 100)) : 4,
    }));
  }, [data.orders]);

  // Customers derived from orders
  const customers = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        fullName: string;
        whatsapp: string;
        altPhone?: string;
        governorate: string;
        address: string;
        ordersCount: number;
        totalSpent: number;
      }
    >();
    for (const o of data.orders) {
      const key = o.whatsapp || o.fullName;
      const existing = map.get(key);
      if (existing) {
        existing.ordersCount += 1;
        if (o.status === "تم التسليم") {
          existing.totalSpent += o.totalEgp;
        }
      } else {
        map.set(key, {
          key,
          fullName: o.fullName,
          whatsapp: o.whatsapp,
          altPhone: o.altPhone,
          governorate: o.governorate,
          address: o.address,
          ordersCount: 1,
          totalSpent: o.status === "تم التسليم" ? o.totalEgp : 0,
        });
      }
    }
    return Array.from(map.values());
  }, [data.orders]);

  // CRUD handlers
  const handleSaveProduct = async (
    payload: Omit<Product, "id"> & { id?: string }
  ) => {
    const isEdit = Boolean(payload.id);
    const res = payload.id
      ? await authenticatedFetch(`${API_BASE}/products/${encodeURIComponent(payload.id)}`, {
          method: "PUT",
          headers: authHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify(payload),
        })
      : await authenticatedFetch(`${API_BASE}/products`, {
          method: "POST",
          headers: authHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify(payload),
        });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      const msg = err.error || "تعذر حفظ المنتج";
      showToast("error", msg);
      throw new Error(msg);
    }
    await fetchDashboard(true);
    showToast(
      "success",
      isEdit
        ? `تم حفظ تعديلات «${payload.titleAr}» بنجاح`
        : `تمت إضافة «${payload.titleAr}» للمتجر بنجاح`
    );
  };

  const handleToggleProductActive = async (product: Product) => {
    const nextActive = product.active === false;
    const res = await authenticatedFetch(`${API_BASE}/products/${encodeURIComponent(product.id)}`, {
      method: "PATCH",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ active: nextActive }),
    });
    if (res.ok) {
      await fetchDashboard(true);
      showToast(
        "success",
        nextActive
          ? `تم إظهار «${product.titleAr}» في المتجر`
          : `تم إخفاء «${product.titleAr}» عن المتجر`
      );
    } else {
      showToast("error", "تعذر تحديث حالة ظهور المنتج");
    }
  };

  const handleDeleteProduct = async (product: Product) => {
    if (!confirm(`هل أنت متأكد من حذف «${product.titleAr}» من المتجر؟`)) return;
    const res = await authenticatedFetch(`${API_BASE}/products/${encodeURIComponent(product.id)}`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    if (res.ok) {
      await fetchDashboard(true);
      showToast("success", `تم حذف «${product.titleAr}» من المتجر`);
    } else {
      showToast("error", "تعذر حذف المنتج");
    }
  };

  const handleUpdateStock = async (product: Product, newStock: number) => {
    await authenticatedFetch(`${API_BASE}/products/${encodeURIComponent(product.id)}`, {
      method: "PATCH",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ stock: Math.max(0, newStock) }),
    });
    await fetchDashboard(true);
  };

  const handleUpdateOrderStatus = async (
    orderId: string,
    status: OrderStatus,
    note?: string
  ) => {
    const res = await authenticatedFetch(`${API_BASE}/orders/${encodeURIComponent(orderId)}`, {
      method: "PATCH",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ status, ...(note ? { note } : {}) }),
    });
    if (res.ok) {
      const updatedOrder: Order = await res.json();
      if (selectedOrder && selectedOrder.id === orderId) {
        setSelectedOrder(updatedOrder);
      }
      const stockSuffix = ["ملغي", "مرتجع"].includes(status)
        ? " (تم إرجاع الكمية للمخزون)"
        : "";
      showToast(
        "success",
        `تم تحديث حالة الطلب ${updatedOrder.orderNumber} إلى «${updatedOrder.status}»${stockSuffix}`
      );
    } else {
      const err = await res.json().catch(() => ({}));
      showToast("error", err.error || "تعذر تحديث حالة الطلب");
    }
    await fetchDashboard(true);
  };

  const handleDeleteOrder = async (orderId: string) => {
    const res = await authenticatedFetch(`${API_BASE}/orders/${encodeURIComponent(orderId)}`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    if (res.ok) {
      await fetchDashboard(true);
      showToast("success", "تم حذف الطلب");
    } else {
      showToast("error", "تعذر حذف الطلب");
    }
  };

  const handleAddHarvest = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authenticatedFetch(`${API_BASE}/harvests`, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        ...newHarvest,
        quantityKg: Number(newHarvest.quantityKg) || 25,
      }),
    });
    if (!res.ok) {
      showToast("error", "تعذر إضافة دفعة الحصاد");
      return;
    }
    setHarvestFormOpen(false);
    setNewHarvest({
      batchCode: "",
      apiaryName: "منحل عسل جاد الرئيسي",
      honeyType: "عسل زهور طبيعي خام",
      quantityKg: "40",
      status: "متاح في المخزن",
    });
    await fetchDashboard(true);
    showToast("success", "تمت إضافة دفعة الحصاد بنجاح");
  };

  const handleDeleteHarvest = async (id: string) => {
    const res = await authenticatedFetch(`${API_BASE}/harvests/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    if (res.ok) {
      await fetchDashboard(true);
      showToast("success", "تم حذف دفعة الحصاد");
    } else {
      showToast("error", "تعذر حذف دفعة الحصاد");
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSettingsMessage(null);
    if (
      settingsForm.facebookUrl.trim() &&
      !isAllowedFacebookUrl(settingsForm.facebookUrl.trim())
    ) {
      setSettingsMessage({
        type: "err",
        text: "رابط فيسبوك يجب أن يكون HTTPS على facebook.com أو m.me.",
      });
      return;
    }
    setSavingSettings(true);
    try {
      const res = await authenticatedFetch(`${API_BASE}/settings`, {
        method: "PUT",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          whatsappNumber: settingsForm.whatsappNumber.trim(),
          facebookUrl: settingsForm.facebookUrl.trim(),
          shippingFeeEgp: Number(settingsForm.shippingFeeEgp || 0),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSettingsMessage({
          type: "err",
          text: json.error || "تعذر حفظ إعدادات المتجر",
        });
        return;
      }
      setSettingsForm({
        whatsappNumber: json.whatsappNumber || "",
        facebookUrl:
          json.facebookUrl || "https://www.facebook.com/share/1A68JDmeHz/",
        shippingFeeEgp: String(json.shippingFeeEgp ?? 0),
      });
      setSettingsMessage({
        type: "ok",
        text: "تم حفظ إعدادات التواصل وتكلفة الشحن وتحديثها في المتجر.",
      });
      await fetchDashboard(true);
    } catch {
      setSettingsMessage({
        type: "err",
        text: "تعذر الاتصال بالسيرفر لحفظ الإعدادات.",
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleExportCsv = () => {
    const header = [
      "رقم الطلب",
      "العميل",
      "الواتساب",
      "المحافظة",
      "العنوان",
      "الإجمالي (ج.م)",
      "الحالة",
      "التاريخ",
    ];
    const rows = data.orders.map((o) => [
      o.orderNumber,
      o.fullName,
      o.whatsapp,
      o.governorate,
      o.address || "",
      o.totalEgp,
      o.status,
      new Date(o.createdAt).toLocaleString("ar-EG"),
    ]);
    const csv =
      "\uFEFF" + [csvRow(header), ...rows.map((r) => csvRow(r))].join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gad-honey-orders-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredOrders = useMemo(() => {
    return data.orders.filter((o) => {
      const matchesStatus =
        orderStatusFilter === "الكل" || o.status === orderStatusFilter;
      const q = orderSearch.trim().toLowerCase();
      const matchesQuery =
        !q ||
        o.orderNumber.toLowerCase().includes(q) ||
        o.fullName.toLowerCase().includes(q) ||
        o.whatsapp.includes(q) ||
        o.governorate.toLowerCase().includes(q);
      return matchesStatus && matchesQuery;
    });
  }, [data.orders, orderStatusFilter, orderSearch]);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return data.products.filter(
      (p) =>
        !q ||
        p.titleAr.toLowerCase().includes(q) ||
        p.titleEn.toLowerCase().includes(q)
    );
  }, [data.products, productSearch]);

  const filteredInventory = useMemo(() => {
    if (inventoryFilter === "all") return data.products;
    return data.products.filter(
      (p) => p.stock === 0 || p.stock / Math.max(1, p.maxStock) <= 0.25
    );
  }, [data.products, inventoryFilter]);

  const navItems: {
    id: NavSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }[] = [
    { id: "overview", label: "نظرة عامة", icon: LayoutDashboard },
    { id: "orders", label: "الطلبات", icon: ShoppingBag, badge: pendingOrdersCount },
    { id: "products", label: "المنتجات", icon: Package },
    { id: "inventory", label: "المخزون", icon: Boxes, badge: lowStockCount },
    { id: "customers", label: "العملاء", icon: Users },
    {
      id: "feedback",
      label: "الآراء والتقييمات",
      icon: MessageCircle,
      badge: data.pendingFeedbackCount || 0,
    },
    { id: "analytics", label: "التحليلات", icon: TrendingUp },
    { id: "harvest", label: "الحصاد", icon: Sprout },
    { id: "reports", label: "التقارير", icon: BarChart3 },
    { id: "settings", label: "إعدادات المتجر", icon: Settings },
  ];

  if (!authToken) {
    return (
      <div className="min-h-screen bg-[#FBF1D9] flex items-center justify-center p-4">
        <div className="admin-card max-w-md w-full p-7 sm:p-8 space-y-6">
          <div className="text-center space-y-2">
            <img
              src="/gad-honey-logo.png"
              alt="Gad Honey"
              className="h-16 w-auto mx-auto object-contain"
            />
            <h1 className="text-2xl font-bold text-[#1F4D2B]">
              لوحة تحكم عسل جاد
            </h1>
            <p className="text-xs font-semibold text-[#6B1B2A]">
              تسجيل الدخول لإدارة الطلبات والمنتجات والتحليلات
            </p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-[#1F4D2B] mb-1.5">
                اسم المستخدم
              </label>
              <input
                type="text"
                required
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                value={loginUsername}
                onChange={(e) => setLoginUsername(e.target.value)}
                dir="ltr"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#D9C08B] bg-white text-sm text-[#1F4D2B] focus:outline-none focus:border-[#1F4D2B]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#1F4D2B] mb-1.5">
                كلمة المرور
              </label>
              <input
                type="password"
                required
                autoComplete="current-password"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                dir="ltr"
                placeholder="••••••••"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#D9C08B] bg-white text-sm text-[#1F4D2B] focus:outline-none focus:border-[#1F4D2B]"
              />
            </div>

            {(API_CONFIG_ERROR || loginError) && (
              <p className="text-xs font-bold text-[#6B1B2A] bg-[#FDF0F2] border border-[#6B1B2A]/25 rounded-xl px-3 py-2">
                {API_CONFIG_ERROR || loginError}
              </p>
            )}

            <button
              type="submit"
              disabled={loginSubmitting || Boolean(API_CONFIG_ERROR)}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#1F4D2B] hover:bg-[#6B1B2A] text-[#FBF1D9] text-sm font-bold transition-colors"
            >
              <Lock className="w-4 h-4" />
              <span>{loginSubmitting ? "جاري التحقق..." : "دخول للوحة التحكم"}</span>
            </button>
          </form>
        </div>
      </div>
    );
  }

  const renderSidebarContent = (mobile = false) => (
    <div className="space-y-4">
      {/* Admin identity */}
      {!mobile && (
      <div className="rounded-2xl bg-[#2B1E16] text-[#FBF1D9] p-4 shadow-sm border border-[#E8A317]/40">
        <p className="font-bold text-base">Dashboard</p>
        <p className="text-xs text-[#E8A317] font-semibold mt-0.5 tracking-wider">GAD HONEY</p>
      </div>
      )}

      {/* High-Contrast Navigation Links Card */}
      <nav className="bg-[#FFFDF7] border border-[#E6D5AD] rounded-2xl p-2.5 shadow-sm space-y-1">
        {navItems.map((item) => {
          const active = section === item.id;
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setSection(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl transition-all text-start text-[15px] font-bold ${
                active
                  ? "bg-[#1F4D2B] text-[#FBF1D9] shadow-sm"
                  : "text-[#1F4D2B] hover:bg-[#FBF1D9] hover:text-[#6B1B2A]"
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    active ? "text-[#E8A317]" : "text-[#6B1B2A]"
                  }`}
                />
                <span>{item.label}</span>
              </span>
              {item.badge !== undefined && item.badge > 0 && (
                <span
                  className={`text-xs font-bold px-2 py-0.5 rounded-full tabular-nums ${
                    active
                      ? "bg-[#E8A317] text-[#1F4D2B]"
                      : "bg-[#6B1B2A] text-[#FBF1D9]"
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}

        <div className="pt-1 mt-1 border-t border-[#E6D5AD]/70">
          <a
            href={STOREFRONT_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-[15px] font-bold text-[#6B1B2A] hover:bg-[#FBF1D9] hover:text-[#1F4D2B] transition-colors"
          >
            <span className="flex items-center gap-2.5">
              <ExternalLink className="w-4 h-4 shrink-0" />
              <span>عرض المتجر</span>
            </span>
          </a>
        </div>
      </nav>
    </div>
  );

  return (
    <div className="admin-readable min-h-screen flex flex-col bg-[#FBF1D9] text-[#1F4D2B]">
      {/* Top Header Bar */}
      <header className="sticky top-0 z-40 bg-[#FBF1D9]/95 backdrop-blur-md border-b border-[#E6D5AD]">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-16 grid grid-cols-[44px_1fr_44px] lg:flex items-center justify-between gap-2 sm:gap-4">
          <div className="contents lg:flex lg:items-center lg:gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((open) => !open)}
              className="lg:hidden w-11 h-11 rounded-full border border-[#D9C08B] bg-white shadow-sm flex items-center justify-center text-[#1F4D2B]"
              aria-label={mobileMenuOpen ? "إغلاق القائمة" : "فتح القائمة"}
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>

            <div className="flex items-center justify-center gap-2 min-w-0">
              <img
                src="/gad-honey-logo.png"
                alt="Gad Honey"
                className="h-12 lg:h-10 w-auto object-contain"
              />
              <span className="hidden lg:inline font-bold text-lg tracking-wide text-[#1F4D2B] whitespace-nowrap" dir="ltr">
                GAD HONEY
              </span>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 sm:gap-5 text-sm font-bold">
            {!apiConnected && (
              <span className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#FDF0F2] text-[#6B1B2A] text-xs font-bold border border-[#6B1B2A]/30">
                غير متصل بالـ API
              </span>
            )}
            <button
              type="button"
              onClick={handleLogout}
              title="تسجيل الخروج"
              className="inline-flex items-center justify-center gap-1 w-11 h-11 lg:w-auto lg:h-auto px-2.5 py-1.5 rounded-full lg:rounded-lg border border-[#D9C08B] bg-white lg:bg-[#FFFDF7] shadow-sm lg:shadow-none hover:bg-[#6B1B2A] hover:text-white text-xs font-bold text-[#6B1B2A] transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">خروج</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Shell */}
      <div className="flex-grow max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-7">
        <div className="grid lg:grid-cols-[240px_minmax(0,1fr)] gap-7 items-start">
          {/* Desktop Right Sidebar */}
          <aside className="hidden lg:block sticky top-24">
            {renderSidebarContent()}
          </aside>

          {/* Main Workspace */}
          <main className="space-y-6 min-w-0">
            {/* ==================== OVERVIEW ==================== */}
            {section === "overview" && (
              <>
                {/* Title & Action Buttons */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
                  <div>
                    <h1 className="text-[22px] sm:text-3xl font-bold text-[#1F4D2B]">
                      نظرة عامة
                    </h1>
                    <p className="text-sm font-semibold text-[#6B1B2A] mt-1">
                      {formatArabicDate(new Date())} • آخر تحديث{" "}
                      {lastSyncedAt.toLocaleTimeString("ar-EG-u-nu-latn", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </p>
                  </div>

                  <div className="flex items-center gap-2.5 w-full sm:w-auto">
                    <button
                      type="button"
                      onClick={handleExportCsv}
                      className="flex-1 sm:flex-none justify-center inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-[#D9C08B] bg-[#FFFDF7] hover:bg-[#F6E9C8] text-sm font-bold text-[#1F4D2B] transition-colors"
                    >
                      <Download className="w-4 h-4" />
                      <span>تصدير</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingProduct(null);
                        setProductModalOpen(true);
                      }}
                      className="flex-1 sm:flex-none justify-center shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2.5 sm:py-2 rounded-xl bg-[#B87A14] hover:bg-[#6B1B2A] text-white text-sm font-bold transition-colors shadow-sm"
                    >
                      <Plus className="w-4 h-4" />
                      <span>إضافة منتج</span>
                    </button>
                  </div>
                </div>

                {/* 4 KPI Stat Cards (Realized Delivered Revenue vs COD Pipeline) */}
                <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
                  <div className="admin-card min-h-[104px] sm:min-h-[142px] p-4 sm:p-6 flex flex-col justify-center">
                    <p className="text-[13px] sm:text-lg font-bold text-[#6B1B2A] leading-snug">
                      فلوس اتحصّلت
                    </p>
                    <p className="text-[26px] sm:text-4xl font-bold text-[#1F4D2B] mt-2 sm:mt-3 tabular-nums leading-none whitespace-nowrap">
                      {realizedRevenue.toLocaleString("en-US")}{" "}
                      <span className="text-sm sm:text-lg font-bold">ج.م</span>
                    </p>
                  </div>

                  <div className="admin-card min-h-[104px] sm:min-h-[142px] p-4 sm:p-6 flex flex-col justify-center">
                    <p className="text-[13px] sm:text-lg font-bold text-[#6B1B2A] leading-snug">
                      فلوس لسه هتتحصّل
                    </p>
                    <p className="text-[26px] sm:text-4xl font-bold text-[#1F4D2B] mt-2 sm:mt-3 tabular-nums leading-none whitespace-nowrap">
                      {pipelineValue.toLocaleString("en-US")}{" "}
                      <span className="text-sm sm:text-lg font-bold">ج.م</span>
                    </p>
                  </div>

                  <div className="admin-card min-h-[104px] sm:min-h-[142px] p-4 sm:p-6 flex flex-col justify-center">
                    <p className="text-[13px] sm:text-lg font-bold text-[#6B1B2A] leading-snug">
                      متوسط قيمة الطلب
                    </p>
                    <p className="text-[26px] sm:text-4xl font-bold text-[#1F4D2B] mt-2 sm:mt-3 tabular-nums leading-none whitespace-nowrap">
                      {avgOrderValue.toLocaleString("en-US")}{" "}
                      <span className="text-sm sm:text-lg font-bold">ج.م</span>
                    </p>
                  </div>

                  <div className="admin-card min-h-[104px] sm:min-h-[142px] p-4 sm:p-6 flex flex-col justify-center">
                    <p className="text-[13px] sm:text-lg font-bold text-[#6B1B2A] leading-snug">
                      طلبات مستنية الشحن
                    </p>
                    <p className="text-[26px] sm:text-4xl font-bold text-[#1F4D2B] mt-2 sm:mt-3 tabular-nums leading-none whitespace-nowrap">
                      {pendingOrdersCount}
                    </p>
                  </div>
                </div>

                {/* Middle Row: Real 7-Day Delivered Revenue Bar Chart + Latest Activity */}
                <div className="grid lg:grid-cols-12 gap-4 sm:gap-5">
                  <div className="lg:col-span-7 admin-card p-4 sm:p-6 flex flex-col justify-between">
                    <div className="flex items-start justify-between gap-2 mb-4 sm:mb-6">
                      <div>
                        <h2 className="text-base sm:text-lg font-bold text-[#1F4D2B]">
                          الفلوس المتحصّلة - آخر 7 أيام
                        </h2>
                        <p className="text-xs sm:text-sm font-semibold text-[#6B1B2A] mt-0.5">
                          من الطلبات اللي اتسلّمت فعلًا
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSection("analytics")}
                        className="shrink-0 whitespace-nowrap text-xs sm:text-sm font-bold px-3.5 py-1.5 sm:py-1 rounded-full bg-[#FBF1D9] border border-[#D9C08B] text-[#1F4D2B] hover:bg-[#1F4D2B] hover:text-[#FBF1D9] transition-colors"
                      >
                        عرض التحليلات ←
                      </button>
                    </div>

                    <div className="grid grid-cols-7 gap-2 sm:gap-3 items-end h-36 sm:h-44 pt-3 sm:pt-4">
                      {chartDays.map((b) => (
                        <div
                          key={b.dateKey}
                          className="flex flex-col items-center justify-end h-full gap-2"
                        >
                          <span className="text-[11px] sm:text-xs font-bold tabular-nums text-[#1F4D2B] whitespace-nowrap">
                            {b.deliveredValue > 0
                              ? b.deliveredValue.toLocaleString("en-US")
                              : "0"}
                          </span>
                          <div
                            title={`${b.dateKey}: ${b.deliveredValue.toLocaleString("en-US")} ج.م (${b.submittedCount} طلب)`}
                            style={{ height: `${b.pct}%` }}
                            className={`w-full max-w-[44px] rounded-t-lg transition-all duration-300 ${
                              b.isToday
                                ? "bg-[#1F4D2B]"
                                : "bg-[#E8A317]/70 hover:bg-[#E8A317]"
                            }`}
                          />
                          <span
                            className={`text-[11px] sm:text-xs whitespace-nowrap ${
                              b.isToday
                                ? "font-bold text-[#1F4D2B]"
                                : "font-bold text-[#6B1B2A]"
                            }`}
                          >
                            {b.day}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="lg:col-span-5 admin-card p-4 sm:p-6">
                    <div className="mb-4">
                      <h2 className="text-base sm:text-lg font-bold text-[#1F4D2B]">
                        آخر الحركة
                      </h2>
                      <p className="text-xs sm:text-sm font-semibold text-[#6B1B2A] mt-0.5">
                        حسب التوقيت
                      </p>
                    </div>

                    <div className="divide-y divide-[#E6D5AD]">
                      {data.activities.slice(0, 5).map((act) => (
                        <div
                          key={act.id}
                          className="py-2.5 sm:py-3 first:pt-1 last:pb-0 flex items-start gap-2.5"
                        >
                          <span className="w-2.5 h-2.5 rounded-full bg-[#E8A317] mt-1.5 shrink-0"></span>
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-[#1F4D2B] leading-snug">
                              {act.text}
                            </p>
                            <p className="text-xs font-semibold text-[#6B1B2A] mt-0.5">
                              {act.createdAt
                                ? formatRelativeTime(act.createdAt)
                                : act.timeLabel}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Latest Orders Table */}
                <div className="admin-card overflow-hidden">
                  <div className="px-6 py-4 flex items-center justify-between border-b border-[#E6D5AD]">
                    <div>
                      <h2 className="text-base sm:text-lg font-bold text-[#1F4D2B]">
                        أحدث الطلبات
                      </h2>
                      <p className="text-xs sm:text-sm font-semibold text-[#6B1B2A] mt-0.5">
                        كل الطلبات الواردة من المتجر
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSection("orders")}
                      className="inline-flex items-center gap-1.5 text-sm font-bold text-[#1F4D2B] hover:text-[#6B1B2A]"
                    >
                      <span>كل الطلبات</span>
                      <ArrowLeft className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="divide-y divide-[#E6D5AD] md:hidden">
                    {data.orders.slice(0, 5).map((order) => {
                      const st = statusPillClasses(order.status);
                      return (
                        <button key={order.id} type="button" onClick={() => setSelectedOrder(order)} className="w-full text-start px-4 py-3.5 space-y-2">
                          <span className="flex items-center justify-between gap-2">
                            <span className="font-extrabold text-[#1F4D2B] tabular-nums" dir="ltr">{order.orderNumber}</span>
                            <span className={`inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1 rounded-full border ${st.pill}`}><span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />{order.status}</span>
                          </span>
                          <span className="flex items-center justify-between gap-2 text-sm">
                            <span className="font-bold text-[#1F4D2B]">{order.fullName} · {order.governorate}</span>
                            <span className="font-extrabold text-[#6B1B2A] tabular-nums">{order.totalEgp.toLocaleString("en-US")} ج.م</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="overflow-x-auto hidden md:block">
                    <table className="w-full text-sm">
                      <thead className="bg-[#FBF1D9] text-[#6B1B2A] text-xs sm:text-sm">
                        <tr>
                          <th className="py-3.5 px-5 text-start font-bold">
                            الطلب
                          </th>
                          <th className="py-3.5 px-5 text-start font-bold">
                            العميل
                          </th>
                          <th className="py-3.5 px-5 text-start font-bold">
                            المحافظة
                          </th>
                          <th className="py-3.5 px-5 text-start font-bold">
                            الإجمالي
                          </th>
                          <th className="py-3.5 px-5 text-start font-bold">
                            الحالة
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E6D5AD]">
                        {data.orders.slice(0, 5).map((order) => {
                          const st = statusPillClasses(order.status);
                          return (
                            <tr
                              key={order.id}
                              onClick={() => setSelectedOrder(order)}
                              className="hover:bg-[#FBF1D9]/60 cursor-pointer transition-colors"
                            >
                              <td className="py-3.5 px-5 font-bold text-[#1F4D2B] tabular-nums">
                                {order.orderNumber}
                              </td>
                              <td className="py-3.5 px-5">
                                <div className="flex items-center gap-2.5">
                                  <span className="w-8 h-8 rounded-full bg-[#FBF1D9] border border-[#D9C08B] text-[#6B1B2A] text-xs font-bold flex items-center justify-center shrink-0">
                                    {getInitials(order.fullName)}
                                  </span>
                                  <span className="font-bold text-[#1F4D2B]">
                                    {order.fullName}
                                  </span>
                                </div>
                              </td>
                              <td className="py-3.5 px-5 font-semibold text-[#6B1B2A]">
                                {order.governorate}
                              </td>
                              <td className="py-3.5 px-5 font-bold text-[#1F4D2B] tabular-nums">
                                {order.totalEgp.toLocaleString("en-US")} ج.م
                              </td>
                              <td className="py-3.5 px-5">
                                <span
                                  className={`inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full border ${st.pill}`}
                                >
                                  <span
                                    className={`w-2 h-2 rounded-full ${st.dot}`}
                                  ></span>
                                  <span>{order.status}</span>
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Inventory Progress Bars Card */}
                <div className="admin-card p-6">
                  <div className="flex items-center justify-between mb-5">
                    <div>
                      <h2 className="text-base sm:text-lg font-bold text-[#1F4D2B]">
                        المخزون
                      </h2>
                      <p className="text-xs sm:text-sm font-semibold text-[#6B1B2A] mt-0.5">
                        الكميات المتبقية من حصاد الموسم
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSection("inventory")}
                      className="inline-flex items-center gap-1.5 text-sm font-bold text-[#1F4D2B] hover:text-[#6B1B2A]"
                    >
                      <span>إدارة المخزون</span>
                      <ArrowLeft className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="space-y-4">
                    {data.products.slice(0, 5).map((prod) => {
                      const pct = Math.min(
                        100,
                        Math.round(
                          (prod.stock / Math.max(1, prod.maxStock)) * 100
                        )
                      );
                      const isLow = prod.stock === 0 || pct <= 30;
                      return (
                        <div key={prod.id} className="space-y-1.5">
                          <div className="flex items-center justify-between text-sm">
                            <span className="font-bold text-[#1F4D2B]">
                              {prod.titleAr}
                            </span>
                            <span className="font-bold text-[#6B1B2A] tabular-nums">
                              {prod.stock} من {prod.maxStock}
                            </span>
                          </div>
                          <div className="h-2.5 rounded-full bg-[#F5E7C4] overflow-hidden">
                            <div
                              style={{ width: `${Math.max(pct, prod.stock === 0 ? 2 : pct)}%` }}
                              className={`h-full rounded-full transition-all duration-500 ${
                                isLow ? "bg-[#B87A14]" : "bg-[#1F4D2B]"
                              }`}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {/* ==================== ANALYTICS & FEEDBACK ==================== */}
            {(section === "analytics" || section === "feedback") && (
              <AnalyticsSection
                view={section}
                apiBase={API_BASE}
                token={authToken}
                onUnauthorized={clearAdminSession}
                onFeedbackChanged={() => fetchDashboard(true)}
              />
            )}

            {/* ==================== ORDERS ==================== */}
            {section === "orders" && (
              <div className="space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <h1 className="text-[22px] sm:text-3xl font-bold text-[#1F4D2B]">
                      إدارة الطلبات ({data.orders.length})
                    </h1>
                    <p className="text-sm font-semibold text-[#6B1B2A] mt-1">
                      جميع الطلبات الواردة بنظام الدفع عند الاستلام
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="self-start inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[#D9C08B] bg-[#FFFDF7] hover:bg-[#F6E9C8] text-sm font-bold text-[#1F4D2B]"
                  >
                    <Download className="w-4 h-4" />
                    <span>تصدير CSV</span>
                  </button>
                </div>

                <div className="admin-card p-4 flex flex-col md:flex-row gap-3 justify-between">
                  <div className="relative flex-grow max-w-md">
                    <Search className="w-4 h-4 text-[#6B1B2A] absolute top-1/2 -translate-y-1/2 start-3" />
                    <input
                      value={orderSearch}
                      onChange={(e) => setOrderSearch(e.target.value)}
                      placeholder="ابحث برقم الطلب أو الاسم أو الواتساب أو المحافظة..."
                      className="w-full ps-9 pe-3 py-2.5 rounded-xl border border-[#D9C08B] bg-white text-sm font-medium text-[#1F4D2B] focus:outline-none focus:border-[#1F4D2B]"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {["الكل", ...ORDER_STATUSES].map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setOrderStatusFilter(st)}
                        className={`px-3.5 py-1.5 rounded-full text-xs sm:text-sm font-bold transition-colors ${
                          orderStatusFilter === st
                            ? "bg-[#1F4D2B] text-[#FBF1D9]"
                            : "bg-[#FBF1D9] text-[#6B1B2A] hover:bg-[#E8A317]/30"
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Phone order cards */}
                <div className="space-y-3 md:hidden">
                  {filteredOrders.length === 0 ? (
                    <div className="admin-card py-10 text-center text-sm font-bold text-[#6B1B2A]">لا توجد طلبات مطابقة</div>
                  ) : filteredOrders.map((order) => (
                    <div key={order.id} className="admin-card p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-extrabold text-[#1F4D2B] tabular-nums" dir="ltr">{order.orderNumber}</span>
                        <div className="order-status-menu relative">
                          <button type="button" onClick={(event) => { const rect = event.currentTarget.getBoundingClientRect(); setOpenOrderStatusMenu((current) => current?.id === order.id ? null : { id: order.id, top: rect.bottom + 8, right: Math.max(12, window.innerWidth - rect.left - 178) }); }} aria-haspopup="listbox" aria-expanded={openOrderStatusMenu?.id === order.id} className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border text-xs font-bold ${statusPillClasses(order.status).pill}`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${statusPillClasses(order.status).dot}`} />
                            {order.status}
                            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${openOrderStatusMenu?.id === order.id ? "rotate-180" : ""}`} />
                          </button>
                          {openOrderStatusMenu?.id === order.id && (
                            <div className="order-status-options fixed z-50 min-w-[178px] overflow-hidden rounded-xl border border-[#D9C08B] bg-[#FFFDF7] p-1.5 shadow-xl" style={{ top: openOrderStatusMenu.top, right: openOrderStatusMenu.right }} role="listbox">
                              {[order.status, ...(ORDER_STATUS_TRANSITIONS[order.status] || [])].map((status) => {
                                const isCurrent = status === order.status;
                                const styles = statusPillClasses(status);
                                return (
                                  <button key={status} type="button" role="option" aria-selected={isCurrent} onClick={() => { if (!isCurrent) handleUpdateOrderStatus(order.id, status); setOpenOrderStatusMenu(null); }} className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-start text-sm font-bold ${isCurrent ? "bg-[#FBF1D9] text-[#1F4D2B]" : "text-[#1F4D2B]"}`}>
                                    <span className="flex items-center gap-2"><span className={`w-2 h-2 rounded-full ${styles.dot}`} />{status}</span>
                                    {isCurrent && <Check className="w-3.5 h-3.5 text-[#1F4D2B]" />}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-sm">
                        <span className="font-bold text-[#1F4D2B]">{order.fullName}</span>
                        <span className="font-extrabold text-[#6B1B2A] tabular-nums">{order.totalEgp.toLocaleString("en-US")} ج.م</span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[13px] font-semibold text-[#6B1B2A]">
                        <span dir="ltr" className="tabular-nums">{order.whatsapp}</span>
                        <span>{order.governorate}</span>
                      </div>
                      <div className="flex items-center gap-2 pt-1 border-t border-[#E6D5AD]/70">
                        {NEXT_ORDER_STEP[order.status] && (
                          <button type="button" onClick={() => { const next = NEXT_ORDER_STEP[order.status]; if (next) handleUpdateOrderStatus(order.id, next.status); }} className="flex-1 py-2.5 rounded-xl bg-[#1F4D2B] text-[#FBF1D9] text-sm font-bold">
                            {NEXT_ORDER_STEP[order.status]?.label} ←
                          </button>
                        )}
                        <div className="flex items-center gap-2 ms-auto">
                        <a href={buildOrderWhatsappUrl(order)} target="_blank" rel="noopener noreferrer" title="واتساب العميل بتفاصيل الطلب" className="w-11 h-11 rounded-xl border border-[#1F4D2B]/30 text-[#1F4D2B] flex items-center justify-center"><WhatsAppIcon className="w-[22px] h-[22px]" /></a>
                        <button type="button" onClick={() => setSelectedOrder(order)} title="عرض التفاصيل" className="w-11 h-11 rounded-xl border border-[#E6D5AD] text-[#1F4D2B] flex items-center justify-center"><Eye className="w-5 h-5" /></button>
                        <button type="button" onClick={() => { if (confirm(`هل تريد حذف الطلب ${order.orderNumber}؟`)) handleDeleteOrder(order.id); }} title="حذف" className="w-11 h-11 rounded-xl border border-[#6B1B2A]/30 text-[#6B1B2A] flex items-center justify-center"><Trash2 className="w-5 h-5" /></button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="admin-card overflow-hidden hidden md:block">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm table-fixed">
                      <colgroup><col style={{width:"16%"}} /><col style={{width:"17%"}} /><col style={{width:"13%"}} /><col style={{width:"10%"}} /><col style={{width:"9%"}} /><col style={{width:"19%"}} /><col style={{width:"16%"}} /></colgroup>
                      <thead className="bg-[#FBF1D9] text-[#6B1B2A] text-xs sm:text-sm">
                        <tr>
                          <th className="py-3.5 px-3 text-center font-bold">الطلب</th>
                          <th className="py-3.5 px-3 text-center font-bold">العميل</th>
                          <th className="py-3.5 px-3 text-center font-bold">الواتساب</th>
                          <th className="py-3.5 px-3 text-center font-bold">المحافظة</th>
                          <th className="py-3.5 px-3 text-center font-bold">الإجمالي</th>
                          <th className="py-3.5 px-3 text-center font-bold">الحالة</th>
                          <th className="py-3.5 px-3 text-center font-bold">إجراءات</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E6D5AD]">
                        {filteredOrders.length === 0 ? (
                          <tr>
                            <td
                              colSpan={7}
                              className="py-10 text-center text-sm font-bold text-[#6B1B2A]"
                            >
                              لا توجد طلبات مطابقة
                            </td>
                          </tr>
                        ) : (
                          filteredOrders.map((order) => (
                            <tr
                              key={order.id}
                              className="hover:bg-[#FBF1D9]/50 transition-colors"
                            >
                              <td className="py-3.5 px-3 text-center align-middle font-bold text-[#1F4D2B] tabular-nums whitespace-nowrap">
                                {order.orderNumber}
                              </td>
                              <td className="py-3.5 px-3 text-center align-middle font-bold text-[#1F4D2B] whitespace-nowrap overflow-hidden text-ellipsis">
                                {order.fullName}
                              </td>
                              <td
                                className="py-3.5 px-3 text-center align-middle text-sm font-semibold text-[#6B1B2A]"
                                dir="ltr"
                              >
                                {order.whatsapp}
                              </td>
                              <td className="py-3.5 px-3 text-center align-middle text-sm font-semibold text-[#1F4D2B]">
                                {order.governorate}
                              </td>
                              <td className="py-3.5 px-3 text-center align-middle font-bold text-[#6B1B2A] tabular-nums whitespace-nowrap">
                                {order.totalEgp.toLocaleString("en-US")} ج.م
                              </td>
                              <td className="py-3.5 px-3 text-center align-middle">
                                <div className="flex items-center justify-center gap-1.5">
                                  <div className="order-status-menu relative">
                                    <button
                                      type="button"
                                      onClick={(event) => {
                                        const rect = event.currentTarget.getBoundingClientRect();
                                        setOpenOrderStatusMenu((current) =>
                                          current?.id === order.id
                                            ? null
                                            : {
                                                id: order.id,
                                                top: rect.bottom + 8,
                                                right: window.innerWidth - rect.right,
                                              }
                                        );
                                      }}
                                      aria-haspopup="listbox"
                                      aria-expanded={openOrderStatusMenu?.id === order.id}
                                      className={`min-w-[116px] inline-flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs sm:text-sm font-bold transition-colors ${
                                        statusPillClasses(order.status).pill
                                      }`}
                                    >
                                      <span className="flex items-center gap-1.5">
                                        <span className={`w-1.5 h-1.5 rounded-full ${statusPillClasses(order.status).dot}`} />
                                        {order.status}
                                      </span>
                                      <ChevronDown className={`w-3.5 h-3.5 transition-transform ${openOrderStatusMenu?.id === order.id ? "rotate-180" : ""}`} />
                                    </button>

                                    {openOrderStatusMenu?.id === order.id && (
                                      <div
                                        className="order-status-options fixed z-50 min-w-[178px] overflow-hidden rounded-xl border border-[#D9C08B] bg-[#FFFDF7] p-1.5 shadow-xl"
                                        style={{ top: openOrderStatusMenu.top, right: openOrderStatusMenu.right }}
                                        role="listbox"
                                      >
                                        {[order.status, ...(ORDER_STATUS_TRANSITIONS[order.status] || [])].map((status) => {
                                          const isCurrent = status === order.status;
                                          const styles = statusPillClasses(status);
                                          return (
                                            <button
                                              key={status}
                                              type="button"
                                              role="option"
                                              aria-selected={isCurrent}
                                              onClick={() => {
                                                if (!isCurrent) handleUpdateOrderStatus(order.id, status);
                                                setOpenOrderStatusMenu(null);
                                              }}
                                              className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-lg text-start text-xs sm:text-sm font-bold transition-colors ${
                                                isCurrent
                                                  ? "bg-[#FBF1D9] text-[#1F4D2B]"
                                                  : "text-[#1F4D2B] hover:bg-[#FBF1D9]"
                                              }`}
                                            >
                                              <span className="flex items-center gap-2">
                                                <span className={`w-2 h-2 rounded-full ${styles.dot}`} />
                                                {status}
                                              </span>
                                              {isCurrent && <Check className="w-3.5 h-3.5 text-[#1F4D2B]" />}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                  {NEXT_ORDER_STEP[order.status] && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const next = NEXT_ORDER_STEP[order.status];
                                        if (next) handleUpdateOrderStatus(order.id, next.status);
                                      }}
                                      title={`تحويل مباشر إلى: ${NEXT_ORDER_STEP[order.status]?.status}`}
                                      className="px-2.5 py-2 rounded-lg bg-[#1F4D2B] hover:bg-[#6B1B2A] text-[#FBF1D9] text-xs font-bold whitespace-nowrap transition-colors"
                                    >
                                      {NEXT_ORDER_STEP[order.status]?.label} ←
                                    </button>
                                  )}
                                </div>
                              </td>
                              <td className="py-3.5 px-3 text-center align-middle">
                                <div className="flex items-center justify-center gap-2">
                                  <a
                                    href={buildOrderWhatsappUrl(order)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="p-1.5 rounded-lg border border-[#1F4D2B]/30 text-[#1F4D2B] hover:bg-[#1F4D2B] hover:text-white transition-colors"
                                    title="واتساب العميل بتفاصيل الطلب"
                                  >
                                    <WhatsAppIcon className="w-4 h-4" />
                                  </a>
                                  <button
                                    type="button"
                                    onClick={() => setSelectedOrder(order)}
                                    className="p-1.5 rounded-lg border border-[#E6D5AD] text-[#1F4D2B] hover:bg-[#1F4D2B] hover:text-white transition-colors"
                                    title="عرض التفاصيل"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (
                                        confirm(
                                          `هل تريد حذف الطلب ${order.orderNumber}؟`
                                        )
                                      ) {
                                        handleDeleteOrder(order.id);
                                      }
                                    }}
                                    className="p-1.5 rounded-lg border border-[#6B1B2A]/30 text-[#6B1B2A] hover:bg-[#6B1B2A] hover:text-white transition-colors"
                                    title="حذف"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* ==================== PRODUCTS CRUD ==================== */}
            {section === "products" && (
              <div className="space-y-5">
                <div className="flex flex-row flex-wrap items-start sm:items-center justify-between gap-x-3 gap-y-1">
                  <div className="flex-1 min-w-[190px]">
                    <h1 className="text-[22px] sm:text-3xl font-bold text-[#1F4D2B] whitespace-nowrap">
                      إدارة المنتجات ({data.products.length})
                    </h1>
                    <p className="text-sm font-semibold text-[#6B1B2A] mt-1">
                      أي إضافة أو تعديل أو حذف ينعكس مباشرة في متجر عسل جاد
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingProduct(null);
                      setProductModalOpen(true);
                    }}
                    className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#B87A14] hover:bg-[#1F4D2B] text-white text-sm font-bold shadow-sm transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                    <span className="sm:hidden">منتج جديد</span><span className="hidden sm:inline">إضافة منتج جديد</span>
                  </button>
                </div>

                <div className="admin-card p-3 sm:p-4">
                  <div className="relative max-w-md">
                    <Search className="w-4 h-4 text-[#6B1B2A] absolute top-1/2 -translate-y-1/2 start-3" />
                    <input
                      value={productSearch}
                      onChange={(e) => setProductSearch(e.target.value)}
                      placeholder="ابحث عن منتج بالاسم..."
                      className="w-full ps-9 pe-3 py-2.5 rounded-xl border border-[#D9C08B] bg-white text-sm font-medium text-[#1F4D2B] focus:outline-none focus:border-[#1F4D2B]"
                    />
                  </div>
                </div>

                {filteredProducts.length === 0 ? (
                  <div className="admin-card p-10 text-center">
                    <Package className="w-10 h-10 text-[#B87A14] mx-auto mb-3" />
                    <p className="text-base font-bold text-[#1F4D2B]">
                      لا توجد منتجات مضافة حالياً
                    </p>
                    <p className="text-sm font-medium text-[#6B1B2A] mt-1">
                      اضغط على «إضافة منتج جديد» لإضافة أول منتج حقيقي لمتجر عسل جاد.
                    </p>
                  </div>
                ) : (
                  <>
                  {/* Phone product rows */}
                  <div className="admin-card divide-y divide-[#E6D5AD]/70 sm:hidden">
                    {filteredProducts.map((product) => {
                      const isPublished = product.active !== false;
                      return (
                        <div key={product.id} className={`p-3 flex items-center gap-3 ${isPublished ? "" : "opacity-75"}`}>
                          <img src={resolveAdminImageUrl(product.image, API_BASE)} alt={product.titleAr} className="w-24 h-24 rounded-xl object-cover border border-[#E6D5AD] shrink-0" />
                          <div className="flex-1 min-w-0">
                            <p className="font-extrabold text-[15px] text-[#1F4D2B] truncate">{product.titleAr}</p>
                            <p className="text-xs font-semibold text-[#6B1B2A] truncate">{product.subtitleAr}</p>
                            <p className="mt-1 text-sm"><span className="font-extrabold text-[#6B1B2A] tabular-nums">{product.priceEgp} ج.م</span><span className="text-[#1F4D2B] font-bold"> · المخزون: {product.stock}</span><span className={`font-bold ${isPublished ? "text-[#1F4D2B]" : "text-[#6B1B2A]"}`}> · {isPublished ? "منشور" : "مخفي"}</span></p>
                            <div className="flex gap-1.5 mt-2.5">
                              <button type="button" onClick={() => { setEditingProduct(product); setProductModalOpen(true); }} className="flex-1 h-9 rounded-lg border border-[#E6D5AD] bg-[#FBF1D9] text-[#1F4D2B] text-xs font-bold inline-flex items-center justify-center gap-1"><Edit3 className="w-3.5 h-3.5" />تعديل</button>
                              <button type="button" onClick={() => handleToggleProductActive(product)} className="flex-1 h-9 rounded-lg border border-[#D9C08B] bg-white text-[#1F4D2B] text-xs font-bold inline-flex items-center justify-center gap-1">{isPublished ? <><EyeOff className="w-3.5 h-3.5" />إخفاء</> : <><Eye className="w-3.5 h-3.5" />نشر</>}</button>
                              <button type="button" onClick={() => handleDeleteProduct(product)} className="flex-1 h-9 rounded-lg border border-[#6B1B2A]/30 text-[#6B1B2A] text-xs font-bold inline-flex items-center justify-center gap-1"><Trash2 className="w-3.5 h-3.5" />حذف</button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="hidden sm:grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
                    {filteredProducts.map((product) => {
                      const isPublished = product.active !== false;
                      return (
                        <div
                          key={product.id}
                          className={`admin-card overflow-hidden flex flex-col ${
                            isPublished ? "" : "opacity-80 border-[#6B1B2A]/40"
                          }`}
                        >
                          <div className="relative h-44 bg-[#FBF1D9]">
                            <img
                              src={resolveAdminImageUrl(product.image, API_BASE)}
                              alt={product.titleAr}
                              className="w-full h-full object-cover"
                            />
                            {product.badgeAr && (
                              <span className="absolute top-3 start-3 text-xs font-bold px-2.5 py-1 rounded-full bg-[#1F4D2B] text-[#FBF1D9] border border-[#E8A317]/60">
                                {product.badgeAr}
                              </span>
                            )}
                            <span
                              className={`absolute top-3 end-3 text-[11px] font-bold px-2.5 py-1 rounded-full border ${
                                isPublished
                                  ? "bg-[#EEF5F0] text-[#1F4D2B] border-[#1F4D2B]/30"
                                  : "bg-[#FDF0F2] text-[#6B1B2A] border-[#6B1B2A]/30"
                              }`}
                            >
                              {isPublished ? "منشور" : "مخفي"}
                            </span>
                            {product.images && product.images.length > 0 && (
                              <span className="absolute bottom-2 end-2 text-[11px] font-bold px-2 py-0.5 rounded-full bg-[#1F4D2B]/90 text-[#FBF1D9]">
                                +{product.images.length} صور
                              </span>
                            )}
                          </div>

                          <div className="p-4 flex flex-col flex-grow">
                            <div className="flex items-start justify-between gap-2">
                              <h3 className="font-bold text-base text-[#1F4D2B]">
                                {product.titleAr}
                              </h3>
                              <span className="font-bold text-base text-[#6B1B2A] whitespace-nowrap">
                                {product.priceEgp} ج.م
                              </span>
                            </div>
                            <p className="text-xs sm:text-sm font-semibold text-[#6B1B2A] mt-1">
                              {product.subtitleAr}
                            </p>
                            <p className="text-sm font-medium text-[#1F4D2B] mt-2 line-clamp-2 flex-grow">
                              {product.descAr}
                            </p>

                            <div className="mt-4 pt-3 border-t border-[#E6D5AD] flex items-center justify-between gap-2 flex-wrap">
                              <span
                                className={`text-xs font-bold px-2.5 py-1 rounded-lg ${
                                  product.stock === 0
                                    ? "bg-[#FDF0F2] text-[#6B1B2A]"
                                    : "bg-[#EEF5F0] text-[#1F4D2B]"
                                }`}
                              >
                                المخزون: {product.stock}
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleToggleProductActive(product)}
                                  title={
                                    isPublished
                                      ? "إخفاء المنتج من المتجر"
                                      : "نشر المنتج في المتجر"
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#D9C08B] bg-white hover:bg-[#FBF1D9] text-[#1F4D2B] text-xs font-bold transition-colors"
                                >
                                  {isPublished ? (
                                    <>
                                      <EyeOff className="w-3.5 h-3.5" />
                                      <span>إخفاء</span>
                                    </>
                                  ) : (
                                    <>
                                      <Eye className="w-3.5 h-3.5" />
                                      <span>نشر</span>
                                    </>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingProduct(product);
                                    setProductModalOpen(true);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E6D5AD] bg-[#FBF1D9] hover:bg-[#E8A317] text-[#1F4D2B] text-xs font-bold transition-colors"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                  <span>تعديل</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteProduct(product)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#6B1B2A]/30 text-[#6B1B2A] hover:bg-[#6B1B2A] hover:text-white text-xs font-bold transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>حذف</span>
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  </>
                )}
              </div>
            )}

            {/* ==================== INVENTORY ==================== */}
            {section === "inventory" && (
              <div className="space-y-3 sm:space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
                  <div>
                    <h1 className="text-[22px] sm:text-3xl font-bold text-[#1F4D2B]">
                      إدارة المخزون
                    </h1>
                    <p className="text-sm font-semibold text-[#6B1B2A] mt-1">
                      تعديل سريع لكميات المنتجات المتاحة وتنبيهات النقص
                    </p>
                  </div>
                  <div className="flex gap-2 w-full sm:w-auto">
                    <button
                      type="button"
                      onClick={() => setInventoryFilter("all")}
                      className={`flex-1 sm:flex-none px-3 py-2 rounded-xl text-[13px] sm:text-sm font-bold border ${
                        inventoryFilter === "all"
                          ? "bg-[#1F4D2B] text-[#FBF1D9] border-[#1F4D2B]"
                          : "bg-[#FFFDF7] text-[#6B1B2A] border-[#D9C08B]"
                      }`}
                    >
                      كل المنتجات ({data.products.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setInventoryFilter("low")}
                      className={`flex-1 sm:flex-none px-3 py-2 rounded-xl text-[13px] sm:text-sm font-bold border ${
                        inventoryFilter === "low"
                          ? "bg-[#6B1B2A] text-[#FBF1D9] border-[#6B1B2A]"
                          : "bg-[#FFFDF7] text-[#6B1B2A] border-[#D9C08B]"
                      }`}
                    >
                      منخفض / نافد ({lowStockCount})
                    </button>
                  </div>
                </div>

                <div className="admin-card divide-y divide-[#E6D5AD]/70">
                  {filteredInventory.map((prod) => {
                    const pct = Math.min(
                      100,
                      Math.round((prod.stock / Math.max(1, prod.maxStock)) * 100)
                    );
                    const isLow = prod.stock === 0 || pct <= 30;
                    return (
                      <div
                        key={prod.id}
                        className="p-3.5 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4"
                      >
                        <div className="flex items-center gap-3 flex-grow min-w-0">
                          <img
                            src={resolveAdminImageUrl(prod.image, API_BASE)}
                            alt={prod.titleAr}
                            className="w-14 h-14 sm:w-12 sm:h-12 rounded-xl object-cover border border-[#E6D5AD] shrink-0"
                          />
                          <div className="flex-grow min-w-0">
                            <p className="font-bold text-sm text-[#1F4D2B]">
                              {prod.titleAr}
                            </p>
                            <div className="flex items-center gap-3 mt-1.5">
                              <div className="flex-grow max-w-xs h-2 rounded-full bg-[#F5E7C4] overflow-hidden">
                                <div
                                  style={{ width: `${pct}%` }}
                                  className={`h-full rounded-full ${
                                    isLow ? "bg-[#B87A14]" : "bg-[#1F4D2B]"
                                  }`}
                                />
                              </div>
                              <span className="text-xs font-bold text-[#6B1B2A] tabular-nums">
                                {prod.stock} / {prod.maxStock}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto justify-between sm:justify-start">
                          <button
                            type="button"
                            onClick={() => handleUpdateStock(prod, prod.stock - 1)}
                            className="w-10 h-10 sm:w-8 sm:h-8 rounded-lg border border-[#E6D5AD] bg-[#FBF1D9] hover:bg-[#6B1B2A] hover:text-white font-bold text-sm"
                          >
                            -
                          </button>
                          <span className="w-8 text-center font-bold text-sm tabular-nums">
                            {prod.stock}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleUpdateStock(prod, prod.stock + 1)}
                            className="w-10 h-10 sm:w-8 sm:h-8 rounded-lg border border-[#E6D5AD] bg-[#FBF1D9] hover:bg-[#1F4D2B] hover:text-white font-bold text-sm"
                          >
                            +
                          </button>
                          <button
                            type="button"
                            onClick={() => handleUpdateStock(prod, prod.stock + 10)}
                            className="px-3 h-10 sm:h-auto sm:py-1.5 rounded-lg bg-[#1F4D2B] hover:bg-[#B87A14] text-[#FBF1D9] text-xs font-bold"
                          >
                            +10 تزويد
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* ==================== CUSTOMERS ==================== */}
            {section === "customers" && (
              <div className="space-y-5">
                <div>
                  <h1 className="text-[22px] sm:text-3xl font-bold text-[#1F4D2B]">
                    العملاء ({customers.length})
                  </h1>
                  <p className="text-sm font-semibold text-[#6B1B2A] mt-1">
                    قائمة العملاء المجمّعة تلقائياً من الطلبات
                  </p>
                </div>

                {/* Phone customer cards */}
                <div className="space-y-3 md:hidden">
                  {customers.map((c) => {
                    const digits = c.whatsapp.replace(/\D/g, "");
                    const wa = digits.startsWith("0") ? `2${digits}` : digits;
                    return (
                      <div key={c.key} onClick={() => setSelectedCustomerKey(c.key)} className="admin-card p-4 space-y-3 cursor-pointer active:bg-[#FBF1D9]/60">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-extrabold text-[#1F4D2B]">{c.fullName}</span>
                          <span className="font-extrabold text-[#6B1B2A] tabular-nums">{c.totalSpent.toLocaleString("en-US")} ج.م</span>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[13px] font-semibold text-[#6B1B2A]">
                          <span dir="ltr" className="tabular-nums">{c.whatsapp}</span>
                          <span className="text-[#1F4D2B]">{c.governorate}</span>
                        </div>
                        <div className="flex items-center gap-2 pt-1 border-t border-[#E6D5AD]/70">
                          <span className="flex-1 text-sm font-bold text-[#1F4D2B]">الطلبات: <span className="tabular-nums">{c.ordersCount}</span></span>
                          <a href={`https://wa.me/${wa}`} onClick={(e) => e.stopPropagation()} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#1F4D2B] text-[#FBF1D9] text-sm font-bold">
                            <WhatsAppIcon className="w-[18px] h-[18px]" />
                            <span>واتساب</span>
                          </a>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="admin-card overflow-hidden hidden md:block">
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[760px] table-fixed text-sm">
                      <colgroup>
                        <col className="w-[22%]" />
                        <col className="w-[20%]" />
                        <col className="w-[16%]" />
                        <col className="w-[12%]" />
                        <col className="w-[18%]" />
                        <col className="w-[12%]" />
                      </colgroup>
                      <thead className="bg-[#FBF1D9] text-[#6B1B2A] text-xs sm:text-sm">
                        <tr>
                          <th className="py-3.5 px-4 text-center align-middle font-bold">العميل</th>
                          <th className="py-3.5 px-4 text-center align-middle font-bold">الواتساب</th>
                          <th className="py-3.5 px-4 text-center align-middle font-bold">المحافظة</th>
                          <th className="py-3.5 px-4 text-center align-middle font-bold">الطلبات</th>
                          <th className="py-3.5 px-4 text-center align-middle font-bold">إجمالي المشتريات</th>
                          <th className="py-3.5 px-4 text-center align-middle font-bold">تواصل</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E6D5AD]">
                        {customers.map((c) => {
                          const digits = c.whatsapp.replace(/\D/g, "");
                          const wa = digits.startsWith("0") ? `2${digits}` : digits;
                          return (
                            <tr key={c.key} onClick={() => setSelectedCustomerKey(c.key)} className="hover:bg-[#FBF1D9]/50 cursor-pointer" title="اضغط لعرض تفاصيل العميل">
                              <td className="py-3.5 px-4 text-center align-middle font-bold text-[#1F4D2B]">
                                {c.fullName}
                              </td>
                              <td
                                className="py-3.5 px-4 text-center align-middle whitespace-nowrap text-sm font-semibold text-[#6B1B2A]"
                                dir="ltr"
                              >
                                {c.whatsapp}
                              </td>
                              <td className="py-3.5 px-4 text-center align-middle whitespace-nowrap text-sm font-semibold text-[#1F4D2B]">
                                {c.governorate}
                              </td>
                              <td className="py-3.5 px-4 text-center align-middle font-bold tabular-nums">
                                {c.ordersCount}
                              </td>
                              <td className="py-3.5 px-4 text-center align-middle whitespace-nowrap font-bold text-[#6B1B2A] tabular-nums">
                                {c.totalSpent.toLocaleString("en-US")} ج.م
                              </td>
                              <td className="py-3.5 px-4 text-center align-middle">
                                <a
                                  href={`https://wa.me/${wa}`}
                                  onClick={(e) => e.stopPropagation()}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1F4D2B] text-[#FBF1D9] text-xs font-bold hover:bg-[#B87A14]"
                                >
                                  <WhatsAppIcon className="w-4 h-4" />
                                  <span>واتساب</span>
                                </a>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* ==================== HARVEST ==================== */}
            {section === "harvest" && (
              <div className="space-y-5">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h1 className="text-[20px] sm:text-3xl font-bold text-[#1F4D2B]">
                      سجل الحصاد
                    </h1>
                    <p className="text-sm font-semibold text-[#6B1B2A] mt-1">
                      متابعة دفعات الفرز والمناحل الموسمية لعسل جاد
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setHarvestFormOpen((v) => !v)}
                    className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#B87A14] text-white text-sm font-bold"
                  >
                    <Plus className="w-4 h-4" />
                    <span className="whitespace-nowrap">دفعة جديدة</span>
                  </button>
                </div>

                {harvestFormOpen && (
                  <form
                    onSubmit={handleAddHarvest}
                    className="admin-card p-4 sm:p-5 grid sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end [&_input]:text-base sm:[&_input]:text-xs [&_input]:py-2.5"
                  >
                    <div>
                      <label className="block text-xs font-bold mb-1">كود الدفعة</label>
                      <input
                        value={newHarvest.batchCode}
                        onChange={(e) =>
                          setNewHarvest({ ...newHarvest, batchCode: e.target.value })
                        }
                        placeholder="BATCH-2026-04"
                        className="w-full px-3 py-2 rounded-xl border border-[#E6D5AD] text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold mb-1">المنحل</label>
                      <input
                        value={newHarvest.apiaryName}
                        onChange={(e) =>
                          setNewHarvest({ ...newHarvest, apiaryName: e.target.value })
                        }
                        className="w-full px-3 py-2 rounded-xl border border-[#E6D5AD] text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold mb-1">نوع العسل</label>
                      <input
                        value={newHarvest.honeyType}
                        onChange={(e) =>
                          setNewHarvest({ ...newHarvest, honeyType: e.target.value })
                        }
                        className="w-full px-3 py-2 rounded-xl border border-[#E6D5AD] text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold mb-1">الكمية (كجم)</label>
                      <input
                        type="number"
                        value={newHarvest.quantityKg}
                        onChange={(e) =>
                          setNewHarvest({ ...newHarvest, quantityKg: e.target.value })
                        }
                        className="w-full px-3 py-2 rounded-xl border border-[#E6D5AD] text-xs"
                      />
                    </div>
                    <button
                      type="submit"
                      className="px-4 py-2 rounded-xl bg-[#1F4D2B] text-[#FBF1D9] text-xs font-bold"
                    >
                      حفظ الدفعة
                    </button>
                  </form>
                )}

                <div className="space-y-2.5 md:hidden">
                  {data.harvests.length === 0 && <div className="admin-card p-4 text-sm font-bold text-[#6B1B2A]">لسه مفيش دفعات حصاد متسجلة</div>}
                  {data.harvests.map((h: HarvestBatch) => (
                    <div key={h.id} className="admin-card p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[#1F4D2B]">{h.batchCode}</span>
                        <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-[#EEF5F0] text-[#1F4D2B]">{h.status}</span>
                      </div>
                      <div className="mt-1.5 text-sm font-semibold">{h.honeyType} • {h.apiaryName}</div>
                      <div className="mt-1 flex items-center justify-between">
                        <span className="font-bold text-[#6B1B2A]">{h.quantityKg} كجم</span>
                        <span className="text-xs">{h.date}</span>
                        <button type="button" onClick={() => handleDeleteHarvest(h.id)} className="text-[#6B1B2A] p-1"><Trash2 className="w-4 h-4" /></button>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="admin-card overflow-hidden hidden md:block">
                  <table className="w-full text-sm">
                    <thead className="bg-[#FBF1D9]/80 text-[#6B1B2A] text-xs">
                      <tr>
                        <th className="py-3 px-4 text-start">رقم الدفعة</th>
                        <th className="py-3 px-4 text-start">المنحل</th>
                        <th className="py-3 px-4 text-start">النوع</th>
                        <th className="py-3 px-4 text-start">الكمية</th>
                        <th className="py-3 px-4 text-start">التاريخ</th>
                        <th className="py-3 px-4 text-start">الحالة</th>
                        <th className="py-3 px-4 text-start">حذف</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E6D5AD]/60">
                      {data.harvests.map((h: HarvestBatch) => (
                        <tr key={h.id}>
                          <td className="py-3 px-4 font-bold">{h.batchCode}</td>
                          <td className="py-3 px-4">{h.apiaryName}</td>
                          <td className="py-3 px-4">{h.honeyType}</td>
                          <td className="py-3 px-4 font-bold text-[#6B1B2A]">
                            {h.quantityKg} كجم
                          </td>
                          <td className="py-3 px-4 text-xs">{h.date}</td>
                          <td className="py-3 px-4">
                            <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-[#EEF5F0] text-[#1F4D2B]">
                              {h.status}
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            <button
                              type="button"
                              onClick={() => handleDeleteHarvest(h.id)}
                              className="text-[#6B1B2A] hover:text-black"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* ==================== REPORTS ==================== */}
            {section === "reports" && (
              <div className="space-y-5">
                <div className="flex items-center justify-between">
                  <div>
                    <h1 className="text-[20px] sm:text-3xl font-bold text-[#1F4D2B]">
                      التقارير
                    </h1>
                    <p className="text-sm font-semibold text-[#6B1B2A] mt-1">
                      توزيع المبيعات حسب المحافظات وحالات الطلبات
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#1F4D2B] text-[#FBF1D9] text-sm font-bold"
                  >
                    <Download className="w-4 h-4" />
                    <span className="whitespace-nowrap">تصدير</span>
                  </button>
                </div>

                <div className="grid md:grid-cols-2 gap-5">
                  <div className="admin-card p-4 sm:p-6 space-y-3.5">
                    <h2 className="font-bold text-base sm:text-lg text-[#1F4D2B]">
                      المبيعات حسب المحافظة
                    </h2>
                    {Object.entries(
                      data.orders.reduce<Record<string, number>>((acc, o) => {
                        acc[o.governorate || "غير محدد"] =
                          (acc[o.governorate || "غير محدد"] || 0) + o.totalEgp;
                        return acc;
                      }, {})
                    ).map(([gov, sum]) => {
                      const pct = Math.min(
                        100,
                        Math.round((sum / Math.max(1, realizedRevenue + pipelineValue)) * 100)
                      );
                      return (
                        <div key={gov} className="space-y-1.5">
                          <div className="flex justify-between text-sm font-bold">
                            <span className="text-[#1F4D2B]">{gov}</span>
                            <span className="text-[#6B1B2A]">
                              {sum.toLocaleString("en-US")} ج.م
                            </span>
                          </div>
                          <div className="h-2.5 rounded-full bg-[#F5E7C4] overflow-hidden">
                            <div
                              style={{ width: `${Math.max(8, pct)}%` }}
                              className="h-full bg-[#1F4D2B] rounded-full"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="admin-card p-4 sm:p-6 space-y-3">
                    <h2 className="font-bold text-base sm:text-lg text-[#1F4D2B]">
                      ملخص حالات الطلبات
                    </h2>
                    {ORDER_STATUSES.map((st) => {
                      const count = data.orders.filter(
                        (o) => o.status === st
                      ).length;
                      return (
                        <div
                          key={st}
                          className="flex items-center justify-between py-2.5 border-b border-[#E6D5AD] last:border-0 text-sm"
                        >
                          <span className="font-bold text-[#1F4D2B]">{st}</span>
                          <span className="font-bold px-3 py-0.5 rounded-full bg-[#FBF1D9] border border-[#D9C08B] text-[#6B1B2A] tabular-nums">
                            {count}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* ==================== CONTACT SETTINGS ==================== */}
            {section === "settings" && (
              <div className="space-y-5 max-w-2xl">
                <div>
                  <h1 className="text-2xl sm:text-3xl font-bold text-[#1F4D2B]">
                    إعدادات المتجر
                  </h1>
                  <p className="text-sm font-semibold text-[#6B1B2A] mt-1">
                    تحكّم في تكلفة الشحن ورقم الواتساب ورابط صفحة الفيسبوك الظاهرين في المتجر
                  </p>
                </div>

                <form
                  onSubmit={handleSaveSettings}
                  className="admin-card p-5 sm:p-6 space-y-5"
                >
                  <div>
                    <label className="block text-sm font-bold text-[#1F4D2B] mb-1.5">
                      رقم الواتساب (اختياري)
                    </label>
                    <input
                      type="text"
                      value={settingsForm.whatsappNumber}
                      onChange={(e) =>
                        setSettingsForm((prev) => ({
                          ...prev,
                          whatsappNumber: e.target.value.replace(/[^0-9+]/g, "").slice(0, 14),
                        }))
                      }
                      dir="ltr"
                      inputMode="tel"
                      autoComplete="tel"
                      placeholder="مثال: 01012345678 أو 201012345678"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#D9C08B] bg-white text-sm text-[#1F4D2B] focus:outline-none focus:border-[#1F4D2B]"
                    />
                    <p className="hidden sm:block text-xs font-medium text-[#6B1B2A] mt-1.5">
                      اكتب رقم مصر المحلي مثل{" "}
                      <span dir="ltr" className="font-bold">
                        01012345678
                      </span>{" "}
                      أو الدولي مثل{" "}
                      <span dir="ltr" className="font-bold">
                        2010xxxxxxxx
                      </span>{" "}
                      وسيتم تحويله تلقائيًا لزر واتساب صحيح.
                    </p>
                  </div>

                  <div>
                    <label className="block text-sm font-bold text-[#1F4D2B] mb-1.5">
                      رابط صفحة الفيسبوك (لماسنجر)
                    </label>
                    <input
                      type="url"
                      value={settingsForm.facebookUrl}
                      onChange={(e) =>
                        setSettingsForm((prev) => ({
                          ...prev,
                          facebookUrl: e.target.value,
                        }))
                      }
                      dir="ltr"
                      placeholder="https://www.facebook.com/share/1A68JDmeHz/"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#D9C08B] bg-white text-sm text-[#1F4D2B] focus:outline-none focus:border-[#1F4D2B]"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-bold text-[#1F4D2B] mb-1.5">
                      تكلفة الشحن (ج.م)
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="100000"
                      step="1"
                      value={settingsForm.shippingFeeEgp}
                      onChange={(e) =>
                        setSettingsForm((prev) => ({
                          ...prev,
                          shippingFeeEgp: e.target.value,
                        }))
                      }
                      dir="ltr"
                      inputMode="decimal"
                      placeholder="0"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#D9C08B] bg-white text-sm text-[#1F4D2B] focus:outline-none focus:border-[#1F4D2B]"
                    />
                    <p className="text-xs font-semibold text-[#6B1B2A] mt-1.5">
                      اكتب 0 لو الشحن مجاني. أي رقم أكبر من صفر هيظهر للعميل ويتضاف على إجمالي الطلب.
                    </p>
                  </div>

                  {settingsMessage && (
                    <div
                      className={`px-4 py-3 rounded-xl text-xs sm:text-sm font-bold border ${
                        settingsMessage.type === "ok"
                          ? "bg-[#EEF5F0] text-[#1F4D2B] border-[#1F4D2B]/30"
                          : "bg-[#FDF0F2] text-[#6B1B2A] border-[#6B1B2A]/30"
                      }`}
                    >
                      {settingsMessage.text}
                    </div>
                  )}

                  <div className="flex items-center justify-end">
                    <button
                      type="submit"
                      disabled={savingSettings}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 sm:py-2.5 rounded-xl bg-[#1F4D2B] hover:bg-[#6B1B2A] text-[#FBF1D9] text-sm font-bold transition-colors shadow-sm"
                    >
                      <Save className="w-4 h-4" />
                      <span>
                        {savingSettings ? "جاري الحفظ..." : "حفظ إعدادات المتجر"}
                      </span>
                    </button>
                  </div>
                </form>
              </div>
            )}

            {loading && data.products.length === 0 && (
              <div className="admin-card p-10 text-center text-sm text-[#6B1B2A]">
                جاري تحميل بيانات لوحة التحكم...
              </div>
            )}
          </main>
        </div>
      </div>

      {/* Footer matching mockup */}
      <footer className="border-t border-[#D9C08B] py-4 px-4 sm:px-8 text-xs sm:text-sm font-semibold text-[#6B1B2A]">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>عسل جاد • لوحة التحكم • Gad Honey Admin</span>
          <div className="flex items-center gap-4">
            <a
              href={`${STOREFRONT_URL}tietosuojaseloste`}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-[#1F4D2B]"
            >
              السياسات
            </a>
            <a
              href={STOREFRONT_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-[#1F4D2B]"
            >
              المتجر
            </a>
          </div>
        </div>
      </footer>

      {/* Mobile floating dropdown, matching the storefront phone menu */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div
            className="admin-menu-dropdown absolute right-3 top-[72px] w-[min(240px,calc(100vw-24px))] max-h-[calc(100dvh-88px)] overflow-y-auto rounded-3xl bg-white p-2 shadow-[0_18px_45px_rgba(31,77,43,0.22)] border border-[#E6D5AD]"
            onClick={(e) => e.stopPropagation()}
          >
            {renderSidebarContent(true)}
          </div>
        </div>
      )}

      {/* Add/Edit Product Modal */}
      <ProductModal
        open={productModalOpen}
        editingProduct={editingProduct}
        apiBase={API_BASE}
        authToken={authToken}
        onUnauthorized={clearAdminSession}
        onClose={() => {
          setProductModalOpen(false);
          setEditingProduct(null);
        }}
        onSave={handleSaveProduct}
      />


      {/* Customer Details Modal */}
      {selectedCustomerKey && (() => {
        const cust = customers.find((c) => c.key === selectedCustomerKey);
        if (!cust) return null;
        const custOrders = data.orders.filter((o) => (o.whatsapp || o.fullName) === cust.key);
        const bought = new Map<string, number>();
        for (const o of custOrders) for (const it of o.items) bought.set(it.name, (bought.get(it.name) || 0) + it.quantity);
        const boughtList = Array.from(bought.entries()).sort((a, b) => b[1] - a[1]);
        const digits = cust.whatsapp.replace(/\D/g, "");
        const wa = digits.startsWith("0") ? `2${digits}` : digits;
        return (
          <div className="fixed inset-0 z-[90] bg-black/45 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={() => setSelectedCustomerKey(null)}>
            <div className="customer-detail-modal w-full sm:max-w-lg max-h-[88dvh] overflow-y-auto bg-[#FFFDF7] rounded-t-3xl sm:rounded-3xl border border-[#E6D5AD] shadow-2xl" onClick={(e) => e.stopPropagation()}>
              <div className="sticky top-0 bg-[#FFFDF7] px-5 pt-5 pb-3 border-b border-[#E6D5AD]/70 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-lg font-extrabold text-[#1F4D2B] truncate">{cust.fullName}</h2>
                  <p className="text-[13px] font-semibold text-[#6B1B2A] mt-0.5">
                    <span dir="ltr" className="tabular-nums">{cust.whatsapp}</span> · {cust.governorate}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <a href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#1F4D2B] text-[#FBF1D9] text-[13px] font-bold">
                    <WhatsAppIcon className="w-4 h-4" /> واتساب
                  </a>
                  <button type="button" onClick={() => setSelectedCustomerKey(null)} aria-label="إغلاق" className="w-9 h-9 rounded-xl border border-[#E6D5AD] text-[#6B1B2A] flex items-center justify-center"><X className="w-4 h-4" /></button>
                </div>
              </div>
              <div className="px-5 py-4 space-y-4">
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-2xl bg-[#FBF1D9] py-2.5 px-1"><p className="text-base font-extrabold text-[#1F4D2B] tabular-nums">{cust.ordersCount}</p><p className="text-[11px] font-bold text-[#6B1B2A]">طلب</p></div>
                  <div className="rounded-2xl bg-[#FBF1D9] py-2.5 px-1"><p className="text-base font-extrabold text-[#1F4D2B] tabular-nums">{cust.totalSpent.toLocaleString("en-US")} ج.م</p><p className="text-[11px] font-bold text-[#6B1B2A]">مشتريات مستلمة</p></div>
                  <div className="rounded-2xl bg-[#FBF1D9] py-2.5 px-1"><p className="text-base font-extrabold text-[#1F4D2B] tabular-nums">{boughtList.reduce((n, [, q]) => n + q, 0)}</p><p className="text-[11px] font-bold text-[#6B1B2A]">قطعة اشتراها</p></div>
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-[#1F4D2B] mb-2">اشترى إيه</h3>
                  <div className="flex flex-wrap gap-1.5">
                    {boughtList.map(([name, qty]) => (
                      <span key={name} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border border-[#E6D5AD] bg-white text-[13px] font-bold text-[#1F4D2B]">{name} <span className="text-[#B87A14] tabular-nums">×{qty}</span></span>
                    ))}
                  </div>
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-[#1F4D2B] mb-2">طلباته</h3>
                  <div className="divide-y divide-[#E6D5AD]/70 rounded-2xl border border-[#E6D5AD]/70 overflow-hidden">
                    {custOrders.map((o) => (
                      <button key={o.id} type="button" onClick={() => { setSelectedCustomerKey(null); setSelectedOrder(o); }} className="w-full flex items-center justify-between gap-2 px-3.5 py-3 bg-white hover:bg-[#FBF1D9]/60 text-start">
                        <span className="min-w-0">
                          <span className="block text-[13px] font-extrabold text-[#1F4D2B] tabular-nums" dir="ltr">{o.orderNumber}</span>
                          <span className="block text-xs font-semibold text-[#6B1B2A] truncate">{o.items.map((it) => `${it.name} ×${it.quantity}`).join("، ")}</span>
                        </span>
                        <span className="shrink-0 text-end">
                          <span className="block text-[13px] font-extrabold text-[#6B1B2A] tabular-nums">{o.totalEgp.toLocaleString("en-US")} ج.م</span>
                          <span className="block text-[11px] font-bold text-[#B87A14]">{o.status}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Order Details Modal */}
      <OrderDetailModal
        order={selectedOrder}
        onClose={() => setSelectedOrder(null)}
        onUpdateStatus={handleUpdateOrderStatus}
        onDelete={handleDeleteOrder}
      />

      {/* Confirmation / Error Toast Popup */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 left-1/2 -translate-x-1/2 z-[100] w-[calc(100%-2rem)] max-w-md rounded-2xl border-2 px-4 py-3.5 shadow-2xl flex items-center gap-3 transition-all ${
            toast.type === "success"
              ? "bg-[#1F4D2B] border-[#E8A317] text-[#FBF1D9]"
              : "bg-[#6B1B2A] border-[#E8A317]/70 text-[#FFFDF7]"
          }`}
        >
          {toast.type === "success" ? (
            <CheckCircle2 className="w-5 h-5 text-[#E8A317] shrink-0" />
          ) : (
            <AlertCircle className="w-5 h-5 text-[#FBF1D9] shrink-0" />
          )}
          <span className="text-sm font-bold flex-1 leading-snug">{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="إغلاق الإشعار"
            className="p-1 rounded-lg hover:bg-white/15 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
