import { Order } from "./types";

export function buildOrderWhatsappMessage(order: Order): string {
  const shipping =
    (order.shippingFeeEgp ?? 0) === 0
      ? "مجاني"
      : `${(order.shippingFeeEgp ?? 0).toLocaleString("en-US")} ج.م`;
  return [
    `أهلاً ${order.fullName}، معاك عسل جاد.`,
    `حابين نأكد طلبك رقم *${order.orderNumber}*:`,
    ...order.items.map(
      (item) =>
        `• ${item.name} × ${item.quantity} — ${(item.priceEgp * item.quantity).toLocaleString("en-US")} ج.م`
    ),
    `الشحن: ${shipping}`,
    `*الإجمالي عند الاستلام: ${order.totalEgp.toLocaleString("en-US")} ج.م*`,
    `العنوان: ${order.governorate} — ${order.address}`,
    "تابع طلبك من هنا: https://gadhoneycom.tech/track-order",
    "لو البيانات صح رد بالتأكيد، ولو في تعديل قولنا.",
  ].join("\n");
}

export function buildOrderWhatsappUrl(order: Order): string {
  const digits = order.whatsapp.replace(/\D/g, "");
  const number = digits.startsWith("0") ? `2${digits}` : digits;
  if (!number) return "";
  return `https://wa.me/${number}?text=${encodeURIComponent(buildOrderWhatsappMessage(order))}`;
}
