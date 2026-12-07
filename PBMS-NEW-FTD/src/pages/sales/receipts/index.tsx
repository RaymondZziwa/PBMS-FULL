import { useRef, useState, type FormEvent } from "react";
import { useReactToPrint } from "react-to-print";
import { FiFileText, FiPrinter, FiSearch } from "react-icons/fi";
import { apiRequest } from "../../../libs/apiConfig";
import Receipt from "../../../custom/receipt/Receipt";
import Button from "../../../ui/Button";
import { TextField } from "../../../ui/Field";
import { Badge, Card, EmptyState, PageHeader, ugx } from "../../../ui/Page";

type Found = { kind: "POS_SALE" | "MASSAGE_SALE" | "EXHIBITION_SALE" | "MONK_SHOP_ORDER"; receiptNumber: string; record: Record<string, any> };

type View = {
  title: string;
  where: string;
  date: string;
  client: string;
  lines: Array<{ id: string | number; name: string; price: number; quantity: number; discount?: number }>;
  total: number;
  balance: number;
  paid: number;
  status: string;
  payment: string;
  servedBy: string;
  voided?: string | null;
};

const KIND_LABEL: Record<Found["kind"], string> = {
  POS_SALE: "Shop sale",
  MASSAGE_SALE: "Services sale",
  EXHIBITION_SALE: "Exhibition sale",
  MONK_SHOP_ORDER: "Monk Shop order",
};
const METHOD: Record<string, string> = { CASH: "Cash", MTN_MOMO: "MTN Mobile Money", AIRTEL_MOMO: "Airtel Money", CARD: "Card", PROF_MOMO: "Prof Momo", PATIENT_ACCOUNT: "Patient account", MOBILE_MONEY: "Mobile money", ON_DELIVERY: "Pay on delivery" };
const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const name = (p?: { firstName?: string; lastName?: string } | null) => (p ? `${p.firstName ?? ""} ${p.lastName ?? ""}`.trim() : "");
const when = (d: string) => new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** One shape for every kind of receipt. */
const toView = (f: Found): View => {
  const r = f.record;
  if (f.kind === "MONK_SHOP_ORDER") {
    const total = n(r.total);
    return {
      title: "Monk Shop receipt",
      where: `Order ${r.orderNumber}`,
      date: r.createdAt,
      client: `${r.memberName}${r.cardNumber ? ` (${r.cardNumber})` : ""}`,
      lines: [
        ...(r.items ?? []).map((i: any) => ({ id: i.id, name: i.name, price: n(i.unitPrice), quantity: n(i.qty) })),
        ...(n(r.discountAmount) > 0 ? [{ id: "d", name: `Club discount (${r.discountPercent}%)`, price: -n(r.discountAmount), quantity: 1 }] : []),
      ],
      total,
      balance: r.paid ? 0 : total,
      paid: r.paid ? total : 0,
      status: r.paid ? "FULLY_PAID" : "UNPAID",
      payment: METHOD[r.paymentMethod] ?? r.paymentMethod,
      servedBy: "Online order",
    };
  }
  const payments: Array<{ method: string; amount: number }> =
    f.kind === "POS_SALE"
      ? (r.SalePayments ?? []).map((p: any) => ({ method: p.paymentMethod, amount: n(p.amount) }))
      : f.kind === "MASSAGE_SALE"
        ? (r.MassageServicePayments ?? []).map((p: any) => ({ method: p.paymentMethod, amount: n(p.amount) }))
        : (r.payments?.length ? r.payments : r.paymentMethods ?? []).map((p: any) => ({ method: p.method ?? p.type, amount: n(p.amount) }));
  const methods = [...new Set(payments.map((p) => METHOD[p.method] ?? p.method))];
  const total = n(r.total);
  const balance = n(r.balance);
  return {
    title: f.kind === "POS_SALE" ? "Sales receipt" : f.kind === "MASSAGE_SALE" ? "Services receipt" : "Exhibition receipt",
    where: f.kind === "POS_SALE" ? r.store?.name ?? "" : f.kind === "EXHIBITION_SALE" ? [r.exhibition?.name, r.exhibition?.location].filter(Boolean).join(" · ") : "",
    date: r.createdAt,
    client: name(r.client) || "Walk-in",
    lines: (Array.isArray(r.items) ? r.items : []).map((l: any, i: number) => ({ id: `${l.id ?? l.itemId ?? i}-${i}`, name: l.name ?? "Item", price: n(l.price), quantity: n(l.quantity), discount: n(l.discount) })),
    total,
    balance,
    paid: Math.max(0, total - balance),
    status: r.status,
    payment: methods.length ? methods.join(" + ") : balance >= total ? "On credit" : "—",
    servedBy: name(r.employee),
    voided: r.voided ? r.voidReason ?? "Voided" : f.kind === "POS_SALE" && r.saleStatus === "FAILED" ? "Payment failed" : null,
  };
};

/** Find any receipt by its number (from any till) and print a copy. */
const ReceiptLookup = () => {
  const [number, setNumber] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const print = useReactToPrint({ contentRef: ref, documentTitle: found?.receiptNumber ?? "Receipt" });

  const search = async (e: FormEvent) => {
    e.preventDefault();
    const q = number.trim().toUpperCase();
    if (!q) return setError("Enter a receipt number, like RCP-2026-000123");
    setBusy(true);
    setError(null);
    try {
      const r = await apiRequest<{ data: Found }>(`/api/receipts/${encodeURIComponent(q)}`);
      setFound(r.data);
    } catch (err) {
      setFound(null);
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setError(msg ?? "No receipt has that number");
    } finally {
      setBusy(false);
    }
  };

  const v = found ? toView(found) : null;

  return (
    <div className="mx-auto max-w-4xl font-inter">
      <PageHeader title="Receipts" description="Look up any receipt by its number: shop, services, exhibition and Monk Shop sales. Reprint a copy." />
      <Card className="p-4 sm:p-5">
        <form onSubmit={search} className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <TextField
            label="Receipt number"
            value={number}
            onChange={(x) => setNumber(x.toUpperCase())}
            placeholder="RCP-2026-000123"
            className="flex-1"
            error={error}
            hint="RCP = shop · MSG = services · EXR = exhibitions · MCR = Monk Shop"
            autoFocus
          />
          <Button type="submit" loading={busy} icon={<FiSearch aria-hidden="true" />} className="sm:mb-[22px]">
            Find
          </Button>
        </form>
      </Card>

      {!v ? (
        <Card className="mt-4">
          <EmptyState icon={<FiFileText className="h-5 w-5" />} title="Enter a receipt number" message="The number is printed at the top of every receipt." />
        </Card>
      ) : (
        <Card className="mt-4 overflow-hidden">
          <div className="flex flex-wrap items-start gap-3 border-b border-line px-5 py-4">
            <div className="min-w-0 flex-1">
              <p className="m-0 font-mono text-lg font-semibold text-brand-ink">{found!.receiptNumber}</p>
              <p className="m-0 mt-0.5 text-sm text-brand-muted">
                {KIND_LABEL[found!.kind]}
                {v.where ? ` · ${v.where}` : ""} · {when(v.date)}
              </p>
            </div>
            {v.voided ? <Badge tone="bad">{v.voided === "Payment failed" ? "Payment failed" : "Voided"}</Badge> : v.balance > 0 ? <Badge tone="warn">Owes {ugx(v.balance)}</Badge> : <Badge tone="good">Paid</Badge>}
            <Button variant="secondary" size="sm" icon={<FiPrinter aria-hidden="true" />} onClick={() => print()}>
              Print copy
            </Button>
          </div>
          <div className="grid gap-5 px-5 py-4 md:grid-cols-[minmax(0,1fr)_220px]">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-brand-muted">
                  <th className="py-2 font-semibold">Item</th>
                  <th className="py-2 text-right font-semibold">Qty</th>
                  <th className="py-2 text-right font-semibold">Price</th>
                  <th className="py-2 text-right font-semibold">Amount</th>
                </tr>
              </thead>
              <tbody>
                {v.lines.map((l) => (
                  <tr key={l.id} className="border-b border-line">
                    <td className="py-2 text-brand-ink">{l.name}</td>
                    <td className="py-2 text-right tabular-nums">{l.quantity.toLocaleString("en-UG")}</td>
                    <td className="py-2 text-right tabular-nums">{ugx(l.price)}</td>
                    <td className="py-2 text-right tabular-nums">{ugx(l.price * l.quantity - (l.discount ?? 0))}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="font-semibold text-brand-ink">
                  <td colSpan={3} className="pt-2 text-right">Total</td>
                  <td className="pt-2 text-right tabular-nums">{ugx(v.total)}</td>
                </tr>
              </tfoot>
            </table>
            <dl className="m-0 space-y-3 text-sm">
              {[
                ["Customer", v.client],
                ["Paid with", v.payment],
                ["Paid", ugx(v.paid)],
                ["Balance", ugx(v.balance)],
                ["Served by", v.servedBy || "—"],
                ...(v.voided ? [["Voided because", v.voided]] : []),
              ].map(([k, val]) => (
                <div key={k}>
                  <dt className="text-xs font-semibold uppercase tracking-wider text-brand-muted">{k}</dt>
                  <dd className="m-0 text-brand-ink">{val}</dd>
                </div>
              ))}
            </dl>
          </div>
        </Card>
      )}

      <div style={{ display: "none" }}>
        <div ref={ref}>
          {v && found && (
            <Receipt
              title={v.title}
              subtitle={v.where || undefined}
              receiptNumber={found.receiptNumber}
              date={v.date}
              client={v.client}
              lines={v.lines}
              total={v.total}
              paid={v.paid}
              balance={v.balance}
              status={v.status}
              paymentMethod={v.payment}
              servedBy={v.servedBy}
              stamp={v.voided ? "COPY · VOID" : "COPY"}
            />
          )}
        </div>
      </div>
    </div>
  );
};

export default ReceiptLookup;
