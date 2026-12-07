import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { FiChevronLeft, FiChevronRight, FiShoppingCart } from "react-icons/fi";
import Button from "../../../ui/Button";
import { SearchBox } from "../../../ui/Field";
import { Card, EmptyState, SkeletonRows, StatTile, ugx } from "../../../ui/Page";
import SaleModal, { SaleStatus } from "./SaleModal";
import { EXPO, useResource, when, type ExpoSale } from "../api";

type List = { rows: ExpoSale[]; total: number; page: number; pageSize: number; sums: { total: number; outstanding: number; collected: number } };
const FILTERS: Array<[string, string]> = [
  ["", "All sales"],
  ["OWING", "Owing"],
  ["PAID", "Paid"],
  ["VOIDED", "Voided"],
];

/** Every sale at this exhibition, by receipt number. */
const SalesTab = ({ exhibitionId, active, onChanged }: { exhibitionId: number; active: boolean; onChanged: () => void }) => {
  const [filter, setFilter] = useState("");
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<ExpoSale | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setSearch(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => setPage(1), [filter, search]);
  const qs = new URLSearchParams({
    page: String(page),
    ...(search ? { search } : {}),
    ...(filter === "VOIDED" ? { voided: "true" } : filter ? { status: filter } : {}),
  }).toString();
  const { data, setData, loading, reload } = useResource<List>(`${EXPO.sales(exhibitionId)}?${qs}`);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-3">
        <StatTile label="Sold" value={ugx(data?.sums.total ?? 0, { compact: true })} hint={filter || search ? "In this list" : undefined} />
        <StatTile label="Collected" value={ugx(data?.sums.collected ?? 0, { compact: true })} />
        <StatTile label="Owed" value={ugx(data?.sums.outstanding ?? 0, { compact: true })} />
      </div>
      <Card>
        <div className="flex flex-col gap-3 border-b border-line p-3 sm:flex-row sm:items-center sm:p-4">
          <div role="tablist" aria-label="Filter sales" className="flex gap-1 overflow-x-auto">
            {FILTERS.map(([v, l]) => (
              <button key={l} type="button" role="tab" aria-selected={filter === v} onClick={() => setFilter(v)} className={`h-9 flex-none rounded-lg px-3 text-[13px] font-medium ${filter === v ? "bg-brand text-white" : "text-brand-muted hover:bg-surface-2 hover:text-brand-ink"}`}>
                {l}
              </button>
            ))}
          </div>
          <SearchBox value={q} onChange={setQ} placeholder="Receipt no., customer or phone" label="Search sales" className="sm:ml-auto sm:max-w-xs" />
        </div>
        {loading && !data ? (
          <SkeletonRows rows={6} />
        ) : !data?.rows.length ? (
          <EmptyState
            icon={<FiShoppingCart className="h-5 w-5" />}
            title={search || filter ? "No sale matches" : "No sales yet"}
            action={
              active && !search && !filter ? (
                <Link to={`/exhibitions/pos?exhibition=${exhibitionId}`} className="inline-flex h-11 items-center gap-2 rounded-lg bg-brand px-4 text-sm font-medium text-white no-underline">
                  Open the till
                </Link>
              ) : undefined
            }
          />
        ) : (
          <ul className={`m-0 list-none divide-y divide-line p-0 ${loading ? "opacity-60" : ""}`}>
            {data.rows.map((s) => (
              <li key={s.id}>
                <button type="button" onClick={() => setOpen(s)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-left hover:bg-surface-2">
                  <span className="min-w-[200px] flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className={`font-mono text-sm font-semibold ${s.voided ? "text-brand-muted line-through" : "text-brand-ink"}`}>{s.receiptNumber ?? `#${s.id}`}</span>
                      <SaleStatus s={s} />
                    </span>
                    <span className="block truncate text-xs text-brand-muted">
                      {when(s.createdAt)} · {s.customer?.name ?? "Walk-in customer"} · {s.lines.length} line{s.lines.length === 1 ? "" : "s"} · {s.servedBy?.name}
                    </span>
                  </span>
                  <span className="text-right">
                    <span className="block font-semibold tabular-nums text-brand-ink">{ugx(s.total)}</span>
                    {s.balance > 0 && !s.voided && <span className="block text-xs text-[#B54708] dark:text-[#F0CF85]">{ugx(s.balance)} owed</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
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
      <SaleModal
        sale={open}
        onClose={() => setOpen(null)}
        onChanged={(s) => {
          setOpen(s);
          if (data) setData({ ...data, rows: data.rows.map((r) => (r.id === s.id ? s : r)) });
          void reload();
          onChanged();
        }}
      />
    </div>
  );
};

export default SalesTab;
