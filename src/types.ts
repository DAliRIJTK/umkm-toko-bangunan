export type MaterialCategory =
  | "SEMEN_PEREKAT"
  | "KERAMIK_LANTAI"
  | "PASIR_BATU"
  | "BESI_PIPA"
  | "CAT_PELAPIS";

export type OrderStatus =
  | "MENUNGGU_KIRIM"
  | "SEBAGIAN_TERKIRIM"
  | "TERKIRIM_PENUH"
  | "SELESAI_LUNAS"
  | "DIBATALKAN";

export type FulfillmentMode = "AMBIL_LANGSUNG" | "KIRIM_PROYEK";
export type PaymentPlan = "TUNAI_LUNAS" | "DP_PROYEK" | "BON_MANDOR";
export type PaymentMethod = "TUNAI" | "QRIS" | "TRANSFER";
export type StaffRole = "STAFF" | "ADMIN";

export interface StorePublicInfo {
  storeName: string;
  addressArea: string;
  minDpPercent: number;
}

export interface Material {
  id: number;
  sku: string;
  name: string;
  category: MaterialCategory;
  baseUnit: string;
  allowHalfUnit: boolean;
  isReturnable: boolean;
  coverageM2PerUnit: number | null;
  retailPriceIdr: number;
  wholesaleMinQty: number;
  wholesalePriceIdr: number;
  stockPhysical: number;
  stockReserved: number;
  stockAvailable: number;
  minAlertStock: number;
  isActive: boolean;
  updatedAt: string;
}

export interface Contractor {
  id: number;
  code: string;
  name: string;
  phone: string;
  projectArea: string;
  creditLimitIdr: number;
  outstandingDebtIdr: number;
  availableCreditIdr: number;
  isActive: boolean;
  activeOrderCount?: number;
  whatsappText?: string;
}

export interface OrderItem {
  id: number;
  orderId: number;
  materialId: number;
  sku: string;
  materialName: string;
  baseUnit: string;
  isReturnable: boolean;
  orderedQty: number;
  deliveredQty: number;
  returnedQty: number;
  remainingToDeliver: number;
  unitPriceIdr: number;
  appliedTier: "ECERAN" | "GROSIR";
  subtotalIdr: number;
}

export interface DeliveryTripItem {
  id?: number;
  orderItemId: number;
  materialId: number;
  materialName: string;
  baseUnit: string;
  shippedQty: number;
}

export interface DeliveryTrip {
  id: number;
  tripCode: string;
  orderId: number;
  driverName: string;
  vehicleLabel: string;
  recipientName: string;
  note: string;
  dispatchedAt: string;
  items: DeliveryTripItem[];
}

export interface PaymentRecord {
  id: number;
  orderId: number;
  contractorId: number | null;
  amountIdr: number;
  method: PaymentMethod;
  kind: string;
  paidAt: string;
  note: string;
}

export interface Order {
  id: number;
  orderCode: string;
  fulfillmentMode: FulfillmentMode;
  paymentPlan: PaymentPlan;
  contractorId: number | null;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  notes: string;
  status: OrderStatus;
  totalIdr: number;
  paidIdr: number;
  remainingIdr: number;
  createdAt: string;
  updatedAt: string;
  items: OrderItem[];
  trips: DeliveryTrip[];
  payments: PaymentRecord[];
}

export interface CashSummary {
  totalCollectedIdr: number;
  byMethod: Record<PaymentMethod, number>;
  totalReceivableIdr: number;
}

export interface StockLedger {
  id: number;
  materialId: number;
  sku: string;
  materialName: string;
  baseUnit: string;
  orderId: number | null;
  tripId: number | null;
  deltaPhysical: number;
  deltaReserved: number;
  reason: string;
  actorRole: string;
  note: string;
  createdAt: string;
}

export interface EstimateResult {
  materialId: number;
  sku: string;
  materialName: string;
  baseUnit: string;
  rawAreaM2: number;
  effectiveAreaM2: number;
  neededUnits: number;
  appliedTier: "ECERAN" | "GROSIR";
  unitPriceIdr: number;
  estimatedTotalIdr: number;
}

export interface TrackResponse {
  order: {
    orderCode: string;
    customerName: string;
    maskedPhone: string;
    deliveryAddress: string;
    fulfillmentMode: FulfillmentMode;
    paymentPlan: PaymentPlan;
    status: OrderStatus;
    totalIdr: number;
    paidIdr: number;
    remainingIdr: number;
    createdAt: string;
  };
  items: Array<{
    sku: string;
    materialName: string;
    baseUnit: string;
    orderedQty: number;
    deliveredQty: number;
    returnedQty: number;
    remainingToDeliver: number;
  }>;
  trips: Array<{
    tripCode: string;
    driverName: string;
    vehicleLabel: string;
    recipientName: string;
    dispatchedAt: string;
    items: DeliveryTripItem[];
  }>;
}

export interface AuthState {
  authenticated: boolean;
  role: StaffRole | null;
}
