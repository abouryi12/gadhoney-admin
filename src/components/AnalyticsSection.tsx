import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Eye,
  Filter,
  Globe,
  MessageSquare,
  Package,
  RefreshCw,
  Search,
  ShoppingCart,
  Star,
  Trash2,
  TrendingUp,
  Truck,
  Upload,
  Users,
} from "lucide-react";
import {
  AnalyticsFunnel,
  AnalyticsProductMetric,
  AnalyticsSummary,
  AnalyticsTraffic,
  FeedbackSummary,
} from "../types";
import {
  adminFetch,
  IMAGE_UPLOAD_ACCEPT,
  isAllowedImageReference,
  normalizeAllowedImageReference,
  readValidatedImageAsDataUrl,
} from "../security";

interface AnalyticsSectionProps {
  apiBase: string;
  token: string;
  onUnauthorized: () => void;
  onFeedbackChanged?: () => void;
}

const CATEGORY_LABELS: Record<string, { ar: string; en: string }> = {
  "Product quality": { ar: "جودة المنتج", en: "Product quality" },
  "Website experience": { ar: "تجربة الموقع", en: "Website experience" },
  "Delivery experience": { ar: "تجربة التوصيل", en: "Delivery experience" },
  "Customer service": { ar: "خدمة العملاء", en: "Customer service" },
  Other: { ar: "أخرى", en: "Other" },
};

const ABANDON_POINT_LABELS: Record<string, { ar: string; en: string }> = {
  page_load_before_form: { ar: "قبل التفاعل مع النموذج", en: "Before interacting with form" },
  fullName: { ar: "حقل الاسم بالكامل", en: "Full name field" },
  whatsapp: { ar: "حقل رقم الواتساب", en: "WhatsApp field" },
  altPhone: { ar: "حقل الهاتف البديل", en: "Alt phone field" },
  governorate: { ar: "اختيار المحافظة", en: "Governorate dropdown" },
  address: { ar: "حقل العنوان بالكامل", en: "Full address field" },
};

export default function AnalyticsSection({
  apiBase,
  token,
  onUnauthorized,
  onFeedbackChanged,
}: AnalyticsSectionProps) {
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [lang, setLang] = useState<"ar" | "en">("ar");
  const [feedbackFilter, setFeedbackFilter] = useState<"all" | "pending" | "reviewed">("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [funnel, setFunnel] = useState<AnalyticsFunnel | null>(null);
  const [products, setProducts] = useState<AnalyticsProductMetric[]>([]);
  const [traffic, setTraffic] = useState<AnalyticsTraffic | null>(null);
  const [feedback, setFeedback] = useState<FeedbackSummary | null>(null);
  const [updatingFeedbackId, setUpdatingFeedbackId] = useState<string | null>(null);
  const [profileEditor, setProfileEditor] = useState<{ id: string; displayName: string; profileImage: string } | null>(null);
  const [uploadingProfileImage, setUploadingProfileImage] = useState(false);

  const isAr = lang === "ar";

  const authFetch = useCallback(
    async (url: string, init?: RequestInit) => {
      const res = await adminFetch(url, token, init, onUnauthorized);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      return res.json();
    },
    [token, onUnauthorized]
  );
  const loadAll = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [sumData, funData, prodData, trafData, fbData] = await Promise.all([
        authFetch(`${apiBase}/analytics/summary?days=${days}`),
        authFetch(`${apiBase}/analytics/funnel?days=${days}`),
        authFetch(`${apiBase}/analytics/products?days=${days}`),
        authFetch(`${apiBase}/analytics/traffic?days=${days}`),
        authFetch(`${apiBase}/feedback?days=${days}&status=${feedbackFilter}`),
      ]);
      setSummary(sumData);
      setFunnel(funData);
      setProducts(Array.isArray(prodData?.items) ? prodData.items : []);
      setTraffic(trafData);
      setFeedback(fbData);
    } catch (err) {
      if ((err as Error)?.name !== "AdminAuthError") {
        setError(
          isAr
            ? "تعذر تحميل بيانات التحليلات من السيرفر"
            : "Failed to load analytics data from the server"
        );
      }
    } finally {
      setLoading(false);
    }
  }, [apiBase, authFetch, days, feedbackFilter, isAr]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleToggleFeedbackReviewed = async (id: string, nextReviewed: boolean) => {
    setUpdatingFeedbackId(id);
    try {
      await authFetch(`${apiBase}/feedback/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reviewed: nextReviewed }),
      });
      await loadAll();
      onFeedbackChanged?.();
    } finally {
      setUpdatingFeedbackId(null);
    }
  };

  const handleDeleteFeedback = async (id: string) => {
    if (!confirm(isAr ? "هل تريد حذف هذا التقييم نهائياً؟" : "Delete this feedback permanently?")) {
      return;
    }
    setUpdatingFeedbackId(id);
    try {
      await authFetch(`${apiBase}/feedback/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      await loadAll();
      onFeedbackChanged?.();
    } finally {
      setUpdatingFeedbackId(null);
    }
  };

  const saveFeedbackProfile = async () => {
    if (!profileEditor) return;
    const normalizedProfileImage = profileEditor.profileImage.trim()
      ? normalizeAllowedImageReference(profileEditor.profileImage, apiBase)
      : "";
    if (profileEditor.profileImage.trim() && !normalizedProfileImage) {
      setError(
        isAr
          ? "رابط صورة البروفايل غير مسموح. ارفع الصورة أو استخدم مسار /uploads/."
          : "Profile image URL is not allowed. Upload it or use an /uploads/ path."
      );
      return;
    }
    setUpdatingFeedbackId(profileEditor.id);
    try {
      await authFetch(`${apiBase}/feedback/${encodeURIComponent(profileEditor.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName: profileEditor.displayName,
          profileImage: normalizedProfileImage,
        }),
      });
      setProfileEditor(null);
      await loadAll();
      onFeedbackChanged?.();
    } finally {
      setUpdatingFeedbackId(null);
    }
  };

  const uploadFeedbackProfileImage = async (file: File) => {
    if (!profileEditor) return;
    setUploadingProfileImage(true);
    try {
      const dataUrl = await readValidatedImageAsDataUrl(file);
      const result = await authFetch(`${apiBase}/upload`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: file.name, dataUrl }),
      });
      if (
        typeof result?.url === "string" &&
        isAllowedImageReference(result.url, apiBase)
      ) {
        setProfileEditor((current) =>
          current ? { ...current, profileImage: result.url } : current
        );
      } else {
        setError(
          isAr
            ? "أعاد الخادم مسار صورة غير مسموح."
            : "The server returned a disallowed image path."
        );
      }
    } catch (error) {
      if ((error as Error)?.name !== "AdminAuthError") {
        setError(
          error instanceof Error
            ? error.message
            : isAr
              ? "تعذر رفع صورة البروفايل."
              : "Could not upload the profile image."
        );
      }
    } finally {
      setUploadingProfileImage(false);
    }
  };

  const maxTrafficViews = Math.max(
    1,
    ...(traffic?.daily.map((d) => Math.max(d.pageViews, d.visits)) || [1])
  );
  const maxFunnelCount = Math.max(1, ...(funnel?.steps.map((s) => s.count) || [1]));

  return (
    <div className="analytics-section space-y-6" dir={isAr ? "rtl" : "ltr"}>
      {/* Header & Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#1F4D2B]">
            {isAr ? "التحليلات وسلوك العملاء" : "Customer Behavior & COD Analytics"}
          </h1>
          <p className="text-sm font-semibold text-[#6B1B2A] mt-1">
            {isAr
              ? "بيانات حقيقية من قاعدة البيانات — الإيراد المحقَّق يشمل الطلبات المُسلَّمة فقط"
              : "Database-backed metrics — Realized revenue includes delivered orders only"}
          </p>
        </div>

        <div className="analytics-controls flex flex-wrap items-center gap-2">
          <div className="analytics-periods inline-flex rounded-xl border border-[#D9C08B] bg-[#FFFDF7] p-1">
            {([7, 30, 90] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDays(d)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                  days === d
                    ? "bg-[#1F4D2B] text-[#FBF1D9]"
                    : "text-[#6B1B2A] hover:bg-[#FBF1D9]"
                }`}
              >
                {isAr ? `آخر ${d} يوم` : `${d}d`}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setLang((l) => (l === "ar" ? "en" : "ar"))}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#D9C08B] bg-[#FFFDF7] hover:bg-[#FBF1D9] text-xs font-bold text-[#1F4D2B]"
          >
            <Globe className="w-3.5 h-3.5" />
            <span>{isAr ? "EN" : "AR"}</span>
          </button>

          <button
            type="button"
            onClick={loadAll}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1F4D2B] hover:bg-[#6B1B2A] text-[#FBF1D9] text-xs font-bold transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>{isAr ? "تحديث" : "Refresh"}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="admin-card p-5 border-[#6B1B2A] bg-[#FDF0F2] text-[#6B1B2A] flex items-center justify-between gap-3">
          <span className="text-sm font-bold">{error}</span>
          <button
            type="button"
            onClick={loadAll}
            className="px-3 py-1.5 rounded-lg bg-[#6B1B2A] text-white text-xs font-bold"
          >
            {isAr ? "إعادة المحاولة" : "Retry"}
          </button>
        </div>
      )}

      {loading && !summary ? (
        <div className="admin-card p-12 text-center text-sm font-bold text-[#6B1B2A]">
          {isAr ? "جاري تحميل التقارير التحليلية..." : "Loading analytics reports..."}
        </div>
      ) : (
        summary && (
          <>
            {/* 1. Overview & COD Revenue Rules KPIs */}
            <div className="analytics-kpi-grid grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="admin-card p-4 sm:p-5">
                <div className="flex items-center justify-between text-xs font-bold text-[#6B1B2A]">
                  <span>{isAr ? "الزوار (جلسات)" : "Visitors (Sessions)"}</span>
                  <Users className="w-4 h-4 text-[#1F4D2B]" />
                </div>
                <p className="text-2xl sm:text-3xl font-bold text-[#1F4D2B] mt-2 tabular-nums">
                  {summary.totalVisitors.toLocaleString("en-US")}
                </p>
                <p className="text-xs font-semibold text-[#6B1B2A] mt-1.5">
                  {isAr
                    ? `${summary.totalPageViews.toLocaleString("en-US")} مشاهدة صفحة`
                    : `${summary.totalPageViews.toLocaleString("en-US")} page views`}
                </p>
              </div>

              <div className="admin-card p-4 sm:p-5">
                <div className="flex items-center justify-between text-xs font-bold text-[#6B1B2A]">
                  <span>{isAr ? "مشاهدات المنتجات" : "Product Views"}</span>
                  <Eye className="w-4 h-4 text-[#E8A317]" />
                </div>
                <p className="text-2xl sm:text-3xl font-bold text-[#1F4D2B] mt-2 tabular-nums">
                  {summary.totalProductViews.toLocaleString("en-US")}
                </p>
                <p className="text-xs font-semibold text-[#6B1B2A] mt-1.5">
                  {isAr
                    ? `${summary.totalAddToCart} إضافة للسلة • ${summary.totalSearches} بحث`
                    : `${summary.totalAddToCart} add-to-cart • ${summary.totalSearches} searches`}
                </p>
              </div>

              <div className="admin-card p-4 sm:p-5 border-[#1F4D2B]/30 bg-[#EEF5F0]/55">
                <div className="flex items-center justify-between text-xs font-bold text-[#1F4D2B]">
                  <span>{isAr ? "الإيراد المحقَّق (المُسلَّم فقط)" : "Realized Revenue (Delivered)"}</span>
                  <CheckCircle2 className="w-4 h-4 text-[#1F4D2B]" />
                </div>
                <p className="text-2xl sm:text-3xl font-bold text-[#1F4D2B] mt-2 tabular-nums">
                  {summary.realizedRevenueEgp.toLocaleString("en-US")}{" "}
                  <span className="text-sm font-bold">{isAr ? "ج.م" : "EGP"}</span>
                </p>
                <p className="text-xs font-semibold text-[#1F4D2B] mt-1.5">
                  {isAr
                    ? `من ${summary.deliveredOrders} طلب مُسلَّم`
                    : `From ${summary.deliveredOrders} delivered orders`}
                </p>
              </div>

              <div className="admin-card p-4 sm:p-5">
                <div className="flex items-center justify-between text-xs font-bold text-[#6B1B2A]">
                  <span>{isAr ? "قيمة قيد التنفيذ (COD)" : "Pending COD Pipeline"}</span>
                  <Truck className="w-4 h-4 text-[#B87A14]" />
                </div>
                <p className="text-2xl sm:text-3xl font-bold text-[#6B1B2A] mt-2 tabular-nums">
                  {summary.pipelineValueEgp.toLocaleString("en-US")}{" "}
                  <span className="text-sm font-bold">{isAr ? "ج.م" : "EGP"}</span>
                </p>
                <p className="text-xs font-semibold text-[#6B1B2A] mt-1.5">
                  {isAr
                    ? `${summary.submittedOrders} مُرسَل • ${summary.confirmedOrders} مؤكد`
                    : `${summary.submittedOrders} submitted • ${summary.confirmedOrders} confirmed`}
                </p>
              </div>
            </div>

            {/* COD Operational Rates Strip */}
            <div className="analytics-kpi-grid grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="admin-card p-4">
                <p className="text-xs font-bold text-[#6B1B2A]">
                  {isAr ? "معدل نجاح التسليم" : "Delivery Success Rate"}
                </p>
                <p className="text-xl font-bold text-[#1F4D2B] mt-1 tabular-nums">
                  {summary.deliverySuccessRate}%
                </p>
                <p className="text-[11px] font-medium text-[#6B1B2A] mt-1">
                  {isAr
                    ? `المُسلَّم (${summary.deliveredOrders}) ÷ المكتمل (${summary.completedOutcomes})`
                    : `Delivered (${summary.deliveredOrders}) / Completed (${summary.completedOutcomes})`}
                </p>
              </div>

              <div className="admin-card p-4">
                <p className="text-xs font-bold text-[#6B1B2A]">
                  {isAr ? "نسبة الإلغاء والمرتجع" : "Cancellation & Return Rate"}
                </p>
                <p className="text-xl font-bold text-[#6B1B2A] mt-1 tabular-nums">
                  {summary.cancellationRate}% / {summary.returnRate}%
                </p>
                <p className="text-[11px] font-medium text-[#6B1B2A] mt-1">
                  {isAr
                    ? `${summary.cancelledOrders} ملغي • ${summary.returnedOrders} مرتجع`
                    : `${summary.cancelledOrders} cancelled • ${summary.returnedOrders} returned`}
                </p>
              </div>

              <div className="admin-card p-4">
                <p className="text-xs font-bold text-[#6B1B2A]">
                  {isAr ? "معدل التحويل (طلب / زيارة)" : "Session-to-Order Rate"}
                </p>
                <p className="text-xl font-bold text-[#1F4D2B] mt-1 tabular-nums">
                  {summary.conversionRate}%
                </p>
                <p className="text-[11px] font-medium text-[#6B1B2A] mt-1">
                  {isAr
                    ? `التسليم من الزوار: ${summary.deliveredConversionRate}%`
                    : `Delivered / Visitors: ${summary.deliveredConversionRate}%`}
                </p>
              </div>

              <div className="admin-card p-4">
                <p className="text-xs font-bold text-[#6B1B2A]">
                  {isAr ? "متوسط الطلب المُسلَّم" : "Avg. Delivered Order"}
                </p>
                <p className="text-xl font-bold text-[#1F4D2B] mt-1 tabular-nums">
                  {summary.avgDeliveredOrderEgp.toLocaleString("en-US")}{" "}
                  <span className="text-xs">{isAr ? "ج.م" : "EGP"}</span>
                </p>
                <p className="text-[11px] font-medium text-[#6B1B2A] mt-1">
                  {isAr
                    ? `آخر ${summary.days} يوم`
                    : `Last ${summary.days} days`}
                </p>
              </div>
            </div>

            {/* 2. Conversion Funnel & Traffic Trends */}
            <div className="grid lg:grid-cols-12 gap-5">
              {/* COD Funnel */}
              <div className="lg:col-span-6 admin-card p-5 sm:p-6">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h2 className="text-lg font-bold text-[#1F4D2B] flex items-center gap-2">
                      <Filter className="w-4 h-4 text-[#E8A317]" />
                      <span>{isAr ? "قمع التحويل (COD Funnel)" : "COD Conversion Funnel"}</span>
                    </h2>
                    <p className="text-xs font-semibold text-[#6B1B2A] mt-0.5">
                      {isAr
                        ? "يميز بين الطلبات المُرسلة والمؤكدة والمُسلَّمة فعلياً"
                        : "Distinguishes submitted vs. confirmed vs. delivered orders"}
                    </p>
                  </div>
                </div>

                {funnel && funnel.steps.every((s) => s.count === 0) ? (
                  <p className="py-10 text-center text-sm font-semibold text-[#6B1B2A]">
                    {isAr
                      ? "لا توجد أحداث مسجلة بعد في هذه الفترة."
                      : "No funnel events recorded yet for this period."}
                  </p>
                ) : (
                  <div className="space-y-3">
                    {funnel?.steps.map((step, idx) => {
                      const pct = Math.max(
                        step.count > 0 ? 6 : 0,
                        Math.round((step.count / maxFunnelCount) * 100)
                      );
                      const isDelivered = step.key === "delivered_orders";
                      return (
                        <div key={step.key} className="space-y-1">
                          <div className="flex items-center justify-between text-xs sm:text-sm font-bold">
                            <span className="text-[#1F4D2B]">
                              {idx + 1}. {isAr ? step.labelAr : step.labelEn}
                            </span>
                            <span className="text-[#6B1B2A] tabular-nums">
                              {step.count.toLocaleString("en-US")}
                            </span>
                          </div>
                          <div className="h-2.5 rounded-full bg-[#F5E7C4] overflow-hidden">
                            <div
                              style={{ width: `${pct}%` }}
                              className={`h-full rounded-full transition-all duration-300 ${
                                isDelivered
                                  ? "bg-[#1F4D2B]"
                                  : step.key === "submitted_orders"
                                    ? "bg-[#B87A14]"
                                    : "bg-[#6B1B2A]/85"
                              }`}
                            />
                          </div>
                        </div>
                      );
                    })}

                    <div className="pt-3 mt-2 border-t border-[#E6D5AD] flex flex-wrap gap-3 text-xs font-bold text-[#6B1B2A]">
                      <span>
                        {isAr
                          ? `هجر صفحة الدفع: ${funnel?.checkoutAbandoners ?? 0}`
                          : `Checkout Abandoned: ${funnel?.checkoutAbandoners ?? 0}`}
                      </span>
                      <span>•</span>
                      <span>
                        {isAr
                          ? `ملغي: ${funnel?.cancelledOrders ?? 0}`
                          : `Cancelled: ${funnel?.cancelledOrders ?? 0}`}
                      </span>
                      <span>•</span>
                      <span>
                        {isAr
                          ? `مرتجع: ${funnel?.returnedOrders ?? 0}`
                          : `Returned: ${funnel?.returnedOrders ?? 0}`}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* Daily Traffic Chart */}
              <div className="lg:col-span-6 admin-card p-5 sm:p-6 flex flex-col justify-between">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h2 className="text-lg font-bold text-[#1F4D2B] flex items-center gap-2">
                      <TrendingUp className="w-4 h-4 text-[#E8A317]" />
                      <span>{isAr ? "الزيارات ومشاهدات الصفحات يومياً" : "Daily Visits & Page Views"}</span>
                    </h2>
                    <p className="text-xs font-semibold text-[#6B1B2A] mt-0.5">
                      {isAr
                        ? "أخضر داكن = مشاهدات الصفحات • ذهبي = الزوار"
                        : "Dark Green = Page Views • Gold = Sessions"}
                    </p>
                  </div>
                </div>

                {!traffic || traffic.daily.every((d) => d.pageViews === 0 && d.visits === 0) ? (
                  <p className="py-12 text-center text-sm font-semibold text-[#6B1B2A]">
                    {isAr
                      ? "ابدأ بتصفح المتجر لتظهر الزيارات اليومية الحقيقية هنا."
                      : "Browse the storefront to start recording real daily traffic."}
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <div className="min-w-[420px] grid grid-cols-14 sm:flex items-end gap-1.5 h-44 pt-4">
                      {traffic.daily.slice(-14).map((day) => {
                        const pvPct = day.pageViews > 0 ? Math.max(10, Math.round((day.pageViews / maxTrafficViews) * 100)) : 2;
                        const visPct = day.visits > 0 ? Math.max(8, Math.round((day.visits / maxTrafficViews) * 100)) : 2;
                        return (
                          <div
                            key={day.date}
                            className="flex-1 flex flex-col items-center justify-end h-full gap-1"
                            title={`${day.date}: ${day.visits} visits / ${day.pageViews} views`}
                          >
                            <div className="w-full flex items-end justify-center gap-0.5 h-full">
                              <div
                                style={{ height: `${visPct}%` }}
                                className="w-2.5 bg-[#E8A317] rounded-t"
                              />
                              <div
                                style={{ height: `${pvPct}%` }}
                                className="w-2.5 bg-[#1F4D2B] rounded-t"
                              />
                            </div>
                            <span className="text-[10px] font-bold text-[#6B1B2A] tabular-nums">
                              {day.dayNumber}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Devices Summary */}
                {traffic && traffic.devices.length > 0 && (
                  <div className="pt-3 mt-4 border-t border-[#E6D5AD] flex flex-wrap gap-2">
                    {traffic.devices.map((dev) => (
                      <span
                        key={dev.deviceType}
                        className="text-xs font-bold px-3 py-1 rounded-full bg-[#FBF1D9] border border-[#D9C08B] text-[#1F4D2B]"
                      >
                        {dev.deviceType}: {dev.sessions}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* 3. Product Performance Table */}
            <div className="admin-card overflow-hidden">
              <div className="px-6 py-4 border-b border-[#E6D5AD] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-bold text-[#1F4D2B] flex items-center gap-2">
                    <Package className="w-4 h-4 text-[#E8A317]" />
                    <span>{isAr ? "أداء المنتجات والتحويل" : "Product Performance & Conversion"}</span>
                  </h2>
                  <p className="text-xs font-semibold text-[#6B1B2A] mt-0.5">
                    {isAr
                      ? "المشاهدات، الإضافة للسلة، الطلبات المُرسلة، والمُسلَّمة فعلياً"
                      : "Views, add-to-cart rate, submitted units, and delivered revenue"}
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-[#FBF1D9] text-[#6B1B2A] text-xs">
                    <tr>
                      <th className="py-3 px-4 text-start font-bold">{isAr ? "المنتج" : "Product"}</th>
                      <th className="py-3 px-4 text-start font-bold">{isAr ? "المشاهدات" : "Views"}</th>
                      <th className="py-3 px-4 text-start font-bold">{isAr ? "أضيف للسلة" : "Add to Cart"}</th>
                      <th className="py-3 px-4 text-start font-bold">{isAr ? "نسبة السلة" : "Cart Rate"}</th>
                      <th className="py-3 px-4 text-start font-bold">{isAr ? "مُرسَل" : "Submitted"}</th>
                      <th className="py-3 px-4 text-start font-bold">{isAr ? "مُسلَّم" : "Delivered"}</th>
                      <th className="py-3 px-4 text-start font-bold">{isAr ? "إيراد مُسلَّم" : "Realized Rev."}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6D5AD]">
                    {products.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-sm font-bold text-[#6B1B2A]">
                          {isAr ? "لا توجد بيانات منتجات بعد" : "No product metrics yet"}
                        </td>
                      </tr>
                    ) : (
                      products.map((p) => (
                        <tr key={p.productId} className="hover:bg-[#FBF1D9]/50">
                          <td className="py-3 px-4 font-bold text-[#1F4D2B]">
                            <div className="flex items-center gap-2">
                              <span>{isAr ? p.titleAr : p.titleEn}</span>
                              {p.highViewsLowOrders && (
                                <span
                                  title={
                                    isAr
                                      ? "مشاهدات مرتفعة مع طلبات صفرية"
                                      : "High views with zero orders"
                                  }
                                  className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#FDF0F2] text-[#6B1B2A] border border-[#6B1B2A]/30"
                                >
                                  <AlertTriangle className="w-3 h-3" />
                                  <span>{isAr ? "بحاجة لمراجعة" : "Low Conv."}</span>
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-4 tabular-nums font-bold">{p.views}</td>
                          <td className="py-3 px-4 tabular-nums font-bold">{p.addToCarts}</td>
                          <td className="py-3 px-4 tabular-nums font-bold text-[#6B1B2A]">
                            {p.viewToCartRate}%
                          </td>
                          <td className="py-3 px-4 tabular-nums">{p.submittedUnits}</td>
                          <td className="py-3 px-4 tabular-nums font-bold text-[#1F4D2B]">
                            {p.deliveredUnits}
                          </td>
                          <td className="py-3 px-4 tabular-nums font-bold text-[#1F4D2B]">
                            {p.deliveredRevenueEgp.toLocaleString("en-US")}{" "}
                            {isAr ? "ج.م" : "EGP"}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* 4. UX Insights: Top Pages, Search Activity & Checkout Abandonment */}
            <div className="grid md:grid-cols-3 gap-5">
              {/* Top Pages */}
              <div className="admin-card p-5 space-y-3">
                <h3 className="font-bold text-base text-[#1F4D2B] flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-[#E8A317]" />
                  <span>{isAr ? "الصفحات الأكثر زيارة" : "Top Visited Pages"}</span>
                </h3>
                {!traffic || traffic.topPages.length === 0 ? (
                  <p className="text-xs font-semibold text-[#6B1B2A] py-4">
                    {isAr ? "لا توجد زيارات مسجلة بعد." : "No page views recorded yet."}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {traffic.topPages.slice(0, 8).map((pg) => (
                      <div
                        key={pg.path}
                        className="flex items-center justify-between text-xs py-1.5 border-b border-[#E6D5AD]/70 last:border-0"
                      >
                        <span className="font-bold text-[#1F4D2B] truncate" dir="ltr">
                          {pg.path}
                        </span>
                        <span className="font-bold text-[#6B1B2A] tabular-nums shrink-0">
                          {pg.views} ({pg.uniqueVisitors})
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Search Terms */}
              <div className="admin-card p-5 space-y-3">
                <h3 className="font-bold text-base text-[#1F4D2B] flex items-center gap-2">
                  <Search className="w-4 h-4 text-[#E8A317]" />
                  <span>{isAr ? "عمليات البحث في المتجر" : "Storefront Searches"}</span>
                </h3>
                {!traffic || traffic.topSearches.length === 0 ? (
                  <p className="text-xs font-semibold text-[#6B1B2A] py-4">
                    {isAr ? "لا توجد عمليات بحث مسجلة بعد." : "No search queries recorded yet."}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {traffic.topSearches.slice(0, 8).map((s) => (
                      <div
                        key={s.query}
                        className="flex items-center justify-between text-xs py-1.5 border-b border-[#E6D5AD]/70 last:border-0"
                      >
                        <span className="font-bold text-[#1F4D2B] truncate">{s.query}</span>
                        <span className="font-bold text-[#6B1B2A] tabular-nums shrink-0">
                          {s.count}×
                          {s.zeroResults > 0 && (
                            <span className="ms-1 text-[10px] text-[#6B1B2A]">
                              ({isAr ? `${s.zeroResults} بلا نتائج` : `${s.zeroResults} empty`})
                            </span>
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Checkout Abandonment Points */}
              <div className="admin-card p-5 space-y-3">
                <h3 className="font-bold text-base text-[#1F4D2B] flex items-center gap-2">
                  <ShoppingCart className="w-4 h-4 text-[#E8A317]" />
                  <span>{isAr ? "نقاط هجر صفحة الدفع" : "Checkout Abandonment Points"}</span>
                </h3>
                {!traffic ||
                (traffic.abandonedCount === 0 && traffic.validationFailCount === 0) ? (
                  <p className="text-xs font-semibold text-[#6B1B2A] py-4">
                    {isAr
                      ? "لا توجد حالات هجر مسجلة في هذه الفترة."
                      : "No checkout abandonments recorded in this period."}
                  </p>
                ) : (
                  <div className="space-y-2">
                    <div className="flex justify-between text-xs font-bold text-[#6B1B2A] pb-1 border-b border-[#E6D5AD]">
                      <span>{isAr ? "إجمالي الهجر:" : "Abandoned:"} {traffic.abandonedCount}</span>
                      <span>
                        {isAr ? "أخطاء تعبئة:" : "Validation Fails:"}{" "}
                        {traffic.validationFailCount}
                      </span>
                    </div>
                    {traffic.checkoutAbandonmentPoints.map((pt) => {
                      const label = ABANDON_POINT_LABELS[pt.point] || {
                        ar: pt.point,
                        en: pt.point,
                      };
                      return (
                        <div
                          key={pt.point}
                          className="flex items-center justify-between text-xs py-1.5 border-b border-[#E6D5AD]/70 last:border-0"
                        >
                          <span className="font-bold text-[#1F4D2B]">
                            {isAr ? label.ar : label.en}
                          </span>
                          <span className="font-bold text-[#6B1B2A] tabular-nums">
                            {pt.count}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* 5. Customer Feedback Section */}
            <div className="admin-card p-5 sm:p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E6D5AD] pb-4">
                <div>
                  <h2 className="text-lg font-bold text-[#1F4D2B] flex items-center gap-2">
                    <MessageSquare className="w-4 h-4 text-[#E8A317]" />
                    <span>{isAr ? "آراء وتقييمات العملاء" : "Customer Feedback"}</span>
                  </h2>
                  <p className="text-xs font-semibold text-[#6B1B2A] mt-0.5">
                    {feedback
                      ? isAr
                        ? `متوسط التقييم: ${feedback.averageRating} / 5 (${feedback.totalCount} تقييم • ${feedback.pendingCount} بانتظار المراجعة)`
                        : `Average Rating: ${feedback.averageRating} / 5 (${feedback.totalCount} total • ${feedback.pendingCount} pending review)`
                      : ""}
                  </p>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {(["all", "pending", "reviewed"] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setFeedbackFilter(f)}
                      className={`px-3 py-1.5 rounded-full text-xs font-bold transition-colors ${
                        feedbackFilter === f
                          ? "bg-[#1F4D2B] text-[#FBF1D9]"
                          : "bg-[#FBF1D9] text-[#6B1B2A] hover:bg-[#E8A317]/30"
                      }`}
                    >
                      {f === "all"
                        ? isAr
                          ? "الكل"
                          : "All"
                        : f === "pending"
                          ? isAr
                            ? "بانتظار الموافقة"
                            : "Pending Approval"
                          : isAr
                            ? "موافق عليه (منشور)"
                            : "Approved"}
                    </button>
                  ))}
                </div>
              </div>

              {feedback && feedback.byCategory.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {feedback.byCategory.map((c) => {
                    const catLabel = CATEGORY_LABELS[c.category] || {
                      ar: c.category,
                      en: c.category,
                    };
                    return (
                      <span
                        key={c.category}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FBF1D9] border border-[#D9C08B] text-xs font-bold text-[#1F4D2B]"
                      >
                        <span>{isAr ? catLabel.ar : catLabel.en}:</span>
                        <span className="text-[#6B1B2A]">
                          {c.count} (★ {c.avgRating})
                        </span>
                      </span>
                    );
                  })}
                </div>
              )}

              {!feedback || feedback.items.length === 0 ? (
                <p className="py-8 text-center text-sm font-semibold text-[#6B1B2A]">
                  {isAr
                    ? "لا توجد تقييمات عملاء في هذه القائمة بعد."
                    : "No customer feedback submissions yet."}
                </p>
              ) : (
                <div className="divide-y divide-[#E6D5AD]">
                  {feedback.items.map((item) => {
                    const catLabel = CATEGORY_LABELS[item.category] || {
                      ar: item.category,
                      en: item.category,
                    };
                    return (
                      <div
                        key={item.id}
                        className="py-3.5 flex flex-col gap-3"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1 text-xs font-bold text-[#E8A317] bg-[#1F4D2B] px-2.5 py-0.5 rounded-full">
                              <Star className="w-3 h-3 fill-[#E8A317]" />
                              <span>{item.rating} / 5</span>
                            </span>
                            <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-[#FBF1D9] border border-[#D9C08B] text-[#6B1B2A]">
                              {isAr ? catLabel.ar : catLabel.en}
                            </span>
                            <span className="text-[11px] font-semibold text-[#6B1B2A]/80">
                              {new Date(item.createdAt).toLocaleString(
                                isAr ? "ar-EG" : "en-US"
                              )}
                            </span>
                          </div>
                          {item.comment && (
                            <p className="text-sm font-medium text-[#1F4D2B] leading-relaxed">
                              “{item.comment}”
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={updatingFeedbackId === item.id}
                            onClick={() => setProfileEditor({
                              id: item.id,
                              displayName: item.displayName || "",
                              profileImage: item.profileImage || "",
                            })}
                            className="px-3 py-1.5 rounded-xl border border-[#D9C08B] bg-[#FBF1D9] text-[#1F4D2B] text-xs font-bold hover:bg-[#E8A317]/25 transition-colors"
                          >
                            الاسم والصورة
                          </button>
                          <button
                            type="button"
                            disabled={updatingFeedbackId === item.id}
                            onClick={() =>
                              handleToggleFeedbackReviewed(item.id, !item.reviewed)
                            }
                            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-colors ${
                              item.reviewed
                                ? "bg-[#EEF5F0] text-[#1F4D2B] border-[#1F4D2B]/25 hover:bg-[#FBF1D9]"
                                : "bg-[#1F4D2B] text-[#FBF1D9] border-[#1F4D2B] hover:bg-[#6B1B2A]"
                            }`}
                          >
                            {item.reviewed
                              ? isAr
                                ? "✓ منشور بالمتجر (إلغاء)"
                                : "✓ Approved (Unpublish)"
                              : isAr
                                ? "موافقة ونشر في الآراء"
                                : "Approve & Publish"}
                          </button>
                          <button
                            type="button"
                            disabled={updatingFeedbackId === item.id}
                            onClick={() => handleDeleteFeedback(item.id)}
                            title={isAr ? "حذف التقييم" : "Delete feedback"}
                            className="p-1.5 rounded-xl border border-[#6B1B2A]/25 text-[#6B1B2A] hover:bg-[#6B1B2A] hover:text-white transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        </div>
                        {profileEditor?.id === item.id && (
                          <div className="rounded-xl border border-[#D9C08B] bg-[#FBF1D9]/60 p-3 grid gap-2">
                            <p className="text-xs font-bold text-[#1F4D2B]">بيانات العرض في المتجر</p>
                            <input
                              value={profileEditor.displayName}
                              onChange={(e) => setProfileEditor({ ...profileEditor, displayName: e.target.value })}
                              placeholder="اسم العميل الظاهر (مثال: محمد أحمد)"
                              className="w-full px-3 py-2 rounded-lg border border-[#E6D5AD] bg-white text-sm text-[#1F4D2B] focus:outline-none focus:border-[#1F4D2B]"
                            />
                            <div className="flex flex-col sm:flex-row gap-2">
                              <input
                                value={profileEditor.profileImage}
                                onChange={(e) => setProfileEditor({ ...profileEditor, profileImage: e.target.value })}
                                dir="ltr"
                                placeholder="/uploads/... أو ارفع صورة"
                                className="flex-1 px-3 py-2 rounded-lg border border-[#E6D5AD] bg-white text-sm text-[#1F4D2B] focus:outline-none focus:border-[#1F4D2B]"
                              />
                              <label className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-[#D9C08B] bg-white text-[#1F4D2B] text-xs font-bold cursor-pointer hover:bg-[#E8A317]/20">
                                <Upload className="w-3.5 h-3.5" />
                                {uploadingProfileImage ? "جارٍ الرفع..." : "رفع صورة"}
                                <input
                                  type="file"
                                  accept={IMAGE_UPLOAD_ACCEPT}
                                  disabled={uploadingProfileImage}
                                  onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    e.target.value = "";
                                    if (file) uploadFeedbackProfileImage(file);
                                  }}
                                  className="hidden"
                                />
                              </label>
                            </div>
                            <div className="flex items-center justify-end gap-2">
                              <button type="button" onClick={() => setProfileEditor(null)} className="px-3 py-1.5 text-xs font-bold text-[#6B1B2A]">إلغاء</button>
                              <button type="button" disabled={updatingFeedbackId === item.id || uploadingProfileImage} onClick={saveFeedbackProfile} className="px-3 py-1.5 rounded-lg bg-[#1F4D2B] text-[#FBF1D9] text-xs font-bold disabled:opacity-50">حفظ بيانات العرض</button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )
      )}
    </div>
  );
}
