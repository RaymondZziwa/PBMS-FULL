import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest } from "../../libs/apiConfig";

/** Every exhibition endpoint (backend: src/exhibition). */
export const EXPO = {
  list: "/api/exhibitions",
  create: "/api/exhibitions",
  one: (id: number | string) => `/api/exhibitions/${id}`,
  open: (id: number | string) => `/api/exhibitions/${id}/open`,
  close: (id: number | string) => `/api/exhibitions/${id}/close`,
  expenseCategories: "/api/exhibitions/expense-categories",
  store: (id: number | string) => `/api/exhibitions/${id}/store`,
  transferIn: (id: number | string) => `/api/exhibitions/${id}/store/transfer-in`,
  returnStock: (id: number | string) => `/api/exhibitions/${id}/store/return`,
  count: (id: number | string) => `/api/exhibitions/${id}/store/count`,
  writeOff: (id: number | string) => `/api/exhibitions/${id}/store/write-off`,
  prices: (id: number | string) => `/api/exhibitions/${id}/store/prices`,
  movements: (id: number | string) => `/api/exhibitions/${id}/store/movements`,
  mainStock: (storeId: number | string) => `/api/exhibitions/main-stores/${storeId}/stock`,
  myTills: "/api/exhibitions/pos/mine",
  pos: (id: number | string) => `/api/exhibitions/${id}/pos`,
  sales: (id: number | string) => `/api/exhibitions/${id}/sales`,
  sale: (saleId: number | string) => `/api/exhibitions/sales/${saleId}`,
  salePayment: (saleId: number | string) => `/api/exhibitions/sales/${saleId}/payments`,
  voidSale: (saleId: number | string) => `/api/exhibitions/sales/${saleId}/void`,
  expenses: (id: number | string) => `/api/exhibitions/${id}/expenses`,
  expense: (expenseId: number | string) => `/api/exhibitions/expenses/${expenseId}`,
};

export type ExpoStatus = "PLANNED" | "ACTIVE" | "CLOSED";

export type Exhibition = {
  id: number;
  name: string;
  location: string;
  description: string | null;
  startDate: string;
  endDate: string;
  status: ExpoStatus;
  organizer: string | null;
  boothNumber: string | null;
  budget: number | null;
  salesTarget: number | null;
  notes: string | null;
  openedAt: string | null;
  closedAt: string | null;
  closingNote: string | null;
  createdAt: string;
};

export type ExpoListRow = Exhibition & {
  stats: { sales: number; revenue: number; collected: number; outstanding: number; expenses: number; profit: number; stockLines: number; stockValue: number };
};

export type Dashboard = {
  exhibition: Exhibition & { createdBy: string | null };
  store: { id: number; name: string; sourceStore: { id: number; name: string } | null; staff: Array<{ id: number; name: string }>; canWork: boolean };
  totals: {
    sales: number;
    voided: number;
    revenue: number;
    collected: number;
    outstanding: number;
    discounts: number;
    expenses: number;
    profit: number;
    cashPosition: number;
    averageSale: number;
    budget: number | null;
    budgetUsed: number | null;
    salesTarget: number | null;
    targetReached: number | null;
  };
  stock: { lines: number; value: number; low: number; out: number };
  daily: Array<{ day: string; revenue: number; sales: number; expenses: number }>;
  topItems: Array<{ name: string; qty: number; amount: number }>;
  paymentMix: Array<{ method: string; label: string; amount: number }>;
  team: Array<{ name: string; sales: number; revenue: number }>;
  expenseCategories: Array<{ category: string; label: string; amount: number }>;
};

export type StockRow = {
  id: number;
  itemId: number;
  unitId: number;
  name: string;
  barcode: string | null;
  category: string | null;
  unit: string;
  qty: number;
  normalPrice: number;
  sellingPrice: number | null;
  price: number;
  value: number;
  received: number;
  added: number;
  sold: number;
  returned: number;
  writtenOff: number;
};

export type StoreData = {
  exhibition: { id: number; name: string; status: ExpoStatus };
  store: { id: number; name: string; sourceStore: { id: number; name: string } | null; staff: Array<{ id: number; name: string }>; canWork: boolean };
  rows: StockRow[];
  totals: { lines: number; value: number };
};

export type SalePayment = { id: number; method: string; label: string; amount: number; reference: string | null; createdAt: string };
export type ExpoSale = {
  id: number;
  receiptNumber: string | null;
  createdAt: string;
  exhibition: { id: number; name: string; location: string; boothNumber: string | null } | null;
  store: { id: number; name: string } | null;
  customer: { id: number; name: string; phone: string | null; walkIn: boolean } | null;
  servedBy: { id: number; name: string } | null;
  lines: Array<{ itemId: number; unitId: number; name: string; unit: string | null; price: number; quantity: number; discount: number; total: number }>;
  total: number;
  discount: number;
  paid: number;
  balance: number;
  status: "FULLY_PAID" | "PARTIALLY_PAID" | "UNPAID";
  payments: SalePayment[];
  notes: string | null;
  voided: boolean;
  voidReason: string | null;
  voidedAt: string | null;
};

export type Expense = {
  id: number;
  category: string;
  categoryLabel: string;
  title: string;
  description: string | null;
  amount: number;
  dateIncurred: string;
  paidTo: string | null;
  paymentMethod: string | null;
  reference: string | null;
  recordedByName: string | null;
  createdAt: string;
};

export const STATUS: Record<ExpoStatus, { label: string; tone: "brand" | "good" | "neutral" }> = {
  PLANNED: { label: "Planned", tone: "brand" },
  ACTIVE: { label: "Open", tone: "good" },
  CLOSED: { label: "Closed", tone: "neutral" },
};

export const PAY_METHODS = [
  { value: "CASH", label: "Cash" },
  { value: "MTN_MOMO", label: "MTN MoMo" },
  { value: "AIRTEL_MOMO", label: "Airtel Money" },
  { value: "CARD", label: "Card" },
] as const;
export type PayMethod = (typeof PAY_METHODS)[number]["value"];

export const EXPENSE_PAY = [
  { value: "CASH", label: "Cash" },
  { value: "MOBILE_MONEY", label: "Mobile money" },
  { value: "BANK", label: "Bank" },
  { value: "CARD", label: "Card" },
  { value: "OTHER", label: "Other" },
];

export const day = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Kampala" }) : "—";
export const when = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Kampala" }) : "—";
/** "2026-12-07" for date inputs, in Kampala time. */
export const isoDay = (iso?: string | Date | null) => (iso ? new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Kampala" }).format(new Date(iso)) : "");
export const dateRange = (a: string, b: string) => {
  const s = day(a);
  const e = day(b);
  return s === e ? s : `${s} – ${e}`;
};
export const qtyText = (n: number) => n.toLocaleString("en-UG", { maximumFractionDigits: 3 });

/** The message and form field from a failed call. */
export const apiError = (e: unknown): { field?: string; message?: string } => {
  const data = (e as { response?: { data?: { field?: string; message?: string | string[] } } })?.response?.data;
  return { field: data?.field, message: Array.isArray(data?.message) ? data?.message[0] : data?.message };
};

/** GET a resource and keep it in state, with reload(). Requests that come back late are ignored. */
export const useResource = <T,>(url: string | null) => {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(!!url);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const reload = useCallback(async () => {
    if (!url) return;
    const mine = ++seq.current;
    setLoading(true);
    try {
      const r = await apiRequest<{ data: T }>(url);
      if (mine === seq.current) {
        setData(r.data);
        setError(null);
      }
    } catch (e) {
      if (mine === seq.current) setError(apiError(e).message ?? "Couldn't load this. Check your connection and try again.");
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [url]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, setData, loading, error, reload };
};
