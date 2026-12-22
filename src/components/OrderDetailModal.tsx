import { useEffect, useState } from "react";
import { X, MessageCircle, MapPin, Trash2, Clock, UserRound, PackageCheck } from "lucide-react";
import { Order, OrderStatus, ORDER_STATUS_TRANSITIONS } from "../types";

interface OrderDetailModalProps {
  order: Order | null;
  onClose: () => void;
  onUpdateStatus: (orderId: string, status: OrderStatus, note?: string) => Promise<void>;
  onDelete: (orderId: string) => Promise<void>;
}

export default function OrderDetailModal({
  order,
  onClose,
  onUpdateStatus,
  onDelete,
}: OrderDetailModalProps) {
  const [statusNote, setStatusNote] = useState("");
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [selectedStatus, setSelectedStatus] = useState<OrderStatus>("طلب جديد");

  useEffect(() => {
    if (order) {
      setSelectedStatus(order.status);
      setStatusNote("");
    }
  }, [order?.id, order?.status]);

  if (!order) return null;

  const waDigits = order.whatsapp.replace(/\D/g, "");
  const waNumber = waDigits.startsWith("0") ? `2${waDigits}` : waDigits;

  const statusHistory =
    Array.isArray(order.statusHistory) && order.statusHistory.length > 0
      ? order.statusHistory
      : [
          {
            previousStatus: null,
            newStatus: order.status,
            timestamp: order.createdAt,
            note: "سجل افتراضي لطلب مُنشأ قبل تفعيل تاريخ الحالات",
          },
        ];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="order-detail-modal bg-[#FFFDF7] border-2 border-[#E8A317]/60 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between px-6 py-4 border-b border-[#E6D5AD] bg-[#FFFDF7]/95 backdrop-blur">
          <div>
            <p className="text-xs font-bold tracking-wide text-[#6B1B2A]">تفاصيل الطلب</p>
            <h2 className="mt-0.5 text-xl font-bold text-[#1F4D2B]" dir="ltr">
              {order.orderNumber}
            </h2>
            <p className="text-xs text-[#6B1B2A]/80 mt-1">
              {new Date(order.createdAt).toLocaleString("ar-EG")} • {order.paymentMethod}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg border border-[#E6D5AD] flex items-center justify-center text-[#6B1B2A] hover:bg-[#FBF1D9]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* Customer Info */}
          <section className="rounded-2xl border border-[#E6D5AD] bg-[#FBF1D9]/55 overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[#E6D5AD]/80">
              <div className="flex items-center gap-2 text-[#1F4D2B]">
                <UserRound className="w-4 h-4" />
                <span className="font-bold text-sm">بيانات العميل</span>
              </div>
              <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-[#1F4D2B] text-[#FBF1D9]">
                {order.governorate}
              </span>
            </div>
            <div className="p-4 grid sm:grid-cols-2 gap-3 text-sm">
              <div>
                <p className="text-xs text-[#6B1B2A]/75 mb-0.5">الاسم</p>
                <p className="font-bold text-[#1F4D2B]">{order.fullName}</p>
              </div>
              <div>
                <p className="text-xs text-[#6B1B2A]/75 mb-0.5">واتساب</p>
                <p dir="ltr" className="font-bold text-[#1F4D2B] text-right sm:text-left">{order.whatsapp}</p>
              </div>
              {order.altPhone && (
                <div>
                  <p className="text-xs text-[#6B1B2A]/75 mb-0.5">هاتف بديل</p>
                  <p dir="ltr" className="font-semibold text-[#1F4D2B] text-right sm:text-left">{order.altPhone}</p>
                </div>
              )}
              <div className="sm:col-span-2 flex items-start gap-2 pt-1 border-t border-[#E6D5AD]/65">
                <MapPin className="w-4 h-4 text-[#6B1B2A] mt-0.5 shrink-0" />
                <div>
                  <p className="text-xs text-[#6B1B2A]/75 mb-0.5">العنوان</p>
                  <p className="font-medium text-[#1F4D2B]">{order.address}</p>
                </div>
              </div>
            </div>
          </section>

          {/* Items */}
          <section>
            <h3 className="text-sm font-bold text-[#1F4D2B] mb-2 flex items-center gap-2">
              <PackageCheck className="w-4 h-4 text-[#6B1B2A]" /> المنتجات المطلوبة
            </h3>
            <div className="border border-[#E6D5AD] rounded-2xl divide-y divide-[#E6D5AD]/70 bg-white overflow-hidden">
              {order.items.map((item, idx) => (
                <div
                  key={`${item.id}-${idx}`}
                  className="px-4 py-3 flex items-center justify-between gap-4 text-sm"
                >
                  <div>
                    <p className="font-semibold text-[#1F4D2B]">{item.name}</p>
                    <p className="text-xs text-[#6B1B2A]/75 mt-0.5">
                      {item.quantity} × {item.priceEgp.toLocaleString("en-US")} ج.م
                    </p>
                  </div>
                  <span className="font-bold text-[#6B1B2A] shrink-0">
                    {(item.priceEgp * item.quantity).toLocaleString("en-US")} ج.م
                  </span>
                </div>
              ))}
              <div className="px-4 py-2.5 bg-[#FFF7E5] flex items-center justify-between gap-4 text-sm">
                <span className="font-bold text-[#1F4D2B]">تكلفة الشحن</span>
                <span className="font-bold text-[#6B1B2A] shrink-0">
                  {(order.shippingFeeEgp ?? 0) === 0
                    ? "مجاني"
                    : `${(order.shippingFeeEgp ?? 0).toLocaleString("en-US")} ج.م`}
                </span>
              </div>
              <div className="px-4 py-3.5 bg-[#1F4D2B] flex items-center justify-between gap-4">
                <span className="font-bold text-sm text-[#FFF7E5]">إجمالي الدفع عند الاستلام</span>
                <span className="font-bold text-xl text-[#F2B51D] shrink-0">
                  {order.totalEgp.toLocaleString("en-US")} ج.م
                </span>
              </div>
            </div>
          </section>

          {/* Status & Actions */}
          <section className="rounded-2xl border border-[#E6D5AD] p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div className="flex-1">
                <label className="block text-xs font-bold text-[#1F4D2B] mb-1.5">حالة الطلب</label>
                <select
                  value={selectedStatus}
                  disabled={updatingStatus}
                  onChange={(e) => setSelectedStatus(e.target.value as OrderStatus)}
                  className="w-full sm:w-auto px-3 py-2.5 rounded-xl border border-[#E6D5AD] bg-white text-sm font-bold text-[#1F4D2B] focus:outline-none focus:border-[#1F4D2B]"
                >
                  {[order.status, ...(ORDER_STATUS_TRANSITIONS[order.status] || [])].map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {waNumber && (
                  <a
                    href={`https://wa.me/${waNumber}?text=${encodeURIComponent(
                      `مرحباً ${order.fullName}، بخصوص طلبك رقم ${order.orderNumber} من عسل جاد (Gad Honey) بقيمة ${order.totalEgp} ج.م`
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#1F4D2B] hover:bg-[#15361E] text-[#FBF1D9] text-xs font-bold"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>واتساب العميل</span>
                  </a>
                )}
              </div>
            </div>

            <input
              type="text"
              value={statusNote}
              onChange={(e) => setStatusNote(e.target.value)}
              placeholder="ملاحظة اختيارية للتحديث (مثال: تم التأكيد هاتفياً)"
              className="w-full px-3 py-2.5 rounded-xl border border-[#E6D5AD] bg-white text-sm text-[#1F4D2B] focus:outline-none focus:border-[#1F4D2B]"
            />
            {selectedStatus !== order.status && ["ملغي", "مرتجع"].includes(selectedStatus) && (
              <p className="text-xs font-bold text-[#6B1B2A] bg-[#FDF0F2] border border-[#6B1B2A]/25 rounded-lg px-3 py-2">
                سيتم إرجاع كمية المنتجات في هذا الطلب إلى المخزون تلقائياً عند الحفظ.
              </p>
            )}
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                disabled={updatingStatus || selectedStatus === order.status}
                onClick={async () => {
                  setUpdatingStatus(true);
                  try {
                    await onUpdateStatus(order.id, selectedStatus, statusNote.trim() || undefined);
                    setStatusNote("");
                  } finally {
                    setUpdatingStatus(false);
                  }
                }}
                className="px-4 py-2.5 rounded-xl bg-[#E8A317] hover:bg-[#D4910E] disabled:opacity-45 disabled:cursor-not-allowed text-[#1F4D2B] text-sm font-bold transition-colors"
              >
                {updatingStatus ? "جارٍ التحديث..." : "حفظ الحالة"}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (confirm(`هل أنت متأكد من حذف الطلب ${order.orderNumber}؟`)) {
                    onDelete(order.id);
                    onClose();
                  }
                }}
                className="inline-flex items-center gap-1.5 px-2 py-2 text-[#6B1B2A]/80 hover:text-[#6B1B2A] text-xs font-bold"
              >
                <Trash2 className="w-3.5 h-3.5" /> حذف الطلب
              </button>
            </div>
          </section>

          {/* Order Status History */}
          <details className="group pt-2 border-t border-[#E6D5AD]">
            <summary className="cursor-pointer list-none text-sm font-bold text-[#1F4D2B] flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
                سجل تغيّر الحالة
              </span>
              <span className="text-xs font-medium text-[#6B1B2A]/75">{statusHistory.length} تحديثات</span>
            </summary>
            <div className="space-y-2 max-h-52 overflow-y-auto pe-1 mt-3">
              {statusHistory.map((h, i) => (
                <div
                  key={`${h.timestamp}-${i}`}
                  className="text-xs bg-[#FBF1D9]/55 border border-[#E6D5AD] rounded-xl px-3 py-2.5 flex flex-col gap-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#1F4D2B]">
                      {h.previousStatus ? `${h.previousStatus} ← ` : ""}
                      {h.newStatus}
                    </span>
                    <span className="text-[11px] text-[#6B1B2A]/80 tabular-nums">
                      {new Date(h.timestamp).toLocaleString("ar-EG")}
                    </span>
                  </div>
                  {h.note && <p className="text-[11px] text-[#6B1B2A]">{h.note}</p>}
                </div>
              ))}
            </div>
          </details>
        </div>
      </div>
    </div>
  );
}
