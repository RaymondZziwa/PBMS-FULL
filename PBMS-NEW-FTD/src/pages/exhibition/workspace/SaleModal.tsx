import { useEffect, useRef, useState } from "react";
import { useReactToPrint } from "react-to-print";
import { FiDollarSign, FiPrinter, FiSlash } from "react-icons/fi";
import { apiRequest } from "../../../libs/apiConfig";
import Modal from "../../../ui/Modal";
import Button from "../../../ui/Button";
import { MoneyField, Segmented, TextField } from "../../../ui/Field";
import { Badge, ugx } from "../../../ui/Page";
import ExpoReceipt from "../ExpoReceipt";
import { apiError, EXPO, PAY_METHODS, when, type ExpoSale, type PayMethod } from "../api";

type Mode = "view" | "pay" | "void";

export const SaleStatus = ({ s }: { s: ExpoSale }) =>
  s.voided ? <Badge tone="neutral">Voided</Badge> : s.balance <= 0 ? <Badge tone="good">Paid</Badge> : s.paid > 0 ? <Badge tone="warn">Part paid</Badge> : <Badge tone="bad">On credit</Badge>;

/** One sale: lines, payments, reprint, take a payment, void. */
const SaleModal = ({ sale, onClose, onChanged }: { sale: ExpoSale | null; onClose: () => void; onChanged: (s: ExpoSale) => void }) => {
  const [mode, setMode] = useState<Mode>("view");
  const [method, setMethod] = useState<PayMethod>("CASH");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const print = useReactToPrint({ contentRef: ref, documentTitle: sale?.receiptNumber ?? "Receipt" });

  useEffect(() => {
    setMode("view");
    setMethod("CASH");
    setAmount(sale ? String(Math.round(sale.balance)) : "");
    setReference("");
    setReason("");
    setError(null);
  }, [sale]);

  if (!sale) return null;

  const pay = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await apiRequest<{ data: ExpoSale }>(EXPO.salePayment(sale.id), "POST", { method, amount: Number(amount), reference: reference.trim() || null });
      onChanged(r.data);
    } catch (e) {
      setError(apiError(e).message ?? null);
    } finally {
      setBusy(false);
    }
  };
  const voidIt = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await apiRequest<{ data: ExpoSale }>(EXPO.voidSale(sale.id), "POST", { reason: reason.trim() });
      onChanged(r.data);
    } catch (e) {
      setError(apiError(e).message ?? null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      locked={busy}
      size="lg"
      title={
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-mono">{sale.receiptNumber ?? `Sale #${sale.id}`}</span>
          <SaleStatus s={sale} />
        </span>
      }
      description={`${when(sale.createdAt)} · ${sale.customer?.name ?? "Walk-in customer"} · served by ${sale.servedBy?.name ?? "—"}`}
      footer={
        mode === "pay" ? (
          <>
            <Button variant="secondary" onClick={() => setMode("view")} disabled={busy}>
              Back
            </Button>
            <Button onClick={pay} loading={busy} disabled={!Number(amount)}>
              Save payment
            </Button>
          </>
        ) : mode === "void" ? (
          <>
            <Button variant="secondary" onClick={() => setMode("view")} disabled={busy}>
              Back
            </Button>
            <Button variant="danger" onClick={voidIt} loading={busy} disabled={!reason.trim()}>
              Void sale
            </Button>
          </>
        ) : (
          <>
            {!sale.voided && (
              <Button variant="ghost" icon={<FiSlash aria-hidden="true" />} onClick={() => setMode("void")} className="mr-auto text-[#C0362C]">
                Void
              </Button>
            )}
            <Button variant="secondary" icon={<FiPrinter aria-hidden="true" />} onClick={() => print()}>
              Print receipt
            </Button>
            {!sale.voided && sale.balance > 0 && (
              <Button icon={<FiDollarSign aria-hidden="true" />} onClick={() => setMode("pay")}>
                Take payment
              </Button>
            )}
          </>
        )
      }
    >
      {mode === "pay" ? (
        <div className="space-y-4">
          <p className="m-0 text-sm text-brand-muted">
            {ugx(sale.balance)} is owed on this sale of {ugx(sale.total)}.
          </p>
          <Segmented label="Paid with" value={method} onChange={setMethod} options={PAY_METHODS.map((m) => ({ value: m.value, label: m.label }))} />
          <MoneyField label="Amount received" required value={amount} onChange={setAmount} error={error} data-autofocus />
          {method !== "CASH" && <TextField label="Transaction ID" value={reference} onChange={setReference} placeholder="From the mobile money or card slip" maxLength={80} />}
        </div>
      ) : mode === "void" ? (
        <div className="space-y-3">
          <p className="m-0 text-sm text-ink-soft">
            The items go back into the stand's stock and the sale stops counting in the totals. The receipt number stays used. If the customer paid, refund them.
          </p>
          <TextField label="Why is this sale voided?" required value={reason} onChange={setReason} error={error} placeholder="e.g. Wrong item rung up" maxLength={300} data-autofocus />
        </div>
      ) : (
        <div className="space-y-4">
          {sale.voided && (
            <p className="m-0 rounded-lg bg-surface-2 px-3 py-2 text-sm text-ink-soft">
              Voided {when(sale.voidedAt)}: {sale.voidReason}
            </p>
          )}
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
              {sale.lines.map((l, i) => (
                <tr key={i} className="border-b border-line">
                  <td className="py-2 text-brand-ink">
                    {l.name}
                    {l.discount > 0 && <span className="block text-xs text-[#B42318] dark:text-[#F2A29A]">less {ugx(l.discount)}</span>}
                  </td>
                  <td className="py-2 text-right tabular-nums">
                    {l.quantity.toLocaleString("en-UG")} {l.unit ?? ""}
                  </td>
                  <td className="py-2 text-right tabular-nums">{ugx(l.price)}</td>
                  <td className="py-2 text-right tabular-nums">{ugx(l.total)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-semibold text-brand-ink">
                <td colSpan={3} className="pt-2 text-right">
                  Total
                </td>
                <td className="pt-2 text-right tabular-nums">{ugx(sale.total)}</td>
              </tr>
              <tr>
                <td colSpan={3} className="text-right text-brand-muted">
                  Paid
                </td>
                <td className="text-right tabular-nums">{ugx(sale.paid)}</td>
              </tr>
              {sale.balance > 0 && (
                <tr className="text-[#B54708] dark:text-[#F0CF85]">
                  <td colSpan={3} className="text-right">
                    Owed
                  </td>
                  <td className="text-right tabular-nums">{ugx(sale.balance)}</td>
                </tr>
              )}
            </tfoot>
          </table>
          {sale.payments.length > 0 && (
            <div>
              <p className="m-0 mb-1.5 text-xs font-semibold uppercase tracking-wider text-brand-muted">Payments</p>
              <ul className="m-0 list-none divide-y divide-line rounded-lg border border-line p-0 text-sm">
                {sale.payments.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2">
                    <span>
                      <span className="text-brand-ink">{p.label}</span>
                      <span className="block text-xs text-brand-muted">
                        {when(p.createdAt)}
                        {p.reference ? ` · ${p.reference}` : ""}
                      </span>
                    </span>
                    <span className="font-medium tabular-nums text-brand-ink">{ugx(p.amount)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {sale.notes && <p className="m-0 text-sm text-brand-muted">Note: {sale.notes}</p>}
        </div>
      )}
      <div style={{ display: "none" }}>
        <div ref={ref}>
          <ExpoReceipt sale={sale} copy />
        </div>
      </div>
    </Modal>
  );
};

export default SaleModal;
