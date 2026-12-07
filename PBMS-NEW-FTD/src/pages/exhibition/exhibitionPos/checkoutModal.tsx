import { useEffect, useMemo, useState } from "react";
import { FiCheck, FiPlus, FiTrash2, FiUserPlus } from "react-icons/fi";
import useClients from "../../../hooks/sales/useClients";
import { apiRequest } from "../../../libs/apiConfig";
import Modal from "../../../ui/Modal";
import Button from "../../../ui/Button";
import Combobox from "../../../ui/Combobox";
import { TextField } from "../../../ui/Field";
import { ugx } from "../../../ui/Page";
import { AmountInput } from "../../sales/shared/NumberInputs";
import AddOrModifyClient from "../../sales/customers/AddorModify";
import { apiError, EXPO, PAY_METHODS, type ExpoSale, type PayMethod } from "../api";

export type TillLine = { key: string; itemId: number; unitId: number; name: string; unit: string; price: number; quantity: number; discount: number; total: number };
type Pay = { method: PayMethod; amount: number; reference: string };
type Mode = "full" | "part" | "credit";

const WALK_IN = "walk-in";

/**
 * Take the money. Paid in full, part now, or all later (credit needs a named
 * customer). Split across cash, mobile money and card; cash shows change.
 */
const CheckoutModal = ({ open, exhibitionId, lines, total, onClose, onDone }: { open: boolean; exhibitionId: number; lines: TillLine[]; total: number; onClose: () => void; onDone: (sale: ExpoSale) => void }) => {
  const { data: clients, refresh } = useClients();
  const [customer, setCustomer] = useState(WALK_IN);
  const [mode, setMode] = useState<Mode>("full");
  const [pays, setPays] = useState<Pay[]>([{ method: "CASH", amount: total, reference: "" }]);
  const [tendered, setTendered] = useState(0);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [newCustomer, setNewCustomer] = useState(false);
  const [pendingPhone, setPendingPhone] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setCustomer(WALK_IN);
    setMode("full");
    setPays([{ method: "CASH", amount: total, reference: "" }]);
    setTendered(0);
    setNotes("");
    setError(null);
  }, [open, total]);

  // A customer just added from here: pick them once the list reloads.
  useEffect(() => {
    if (!pendingPhone) return;
    const digits = (s?: string) => (s ?? "").replace(/\D/g, "").slice(-9);
    const found = (clients ?? []).find((c) => digits(c.phone) === digits(pendingPhone));
    if (found) {
      setCustomer(String(found.id));
      setPendingPhone(null);
    }
  }, [clients, pendingPhone]);

  const options = useMemo(
    () => [{ value: WALK_IN, label: "Walk-in customer", hint: "No name needed" }, ...(clients ?? []).filter((c) => !(c.firstName === "Walk-in" && c.lastName === "Customer")).map((c) => ({ value: String(c.id), label: `${c.firstName ?? ""} ${c.lastName ?? ""}`.trim() || "Unnamed", hint: c.phone || undefined }))],
    [clients],
  );

  const paid = mode === "credit" ? 0 : pays.reduce((a, p) => a + (p.amount || 0), 0);
  const balance = Math.max(0, total - paid);
  const cash = pays.filter((p) => p.method === "CASH").reduce((a, p) => a + p.amount, 0);
  const change = mode !== "credit" && tendered > cash ? tendered - cash : 0;

  const setMode2 = (m: Mode) => {
    setMode(m);
    setError(null);
    if (m === "full") setPays((p) => (p.length === 1 ? [{ ...p[0], amount: total }] : p));
    if (m === "part") setPays((p) => [{ ...(p[0] ?? { method: "CASH", reference: "" }), amount: 0 }]);
  };
  const setPay = (i: number, patch: Partial<Pay>) => setPays((p) => p.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  const submit = async () => {
    setError(null);
    if (mode !== "credit") {
      if (paid <= 0) return setError("Enter what the customer paid.");
      if (paid > total) return setError(`The payments add up to ${ugx(paid)}, more than the total of ${ugx(total)}.`);
      if (mode === "full" && Math.round(paid) !== Math.round(total)) return setError(`The payments add up to ${ugx(paid)}; the total is ${ugx(total)}.`);
    }
    if (balance > 0 && customer === WALK_IN) return setError("Choose the customer: someone who pays later must be on record.");
    setSaving(true);
    try {
      const r = await apiRequest<{ data: ExpoSale }>(EXPO.sales(exhibitionId), "POST", {
        customerId: customer === WALK_IN ? null : Number(customer),
        lines: lines.map((l) => ({ itemId: l.itemId, unitId: l.unitId, qty: l.quantity, discount: l.discount })),
        payments: mode === "credit" ? [] : pays.filter((p) => p.amount > 0).map((p) => ({ method: p.method, amount: p.amount, reference: p.reference.trim() || null })),
        notes: notes.trim() || null,
      });
      onDone(r.data);
    } catch (e) {
      setError(apiError(e).message ?? "The sale wasn't saved. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        locked={saving}
        size="xl"
        title="Checkout"
        description={`${lines.length} ${lines.length === 1 ? "line" : "lines"} · ${ugx(total)}`}
        footer={
          <>
            <Button variant="secondary" onClick={onClose} disabled={saving}>
              Back to cart
            </Button>
            <Button onClick={submit} loading={saving} icon={<FiCheck aria-hidden="true" />}>
              {saving ? "Saving…" : `Complete sale · ${ugx(total)}`}
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-5">
            <div className="flex items-end gap-2">
              <Combobox label="Customer" className="min-w-0 flex-1" value={customer} onChange={(v) => setCustomer(v || WALK_IN)} options={options} searchPlaceholder="Name or phone number" emptyText="Not found. Add them with New." />
              <button type="button" onClick={() => setNewCustomer(true)} className="flex h-11 flex-none items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-sm font-medium text-brand-text hover:bg-subtle">
                <FiUserPlus aria-hidden="true" /> New
              </button>
            </div>

            <fieldset className="m-0 border-0 p-0">
              <legend className="mb-1.5 text-[13px] font-medium text-ink-soft">Payment</legend>
              <div role="radiogroup" className="grid grid-cols-3 gap-2">
                {(
                  [
                    ["full", "Paid in full", "Pays everything now"],
                    ["part", "Part payment", "Pays some, owes the rest"],
                    ["credit", "On credit", "Pays later"],
                  ] as Array<[Mode, string, string]>
                ).map(([v, l, h]) => (
                  <button
                    key={v}
                    type="button"
                    role="radio"
                    aria-checked={mode === v}
                    onClick={() => setMode2(v)}
                    className={`flex flex-col items-start rounded-lg border px-3 py-2.5 text-left transition-colors ${mode === v ? "border-brand bg-subtle" : "border-line bg-surface hover:bg-surface-2"}`}
                  >
                    <span className={`text-sm font-semibold ${mode === v ? "text-brand-text" : "text-brand-ink"}`}>{l}</span>
                    <span className="mt-0.5 hidden text-[11px] leading-tight text-brand-muted sm:block">{h}</span>
                  </button>
                ))}
              </div>
            </fieldset>

            {mode !== "credit" && (
              <div className="space-y-3">
                {pays.map((p, i) => (
                  <div key={i} className="rounded-lg border border-line p-3">
                    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={`Payment ${i + 1} method`}>
                      {PAY_METHODS.map((m) => (
                        <button
                          key={m.value}
                          type="button"
                          role="radio"
                          aria-checked={p.method === m.value}
                          onClick={() => setPay(i, { method: m.value })}
                          className={`h-9 rounded-full border px-3 text-xs font-medium ${p.method === m.value ? "border-brand bg-brand text-white" : "border-line bg-surface text-ink-soft hover:border-brand"}`}
                        >
                          {m.label}
                        </button>
                      ))}
                      {pays.length > 1 && (
                        <button type="button" onClick={() => setPays((x) => x.filter((_, j) => j !== i))} aria-label={`Remove payment ${i + 1}`} className="ml-auto flex h-9 w-9 items-center justify-center rounded-md text-brand-muted hover:bg-[#FDECEA] hover:text-[#B42318]">
                          <FiTrash2 aria-hidden="true" />
                        </button>
                      )}
                    </div>
                    <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
                      <div>
                        <p className="m-0 mb-1 text-xs text-brand-muted">Amount</p>
                        <AmountInput label={`Amount for payment ${i + 1}`} value={p.amount} max={total} onChange={(v) => setPay(i, { amount: v })} />
                      </div>
                      {p.method !== "CASH" && <TextField label="Transaction ID" value={p.reference} onChange={(v) => setPay(i, { reference: v })} placeholder="From the SMS or card slip" maxLength={80} />}
                    </div>
                  </div>
                ))}
                {pays.length < 3 && (
                  <button
                    type="button"
                    onClick={() => setPays((x) => [...x, { method: x.some((p) => p.method === "CASH") ? "MTN_MOMO" : "CASH", amount: Math.max(0, total - x.reduce((a, p) => a + p.amount, 0)), reference: "" }])}
                    className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-text hover:underline"
                  >
                    <FiPlus aria-hidden="true" /> Split payment
                  </button>
                )}
                {cash > 0 && (
                  <div className="grid gap-2 rounded-lg bg-surface-2 p-3 sm:grid-cols-2 sm:items-end">
                    <div>
                      <p className="m-0 mb-1 text-xs text-brand-muted">Cash handed over (optional)</p>
                      <AmountInput label="Cash handed over" value={tendered} onChange={setTendered} />
                    </div>
                    <p className="m-0 text-sm text-brand-muted sm:text-right">
                      Change to give: <strong className="font-display text-xl text-brand-ink">{ugx(change)}</strong>
                    </p>
                  </div>
                )}
              </div>
            )}

            <TextField label="Note" value={notes} onChange={setNotes} placeholder="Optional" maxLength={191} />
            {error && (
              <p role="alert" className="m-0 rounded-lg border border-[#F8D3CF] bg-[#FDECEA] px-3 py-2 text-sm font-medium text-[#B42318] dark:border-[#55282A] dark:bg-[#381B19] dark:text-[#F2A29A]">
                {error}
              </p>
            )}
          </div>

          <section aria-label="Order summary" className="flex h-full flex-col rounded-xl border border-line bg-surface-2">
            <h3 className="m-0 border-b border-line px-4 py-3 text-xs font-semibold uppercase tracking-wider text-brand-muted">Order</h3>
            <ul className="m-0 max-h-[300px] list-none divide-y divide-line overflow-y-auto p-0">
              {lines.map((l) => (
                <li key={l.key} className="flex items-start gap-3 px-4 py-2.5 text-sm">
                  <span className="min-w-[2.5rem] rounded-md bg-surface px-1.5 py-0.5 text-center text-xs font-semibold tabular-nums text-ink-soft">{l.quantity.toLocaleString("en-UG")}×</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-brand-ink">{l.name}</span>
                    <span className="block text-xs text-brand-muted">
                      {ugx(l.price)} / {l.unit}
                      {l.discount > 0 && <span className="text-[#B42318] dark:text-[#F2A29A]"> · −{ugx(l.discount)}</span>}
                    </span>
                  </span>
                  <span className="font-medium tabular-nums text-brand-ink">{ugx(l.total)}</span>
                </li>
              ))}
            </ul>
            <dl className="m-0 mt-auto space-y-1.5 border-t border-line px-4 py-3 text-sm">
              <div className="flex justify-between">
                <dt className="text-brand-muted">Total</dt>
                <dd className="m-0 font-medium tabular-nums">{ugx(total)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-brand-muted">Paying now</dt>
                <dd className="m-0 font-medium tabular-nums">{ugx(paid)}</dd>
              </div>
              <div className="flex items-baseline justify-between pt-1">
                <dt className="font-medium text-brand-ink">Owed after this</dt>
                <dd className={`m-0 font-display text-xl font-semibold tabular-nums ${balance > 0 ? "text-[#B54708] dark:text-[#F0CF85]" : "text-[#1E7B43] dark:text-[#8FD6A8]"}`}>{ugx(balance)}</dd>
              </div>
            </dl>
          </section>
        </div>
      </Modal>
      <AddOrModifyClient
        visible={newCustomer}
        client={null}
        onCancel={() => setNewCustomer(false)}
        onSaved={(phone) => {
          setNewCustomer(false);
          setPendingPhone(phone);
          void refresh();
        }}
      />
    </>
  );
};

export default CheckoutModal;
