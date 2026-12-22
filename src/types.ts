export type OrderStatus =
  | "طلب جديد"
  | "تم التأكيد"
  | "تم الشحن"
  | "تم التسليم"
  | "مرتجع"
  | "ملغي";

export const ORDER_STATUS_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  "طلب جديد": ["تم التأكيد", "تم الشحن", "تم التسليم", "ملغي"],
  "تم التأكيد": ["طلب جديد", "تم الشحن", "تم التسليم", "ملغي"],
  "تم الشحن": ["تم التسليم", "مرتجع", "ملغي"],
  "تم التسليم": ["مرتجع"],
  "مرتجع": ["طلب جديد"],
  "ملغي": ["طلب جديد"],
};

export const NEXT_ORDER_STEP: Partial<
  Record<OrderStatus, { status: OrderStatus; label: string }>
> = {
  "طلب جديد": { status: "تم التأكيد", label: "تأكيد" },
  "تم التأكيد": { status: "تم الشحن", label: "شحن" },
  "تم الشحن": { status: "تم التسليم", label: "تم التسليم" },
};

export type BenefitCategory = "daily" | "immunity" | "gifts" | "raw";

export interface Product {
  id: string;
  titleAr: string;
  titleEn: string;
  subtitleAr: string;
  subtitleEn: string;
  descAr: string;
  descEn: string;
  priceEgp: number;
  stock: number;
  maxStock: number;
  badgeAr: string;
  badgeEn: string;
  image: string;
  images?: string[];
  categories: BenefitCategory[];
  highlightsAr?: string[];
  highlightsEn?: string[];
  active?: boolean;
}

export interface OrderItem {
  id: string;
  name: string;
  quantity: number;
  priceEgp: number;
}

export interface OrderStatusHistoryEntry {
  previousStatus: OrderStatus | null;
  newStatus: OrderStatus;
  timestamp: string;
  note?: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  sessionId?: string;
  fullName: string;
  whatsapp: string;
  altPhone?: string;
  governorate: string;
  address: string;
  items: OrderItem[];
  subtotalEgp?: number;
  shippingFeeEgp?: number;
  totalEgp: number;
  paymentMethod: string;
  status: OrderStatus;
  statusHistory?: OrderStatusHistoryEntry[];
  createdAt: string;
  updatedAt?: string;
}

export interface AnalyticsSummary {
  days: number;
  cutoff: string;
  totalVisitors: number;
  totalPageViews: number;
  totalProductViews: number;
  totalAddToCart: number;
  totalRemoveFromCart: number;
  totalSearches: number;
  totalCheckoutStarted: number;
  totalCheckoutAbandoned: number;
  submittedOrders: number;
  preparingOrders: number;
  confirmedOnlyOrders: number;
  confirmedOrders: number;
  shippedInTransitOrders: number;
  shippedOrders: number;
  deliveredOrders: number;
  cancelledOrders: number;
  returnedOrders: number;
  realizedRevenueEgp: number;
  pipelineValueEgp: number;
  cancelledOrReturnedValueEgp: number;
  avgDeliveredOrderEgp: number;
  deliverySuccessRate: number;
  deliverySuccessFormula: string;
  completedOutcomes: number;
  deliveredShareOfSubmittedRate: number;
  cancellationRate: number;
  returnRate: number;
  conversionRate: number;
  deliveredConversionRate: number;
  dailySeries: {
    date: string;
    dayNumber: number;
    submittedOrders: number;
    deliveredOrders: number;
    realizedRevenueEgp: number;
    pipelineValueEgp: number;
  }[];
}

export interface AnalyticsProductMetric {
  productId: string;
  titleAr: string;
  titleEn: string;
  priceEgp: number;
  stock: number;
  views: number;
  uniqueViewers: number;
  addToCarts: number;
  removeFromCarts: number;
  submittedUnits: number;
  submittedOrders: number;
  deliveredUnits: number;
  deliveredRevenueEgp: number;
  cancelledUnits: number;
  viewToCartRate: number;
  viewToSubmittedRate: number;
  highViewsLowOrders: boolean;
}

export interface AnalyticsFunnelStep {
  key: string;
  labelAr: string;
  labelEn: string;
  count: number;
}

export interface AnalyticsFunnel {
  days: number;
  steps: AnalyticsFunnelStep[];
  checkoutAbandoners: number;
  cancelledOrders: number;
  returnedOrders: number;
  sessionSubmittedOrders: number;
}

export interface AnalyticsTraffic {
  days: number;
  daily: {
    date: string;
    dayNumber: number;
    visits: number;
    pageViews: number;
  }[];
  topPages: {
    path: string;
    views: number;
    uniqueVisitors: number;
  }[];
  devices: {
    deviceType: string;
    sessions: number;
  }[];
  topSearches: {
    query: string;
    count: number;
    zeroResults: number;
  }[];
  abandonedCount: number;
  validationFailCount: number;
  checkoutAbandonmentPoints: {
    point: string;
    count: number;
  }[];
}

export interface CustomerFeedbackItem {
  id: string;
  rating: number;
  category: string;
  comment: string;
  pagePath: string;
  reviewed: boolean;
  reviewedAt: string | null;
  adminNote: string | null;
  displayName: string;
  profileImage: string;
  createdAt: string;
}

export interface FeedbackSummary {
  days: number;
  totalCount: number;
  averageRating: number;
  pendingCount: number;
  byCategory: {
    category: string;
    count: number;
    avgRating: number;
  }[];
  items: CustomerFeedbackItem[];
}

export interface HarvestBatch {
  id: string;
  batchCode: string;
  apiaryName: string;
  honeyType: string;
  quantityKg: number;
  date: string;
  status: string;
}

export interface ActivityItem {
  id: string;
  text: string;
  timeLabel: string;
  createdAt: string;
}

export interface StoreSettings {
  whatsappNumber: string;
  facebookUrl: string;
  shippingFeeEgp: number;
}

export interface DashboardStore {
  products: Product[];
  orders: Order[];
  harvests: HarvestBatch[];
  activities: ActivityItem[];
  settings?: StoreSettings;
  pendingFeedbackCount?: number;
}
