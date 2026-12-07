import { useMemo, useState } from "react";
import { FiArrowDownLeft, FiArrowUpRight, FiCheckSquare, FiEdit2, FiPackage, FiTag, FiTrash2, FiUsers } from "react-icons/fi";
import { apiRequest } from "../../../libs/apiConfig";
import useStores from "../../../hooks/inventory/useStores";
import Button from "../../../ui/Button";
import Modal from "../../../ui/Modal";
import Combobox from "../../../ui/Combobox";
import { SearchBox, TextField } from "../../../ui/Field";
import { Badge, Card, EmptyState, SkeletonRows, ugx } from "../../../ui/Page";
import { StaffPicker } from "../exhibitions/AddorModify";
import { CountModal, ReturnModal, TransferInModal, WriteOffModal } from "./StockModals";
import { apiError, EXPO, qtyText, useResource, type StoreData } from "../api";

type Dialog = "in" | "return" | "count" | "writeoff" | "settings" | null;

/** Store settings: name, usual main store and the stand team. */
const SettingsModal = ({ open, onClose, data, exhibitionId, onDone }: { open: boolean; onClose: () => void; data: StoreData; exhibitionId: number; onDone: (d: StoreData) => void }) => {
  const { data: stores } = useStores();
  const [name, setName] = useState(data.store.name);
  const [source, setSource] = useState(data.store.sourceStore ? String(data.store.sourceStore.id) : "");
  const [staff, setStaff] = useState(data.store.staff.map((s) => String(s.id)));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      const r = await apiRequest<{ data: StoreData }>(EXPO.store(exhibitionId), "PATCH", { name: name.trim(), sourceStoreId: source ? Number(source) : null, staff: staff.map(Number) });
      onDone(r.data);
    } catch (e) {
      setError(apiError(e).message ?? null);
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
      title="Store settings"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={save} loading={saving}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <TextField label="Store name" value={name} onChange={setName} error={error} required />
        <Combobox label="Usual main store" value={source} onChange={setSource} clearable options={(stores ?? []).map((s) => ({ value: String(s.id), label: s.name, hint: s.branch?.name }))} hint="Picked first when moving stock in or back." />
        <StaffPicker value={staff} onChange={setStaff} />
      </div>
    </Modal>
  );
};

/** The exhibition's own store: what is at the stand, its prices, and where it came from and went. */
const StoreTab = ({ exhibitionId, closed, onChanged }: { exhibitionId: number; closed: boolean; onChanged: () => void }) => {
  const { data, setData, loading, error, reload } = useResource<StoreData>(EXPO.store(exhibitionId));
  const [dialog, setDialog] = useState<Dialog>(null);
  const [q, setQ] = useState("");
  const [pricing, setPricing] = useState<Record<string, string> | null>(null);
  const [savingPrices, setSavingPrices] = useState(false);

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data?.rows ?? []).filter((r) => !s || `${r.name} ${r.category ?? ""} ${r.barcode ?? ""}`.toLowerCase().includes(s));
  }, [data, q]);

  const done = (d: StoreData) => {
    setData(d);
    setDialog(null);
    onChanged();
  };

  const savePrices = async () => {
    if (!data || !pricing) return;
    const lines = data.rows
      .filter((r) => pricing[r.id] !== undefined && pricing[r.id] !== (r.sellingPrice === null ? "" : String(Math.round(r.sellingPrice))))
      .map((r) => ({ itemId: r.itemId, unitId: r.unitId, price: pricing[r.id] === "" ? null : Number(pricing[r.id]) }));
    if (!lines.length) return setPricing(null);
    setSavingPrices(true);
    try {
      const r = await apiRequest<{ data: StoreData }>(EXPO.prices(exhibitionId), "POST", { lines });
      setData(r.data);
      setPricing(null);
      onChanged();
    } catch {
      // toast shown
    } finally {
      setSavingPrices(false);
    }
  };

  if (error && !data) return <Card><EmptyState title="Couldn't load the store" message={error} action={<Button variant="secondary" onClick={() => void reload()}>Try again</Button>} /></Card>;
  if (!data) return <Card><SkeletonRows rows={6} /></Card>;

  const can = data.store.canWork;
  const inStock = data.rows.filter((r) => r.qty > 0).length;

  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-center gap-x-6 gap-y-3 p-4 sm:p-5">
        <div className="min-w-0 flex-1">
          <p className="m-0 font-display text-base font-semibold text-brand-ink">{data.store.name}</p>
          <p className="m-0 mt-0.5 text-sm text-brand-muted">
            {inStock} item{inStock === 1 ? "" : "s"} at the stand · worth {ugx(data.totals.value)} at exhibition prices
            {data.store.sourceStore ? ` · usual main store: ${data.store.sourceStore.name}` : ""}
          </p>
          <p className="m-0 mt-1 flex items-center gap-1.5 text-xs text-brand-muted">
            <FiUsers aria-hidden="true" />
            {data.store.staff.length ? data.store.staff.map((s) => s.name).join(", ") : "Anyone with the Exhibitions module can work here"}
          </p>
        </div>
        <Button size="sm" variant="ghost" icon={<FiEdit2 aria-hidden="true" />} onClick={() => setDialog("settings")}>
          Settings
        </Button>
      </Card>

      {!can && <p className="m-0 rounded-lg border border-[#F8E1B4] bg-[#FEF4E2] px-4 py-3 text-sm text-[#93600A] dark:border-[#4A3A17] dark:bg-[#33280F] dark:text-[#F0CF85]">You're not on this stand's team, so you can look but not move stock.</p>}

      <Card>
        <div className="flex flex-col gap-2 border-b border-line p-3 sm:p-4 lg:flex-row lg:items-center">
          <SearchBox value={q} onChange={setQ} placeholder="Search the stand's stock" label="Search stock" className="lg:max-w-xs" />
          <div className="flex flex-wrap gap-2 lg:ml-auto">
            {pricing ? (
              <>
                <Button size="sm" variant="secondary" onClick={() => setPricing(null)} disabled={savingPrices}>
                  Cancel
                </Button>
                <Button size="sm" onClick={savePrices} loading={savingPrices}>
                  Save prices
                </Button>
              </>
            ) : (
              <>
                <Button size="sm" icon={<FiArrowDownLeft aria-hidden="true" />} onClick={() => setDialog("in")} disabled={!can || closed}>
                  Move stock in
                </Button>
                <Button size="sm" variant="secondary" icon={<FiArrowUpRight aria-hidden="true" />} onClick={() => setDialog("return")} disabled={!can || !inStock}>
                  Return stock
                </Button>
                <Button size="sm" variant="secondary" icon={<FiCheckSquare aria-hidden="true" />} onClick={() => setDialog("count")} disabled={!can || closed || !data.rows.length}>
                  Stock count
                </Button>
                <Button size="sm" variant="secondary" icon={<FiTag aria-hidden="true" />} onClick={() => setPricing(Object.fromEntries(data.rows.map((r) => [r.id, r.sellingPrice === null ? "" : String(Math.round(r.sellingPrice))])))} disabled={!can || !data.rows.length}>
                  Prices
                </Button>
                <Button size="sm" variant="secondary" icon={<FiTrash2 aria-hidden="true" />} onClick={() => setDialog("writeoff")} disabled={!can || closed || !inStock}>
                  Write off
                </Button>
              </>
            )}
          </div>
        </div>

        {!data.rows.length ? (
          <EmptyState
            icon={<FiPackage className="h-5 w-5" />}
            title="No stock at the stand yet"
            message="Move stock in from a main store. It leaves the main store and appears here, ready for the till."
            action={can && !closed ? <Button icon={<FiArrowDownLeft aria-hidden="true" />} onClick={() => setDialog("in")}>Move stock in</Button> : undefined}
          />
        ) : (
          <div className={`overflow-x-auto ${loading ? "opacity-60" : ""}`}>
            <table className="w-full min-w-[760px] border-collapse text-sm">
              <thead className="bg-surface-2 text-left text-[11px] uppercase tracking-wide text-brand-muted">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Item</th>
                  <th className="px-3 py-2.5 text-right font-semibold">At stand</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Price</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Value</th>
                  <th className="px-3 py-2.5 text-right font-semibold" title="Received from main stores">In</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Sold</th>
                  <th className="px-3 py-2.5 text-right font-semibold" title="Returned to main stores">Back</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Written off</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t border-line">
                    <td className="px-4 py-2.5">
                      <span className="block font-medium text-brand-ink">{r.name}</span>
                      <span className="block text-xs text-brand-muted">
                        {r.unit}
                        {r.category ? ` · ${r.category}` : ""}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {r.qty <= 0 ? <Badge tone="bad">Out</Badge> : r.qty <= 5 ? <Badge tone="warn">{qtyText(r.qty)}</Badge> : <span className="font-semibold text-brand-ink">{qtyText(r.qty)}</span>}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {pricing ? (
                        <input
                          inputMode="numeric"
                          aria-label={`Exhibition price for ${r.name}`}
                          value={pricing[r.id] ?? ""}
                          onChange={(e) => setPricing((p) => ({ ...(p ?? {}), [r.id]: e.target.value.replace(/[^\d]/g, "") }))}
                          placeholder={String(Math.round(r.normalPrice))}
                          className="themed h-9 w-28 rounded-md border border-line bg-surface px-2 text-right text-sm tabular-nums text-brand-ink outline-none focus:border-brand"
                        />
                      ) : (
                        <>
                          <span className="text-brand-ink">{ugx(r.price)}</span>
                          {r.sellingPrice !== null && r.sellingPrice !== r.normalPrice && <span className="block text-[11px] text-brand-muted line-through">{ugx(r.normalPrice)}</span>}
                        </>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-brand-ink">{ugx(Math.max(0, r.value))}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-brand-muted">{qtyText(r.received + r.added)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-brand-muted">{qtyText(r.sold)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-brand-muted">{qtyText(r.returned)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-brand-muted">{qtyText(r.writtenOff)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pricing && <p className="m-0 border-t border-line px-4 py-2.5 text-xs text-brand-muted">Empty = the item's normal price. Prices apply to new sales only.</p>}
          </div>
        )}
      </Card>

      <TransferInModal open={dialog === "in"} onClose={() => setDialog(null)} data={data} exhibitionId={exhibitionId} onDone={done} />
      <ReturnModal open={dialog === "return"} onClose={() => setDialog(null)} data={data} exhibitionId={exhibitionId} onDone={done} />
      <CountModal open={dialog === "count"} onClose={() => setDialog(null)} data={data} exhibitionId={exhibitionId} onDone={done} />
      <WriteOffModal open={dialog === "writeoff"} onClose={() => setDialog(null)} data={data} exhibitionId={exhibitionId} onDone={done} />
      {dialog === "settings" && <SettingsModal open onClose={() => setDialog(null)} data={data} exhibitionId={exhibitionId} onDone={done} />}
    </div>
  );
};

export default StoreTab;
