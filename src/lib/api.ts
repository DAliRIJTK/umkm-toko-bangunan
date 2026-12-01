import type {
  AuthState,
  CashSummary,
  Contractor,
  DeliveryTrip,
  EstimateResult,
  FulfillmentMode,
  Material,
  Order,
  PaymentMethod,
  PaymentPlan,
  StaffRole,
  StockLedger,
  StorePublicInfo,
  TrackResponse,
} from "../types";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Permintaan gagal (${res.status})`);
  }
  return data as T;
}

export const api = {
  getMaterials: () =>
    request<{ store: StorePublicInfo; materials: Material[] }>("/api/materials"),

  estimateCoverage: (payload: {
    materialId: number;
    lengthM: number;
    widthM: number;
    addWaste10Percent: boolean;
  }) =>
    request<EstimateResult>("/api/estimate", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  trackOrder: (code: string, phoneLast4: string) =>
    request<TrackResponse>(
      `/api/track?code=${encodeURIComponent(code.trim())}&phoneLast4=${encodeURIComponent(phoneLast4.trim())}`
    ),

  getMe: () => request<AuthState>("/api/auth/me"),

  login: (role: StaffRole, pin: string) =>
    request<AuthState>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ role, pin }),
    }),

  logout: () =>
    request<AuthState>("/api/auth/logout", {
      method: "POST",
    }),

  getOperationsSnapshot: () =>
    request<{
      orders: Order[];
      contractors: Contractor[];
      cashSummary: CashSummary;
      materials: Material[];
    }>("/api/orders"),

  createOrder: (payload: {
    fulfillmentMode: FulfillmentMode;
    paymentPlan: PaymentPlan;
    contractorId: number | null;
    customerName: string;
    customerPhone: string;
    deliveryAddress: string;
    notes: string;
    initialPaidIdr: number;
    paymentMethod: PaymentMethod;
    items: Array<{ materialId: number; qty: number }>;
  }) =>
    request<{ order: Order }>("/api/orders", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  cancelOrder: (orderId: number, reason: string) =>
    request<{ order: Order }>(`/api/orders/${orderId}/cancel`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),

  createDeliveryTrip: (payload: {
    orderId: number;
    driverName: string;
    vehicleLabel: string;
    recipientName: string;
    note: string;
    items: Array<{ orderItemId: number; shipQty: number }>;
  }) =>
    request<{ trip: DeliveryTrip; order: Order; whatsappText: string }>("/api/deliveries", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  recordReturn: (payload: {
    orderId: number;
    orderItemId: number;
    returnQty: number;
    note: string;
  }) =>
    request<{ refundIdr: number; order: Order }>("/api/returns", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  recordPayment: (payload: {
    orderId: number;
    amountIdr: number;
    method: PaymentMethod;
    note: string;
  }) =>
    request<{ order: Order }>("/api/payments", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getContractors: () =>
    request<{ contractors: Contractor[] }>("/api/contractors"),

  getLedgers: () =>
    request<{ ledgers: StockLedger[] }>("/api/ledgers"),

  restockMaterial: (payload: {
    materialId: number;
    qty: number;
    mode: "RESTOCK_MASUK" | "OPNAME";
    note: string;
  }) =>
    request<{ material: Material }>("/api/admin/restock", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  upsertContractor: (payload: {
    id?: number;
    name: string;
    phone: string;
    projectArea: string;
    creditLimitIdr: number;
  }) =>
    request<{ contractor: Contractor }>("/api/admin/contractors", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updatePin: (payload: { role: StaffRole; newPin: string }) =>
    request<{ ok: boolean; message: string }>("/api/admin/pin", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
};
