import { useMemo, useState } from "react";
import { FiSearch } from "react-icons/fi";
import { ugx } from "../../../ui/Page";
import { qtyText } from "../api";

export type PickRow = { itemId: number; unitId: number; name: string; unit: string; qty: number; price?: number; category?: string | null; barcode?: string | null };
export type Picked = Record<string, { qty: string; price?: string }>;
export const keyOf = (r: { itemId: number; unitId: number }) => `${r.itemId}-${r.unitId}`;

const clean = (v: string) => {
  let s = v.replace(/[^\d.]/g, "");
  const [a, ...rest] = s.split(".");
  s = rest.length ? `${a}.${rest.join("").slice(0, 3)}` : a;
  return s;
};

/**
 * A searchable list of items with a quantity box on each. Typing a quantity
 * picks the item. `withPrice` adds an optional price box (exhibition price).
 */
const LinePicker = ({
  rows,
  value,
  onChange,
  availableLabel = "Available",
  withPrice,
  error,
}: {
  rows: PickRow[];
  value: Picked;
  onChange: (v: Picked) => void;
  availableLabel?: string;
  withPrice?: boolean;
  error?: string | null;
}) => {
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows.filter((r) => !s || `${r.name} ${r.category ?? ""} ${r.barcode ?? ""}`.toLowerCase().includes(s));
  }, [rows, q]);
  const picked = Object.entries(value).filter(([, v]) => Number(v.qty) > 0).length;
  const set = (k: string, patch: Partial<{ qty: string; price: string }>) => onChange({ ...value, [k]: { qty: value[k]?.qty ?? "", price: value[k]?.price, ...patch } });

  return (
    <div>
      <div className="mb-2 flex items-center gap-2">
        <div className="relative flex-1">
          <FiSearch aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-brand-muted" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search items"
            aria-label="Search items"
            className="themed h-10 w-full rounded-lg border border-line bg-surface pl-9 pr-3 text-sm text-brand-ink outline-none focus:border-brand"
          />
        </div>
        <span className="whitespace-nowrap text-xs font-medium text-brand-muted">{picked} chosen</span>
      </div>
      <div className={`max-h-[46vh] overflow-y-auto rounded-lg border ${error ? "border-[#D92D20]" : "border-line"}`}>
        {shown.length === 0 ? (
          <p className="m-0 px-3 py-6 text-center text-sm text-brand-muted">{rows.length ? "Nothing matches" : "No stock here"}</p>
        ) : (
          <table className="w-full border-collapse text-sm">
            <thead className="sticky top-0 bg-surface-2 text-left text-[11px] uppercase tracking-wide text-brand-muted">
              <tr>
                <th className="px-3 py-2 font-semibold">Item</th>
                <th className="px-2 py-2 text-right font-semibold">{availableLabel}</th>
                <th className="px-2 py-2 text-right font-semibold">Quantity</th>
                {withPrice && <th className="px-2 py-2 text-right font-semibold">Expo price</th>}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const k = keyOf(r);
                const v = value[k];
                const n = Number(v?.qty || 0);
                const over = n > r.qty;
                return (
                  <tr key={k} className={`border-t border-line ${n > 0 ? "bg-subtle/50" : ""}`}>
                    <td className="px-3 py-1.5">
                      <span className="block text-brand-ink">{r.name}</span>
                      <span className="block text-[11px] text-brand-muted">
                        {r.unit}
                        {r.category ? ` · ${r.category}` : ""}
                        {r.price !== undefined ? ` · ${ugx(r.price)}` : ""}
                      </span>
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-brand-muted">{qtyText(r.qty)}</td>
                    <td className="px-2 py-1.5 text-right">
                      <input
                        inputMode="decimal"
                        aria-label={`Quantity of ${r.name}`}
                        value={v?.qty ?? ""}
                        onChange={(e) => set(k, { qty: clean(e.target.value) })}
                        placeholder="0"
                        className={`themed h-9 w-20 rounded-md border bg-surface px-2 text-right text-sm tabular-nums text-brand-ink outline-none focus:border-brand ${over ? "border-[#D92D20]" : "border-line"}`}
                      />
                      <button type="button" onClick={() => set(k, { qty: String(r.qty) })} className="ml-1 text-[11px] font-medium text-brand-text hover:underline">
                        All
                      </button>
                    </td>
                    {withPrice && (
                      <td className="px-2 py-1.5 text-right">
                        <input
                          inputMode="numeric"
                          aria-label={`Exhibition price for ${r.name}`}
                          value={v?.price ?? ""}
                          onChange={(e) => set(k, { price: e.target.value.replace(/[^\d]/g, "") })}
                          placeholder={r.price !== undefined ? String(Math.round(r.price)) : "Normal"}
                          className="themed h-9 w-24 rounded-md border border-line bg-surface px-2 text-right text-sm tabular-nums text-brand-ink outline-none focus:border-brand"
                        />
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {error && (
        <p role="alert" className="m-0 mt-1.5 text-xs font-medium text-[#B42318] dark:text-[#F2A29A]">
          {error}
        </p>
      )}
    </div>
  );
};

/** The picked lines, ready to send: [{ itemId, unitId, qty, price? }]. */
export const pickedLines = (rows: PickRow[], value: Picked) =>
  rows
    .map((r) => ({ r, v: value[keyOf(r)] }))
    .filter(({ v }) => Number(v?.qty) > 0)
    .map(({ r, v }) => ({ itemId: r.itemId, unitId: r.unitId, qty: Number(v!.qty), ...(v?.price ? { price: Number(v.price) } : {}) }));

export default LinePicker;
