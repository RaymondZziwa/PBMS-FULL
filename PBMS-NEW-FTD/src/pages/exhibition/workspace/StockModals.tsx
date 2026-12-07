import { useEffect, useMemo, useState } from "react";
import { apiRequest } from "../../../libs/apiConfig";
import useStores from "../../../hooks/inventory/useStores";
import Modal from "../../../ui/Modal";
import Button from "../../../ui/Button";
import Combobox from "../../../ui/Combobox";
import { TextField, Toggle } from "../../../ui/Field";
import { ugx } from "../../../ui/Page";
import LinePicker, { keyOf, pickedLines, type PickRow, type Picked } from "./LinePicker";
import { apiError, EXPO, qtyText, type StoreData } from "../api";

type Base = { open: boolean; onClose: () => void; data: StoreData; exhibitionId: number; onDone: (d: StoreData) => void };

const errorFor = (e: unknown) => apiError(e).message ?? null;

/** Move stock from a main store into the exhibition store. */
export const TransferInModal = ({ open, onClose, data, exhibitionId, onDone }: Base) => {
  const { data: stores } = useStores();
  const [storeId, setStoreId] = useState("");
  const [rows, setRows] = useState<PickRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [picked, setPicked] = useState<Picked>({});
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setStoreId(data.store.sourceStore ? String(data.store.sourceStore.id) : "");
    setPicked({});
    setNote("");
    setError(null);
  }, [open, data.store.sourceStore]);

  useEffect(() => {
    if (!open || !storeId) return setRows([]);
    let live = true;
    setLoading(true);
    apiRequest<{ data: Array<PickRow & { price: number }> }>(EXPO.mainStock(storeId))
      .then((r) => live && setRows(r.data))
      .catch(() => live && setRows([]))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [open, storeId]);

  const lines = pickedLines(rows, picked);
  const value = lines.reduce((a, l) => a + l.qty * (l.price ?? rows.find((r) => keyOf(r) === keyOf(l))?.price ?? 0), 0);

  const submit = async () => {
    if (!storeId) return setError("Choose the main store to take stock from.");
    if (!lines.length) return setError("Enter a quantity for at least one item.");
    const over = lines.find((l) => l.qty > (rows.find((r) => keyOf(r) === keyOf(l))?.qty ?? 0));
    if (over) return setError("Some quantities are more than the main store has.");
    setSaving(true);
    try {
      const r = await apiRequest<{ data: StoreData }>(EXPO.transferIn(exhibitionId), "POST", { fromStoreId: Number(storeId), lines, note: note.trim() || null });
      onDone(r.data);
    } catch (e) {
      setError(errorFor(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      locked={saving}
      size="xl"
      title="Move stock in"
      description={`From a main store into ${data.store.name}. The main store's stock goes down by the same amount.`}
      footer={
        <>
          <span className="mr-auto self-center text-sm text-brand-muted">
            {lines.length} item{lines.length === 1 ? "" : "s"} · worth {ugx(value)}
          </span>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={submit} loading={saving} disabled={!lines.length}>
            Move stock in
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Combobox
          label="Take stock from"
          required
          value={storeId}
          onChange={(v) => {
            setStoreId(v);
            setPicked({});
          }}
          options={(stores ?? []).map((s) => ({ value: String(s.id), label: s.name, hint: s.branch?.name }))}
          placeholder="Choose a main store"
        />
        {loading ? (
          <p className="m-0 py-8 text-center text-sm text-brand-muted">Loading the store's stock…</p>
        ) : storeId ? (
          <LinePicker rows={rows} value={picked} onChange={setPicked} availableLabel="In store" withPrice error={error} />
        ) : (
          error && <p className="m-0 text-sm text-[#B42318]">{error}</p>
        )}
        <p className="m-0 text-xs text-brand-muted">Leave the exhibition price empty to sell at the item's normal price. You can change prices later.</p>
        <TextField label="Note" value={note} onChange={setNote} placeholder="e.g. Delivery note 0042, sent with Peter" maxLength={191} />
      </div>
    </Modal>
  );
};

/** Send stock back to a main store. */
export const ReturnModal = ({ open, onClose, data, exhibitionId, onDone }: Base) => {
  const { data: stores } = useStores();
  const [storeId, setStoreId] = useState("");
  const [all, setAll] = useState(false);
  const [picked, setPicked] = useState<Picked>({});
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const rows: PickRow[] = useMemo(() => data.rows.filter((r) => r.qty > 0).map((r) => ({ itemId: r.itemId, unitId: r.unitId, name: r.name, unit: r.unit, qty: r.qty, category: r.category, barcode: r.barcode })), [data.rows]);

  useEffect(() => {
    if (!open) return;
    setStoreId(data.store.sourceStore ? String(data.store.sourceStore.id) : "");
    setAll(false);
    setPicked({});
    setNote("");
    setError(null);
  }, [open, data.store.sourceStore]);

  const lines = pickedLines(rows, picked);
  const submit = async () => {
    if (!storeId) return setError("Choose the main store to return the stock to.");
    if (!all && !lines.length) return setError("Enter a quantity for at least one item, or return everything.");
    setSaving(true);
    try {
      const r = await apiRequest<{ data: StoreData }>(EXPO.returnStock(exhibitionId), "POST", { toStoreId: Number(storeId), ...(all ? { all: true } : { lines }), note: note.trim() || null });
      onDone(r.data);
    } catch (e) {
      setError(errorFor(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      locked={saving}
      size="xl"
      title="Return stock to a main store"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={submit} loading={saving} disabled={!all && !lines.length}>
            {all ? "Return everything" : "Return stock"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Combobox
          label="Return to"
          required
          value={storeId}
          onChange={setStoreId}
          options={(stores ?? []).map((s) => ({ value: String(s.id), label: s.name, hint: s.branch?.name }))}
          placeholder="Choose a main store"
        />
        <Toggle label="Return everything left" description={`All ${rows.length} item${rows.length === 1 ? "" : "s"} still at the stand go back.`} checked={all} onChange={setAll} />
        {!all && <LinePicker rows={rows} value={picked} onChange={setPicked} availableLabel="At stand" error={error} />}
        {all && error && <p className="m-0 text-sm text-[#B42318]">{error}</p>}
        <TextField label="Note" value={note} onChange={setNote} placeholder="Optional" maxLength={191} />
      </div>
    </Modal>
  );
};

/** Count what is physically at the stand. Only changed lines are saved. */
export const CountModal = ({ open, onClose, data, exhibitionId, onDone }: Base) => {
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [q, setQ] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setCounts(Object.fromEntries(data.rows.map((r) => [keyOf(r), String(r.qty)])));
    setQ("");
    setNote("");
    setError(null);
  }, [open, data.rows]);

  const changed = data.rows.filter((r) => counts[keyOf(r)] !== undefined && counts[keyOf(r)] !== "" && Number(counts[keyOf(r)]) !== r.qty);
  const shown = data.rows.filter((r) => !q.trim() || r.name.toLowerCase().includes(q.trim().toLowerCase()));

  const submit = async () => {
    if (!changed.length) return onClose();
    setSaving(true);
    try {
      const r = await apiRequest<{ data: StoreData }>(EXPO.count(exhibitionId), "POST", {
        lines: changed.map((x) => ({ itemId: x.itemId, unitId: x.unitId, qty: Number(counts[keyOf(x)]) })),
        note: note.trim() || null,
      });
      onDone(r.data);
    } catch (e) {
      setError(errorFor(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      locked={saving}
      size="lg"
      title="Stock count"
      description="Enter what is actually at the stand. Differences are saved in the stock history."
      footer={
        <>
          <span className="mr-auto self-center text-sm text-brand-muted">{changed.length} change{changed.length === 1 ? "" : "s"}</span>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={submit} loading={saving}>
            {changed.length ? "Save count" : "Close"}
          </Button>
        </>
      }
    >
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search items" aria-label="Search items" className="themed mb-2 h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-brand-ink outline-none focus:border-brand" />
      <div className="max-h-[50vh] overflow-y-auto rounded-lg border border-line">
        <table className="w-full border-collapse text-sm">
          <thead className="sticky top-0 bg-surface-2 text-left text-[11px] uppercase tracking-wide text-brand-muted">
            <tr>
              <th className="px-3 py-2 font-semibold">Item</th>
              <th className="px-2 py-2 text-right font-semibold">System</th>
              <th className="px-2 py-2 text-right font-semibold">Counted</th>
              <th className="px-3 py-2 text-right font-semibold">Difference</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const k = keyOf(r);
              const v = counts[k] ?? "";
              const diff = v === "" ? 0 : Number(v) - r.qty;
              return (
                <tr key={k} className="border-t border-line">
                  <td className="px-3 py-1.5 text-brand-ink">
                    {r.name} <span className="text-[11px] text-brand-muted">({r.unit})</span>
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums text-brand-muted">{qtyText(r.qty)}</td>
                  <td className="px-2 py-1.5 text-right">
                    <input
                      inputMode="decimal"
                      aria-label={`Counted ${r.name}`}
                      value={v}
                      onChange={(e) => setCounts((c) => ({ ...c, [k]: e.target.value.replace(/[^\d.]/g, "") }))}
                      className="themed h-9 w-20 rounded-md border border-line bg-surface px-2 text-right text-sm tabular-nums text-brand-ink outline-none focus:border-brand"
                    />
                  </td>
                  <td className={`px-3 py-1.5 text-right tabular-nums ${diff < 0 ? "text-[#B42318] dark:text-[#F2A29A]" : diff > 0 ? "text-[#1E7B43] dark:text-[#8FD6A8]" : "text-brand-muted"}`}>
                    {diff === 0 ? "—" : `${diff > 0 ? "+" : ""}${qtyText(diff)}`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <TextField className="mt-4" label="Note" value={note} onChange={setNote} placeholder="e.g. End of day 2 count" maxLength={120} />
      {error && <p className="m-0 mt-2 text-sm text-[#B42318]">{error}</p>}
    </Modal>
  );
};

/** Damaged, expired, lost or given away. */
export const WriteOffModal = ({ open, onClose, data, exhibitionId, onDone }: Base) => {
  const [picked, setPicked] = useState<Picked>({});
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const rows: PickRow[] = useMemo(() => data.rows.filter((r) => r.qty > 0).map((r) => ({ itemId: r.itemId, unitId: r.unitId, name: r.name, unit: r.unit, qty: r.qty, price: r.price })), [data.rows]);
  useEffect(() => {
    if (open) {
      setPicked({});
      setReason("");
      setError(null);
    }
  }, [open]);
  const lines = pickedLines(rows, picked);
  const submit = async () => {
    if (!lines.length) return setError("Enter a quantity for at least one item.");
    if (!reason.trim()) return setError("Say why the stock is written off.");
    setSaving(true);
    try {
      const r = await apiRequest<{ data: StoreData }>(EXPO.writeOff(exhibitionId), "POST", { lines: lines.map(({ itemId, unitId, qty }) => ({ itemId, unitId, qty })), reason: reason.trim() });
      onDone(r.data);
    } catch (e) {
      setError(errorFor(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      locked={saving}
      size="lg"
      title="Write off stock"
      description="Damaged, expired, lost or given away as samples. It leaves the stand's stock."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button variant="danger" onClick={submit} loading={saving} disabled={!lines.length}>
            Write off
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <LinePicker rows={rows} value={picked} onChange={setPicked} availableLabel="At stand" />
        <TextField label="Reason" required value={reason} onChange={setReason} placeholder="e.g. Bottles broke in transport" maxLength={150} error={error} />
      </div>
    </Modal>
  );
};
