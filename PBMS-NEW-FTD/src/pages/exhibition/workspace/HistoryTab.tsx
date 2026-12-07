import { useEffect, useState } from "react";
import { FiChevronLeft, FiChevronRight, FiClock } from "react-icons/fi";
import Button from "../../../ui/Button";
import Combobox from "../../../ui/Combobox";
import { Badge, Card, EmptyState, SkeletonRows } from "../../../ui/Page";
import { EXPO, qtyText, useResource, when } from "../api";

type Row = { id: number; createdAt: string; movement: string; label: string; item: string; unit: string; qty: number; balanceAfter: number | null; mainStore: string | null; reference: string | null; source: string; description: string | null; by: string };
type List = { rows: Row[]; total: number; page: number; pageSize: number };

const TONE: Record<string, "good" | "bad" | "brand" | "neutral" | "warn"> = { TRANSFER_IN: "good", RESTOCK: "good", VOID: "good", RETURN: "brand", SALE: "neutral", COUNT: "warn", WRITE_OFF: "bad" };
const OUT = new Set(["RETURN", "SALE", "WRITE_OFF"]);
const MOVES = [
  { value: "TRANSFER_IN", label: "Received from main store" },
  { value: "SALE", label: "Sold" },
  { value: "RETURN", label: "Returned to main store" },
  { value: "COUNT", label: "Stock counts" },
  { value: "WRITE_OFF", label: "Written off" },
  { value: "VOID", label: "Voided sales" },
];

/** Every stock change at the stand, newest first, with what was left after it. */
const HistoryTab = ({ exhibitionId }: { exhibitionId: number }) => {
  const [movement, setMovement] = useState("");
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [movement]);
  const qs = new URLSearchParams({ page: String(page), ...(movement ? { movement } : {}) }).toString();
  const { data, loading } = useResource<List>(`${EXPO.movements(exhibitionId)}?${qs}`);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <Card>
      <div className="flex items-center gap-2 border-b border-line p-3 sm:p-4">
        <Combobox label="Kind of change" hideLabel value={movement} onChange={setMovement} options={MOVES} placeholder="All changes" clearable className="w-full sm:w-64" />
        {data && <span className="ml-auto text-sm text-brand-muted">{data.total.toLocaleString("en-UG")} changes</span>}
      </div>
      {loading && !data ? (
        <SkeletonRows rows={8} />
      ) : !data?.rows.length ? (
        <EmptyState icon={<FiClock className="h-5 w-5" />} title="No stock changes yet" />
      ) : (
        <div className={`overflow-x-auto ${loading ? "opacity-60" : ""}`}>
          <table className="w-full min-w-[720px] border-collapse text-sm">
            <thead className="bg-surface-2 text-left text-[11px] uppercase tracking-wide text-brand-muted">
              <tr>
                <th className="px-4 py-2.5 font-semibold">When</th>
                <th className="px-3 py-2.5 font-semibold">Change</th>
                <th className="px-3 py-2.5 font-semibold">Item</th>
                <th className="px-3 py-2.5 text-right font-semibold">Qty</th>
                <th className="px-3 py-2.5 text-right font-semibold">Left</th>
                <th className="px-4 py-2.5 font-semibold">Details</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id} className="border-t border-line align-top">
                  <td className="whitespace-nowrap px-4 py-2.5 text-brand-muted">
                    {when(r.createdAt)}
                    <span className="block text-xs">{r.by}</span>
                  </td>
                  <td className="px-3 py-2.5">
                    <Badge tone={TONE[r.movement] ?? "neutral"}>{r.label}</Badge>
                  </td>
                  <td className="px-3 py-2.5 text-brand-ink">
                    {r.item} <span className="text-xs text-brand-muted">({r.unit})</span>
                  </td>
                  <td className={`px-3 py-2.5 text-right tabular-nums ${OUT.has(r.movement) ? "text-[#B42318] dark:text-[#F2A29A]" : r.movement === "COUNT" ? "text-brand-ink" : "text-[#1E7B43] dark:text-[#8FD6A8]"}`}>
                    {r.movement === "COUNT" ? `= ${qtyText(r.qty)}` : `${OUT.has(r.movement) ? "−" : "+"}${qtyText(r.qty)}`}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-brand-muted">{r.balanceAfter === null ? "—" : qtyText(r.balanceAfter)}</td>
                  <td className="px-4 py-2.5 text-xs text-brand-muted">
                    {[r.reference && <span key="r" className="font-mono text-brand-ink">{r.reference}</span>, r.mainStore, r.description].filter(Boolean).map((x, i) => (
                      <span key={i} className="block">
                        {x}
                      </span>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <div className="flex items-center justify-between border-t border-line px-4 py-3 text-sm text-brand-muted">
          <span>
            Page {page} of {pages}
          </span>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" icon={<FiChevronLeft aria-hidden="true" />} disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Previous page" />
            <Button size="sm" variant="secondary" icon={<FiChevronRight aria-hidden="true" />} disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label="Next page" />
          </div>
        </div>
      )}
    </Card>
  );
};

export default HistoryTab;
