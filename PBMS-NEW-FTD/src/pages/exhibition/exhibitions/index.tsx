import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { FiCalendar, FiFlag, FiMapPin, FiPlus, FiShoppingCart } from "react-icons/fi";
import Button from "../../../ui/Button";
import { SearchBox } from "../../../ui/Field";
import { Badge, Card, EmptyState, PageHeader, SkeletonRows, StatTile, ugx } from "../../../ui/Page";
import ExhibitionForm from "./AddorModify";
import { dateRange, EXPO, STATUS, useResource, type ExpoListRow, type ExpoStatus } from "../api";

type List = { rows: ExpoListRow[]; counts: Partial<Record<ExpoStatus, number>>; totals: { revenue: number; expenses: number; outstanding: number; profit: number } };

const TABS: Array<[ExpoStatus | "", string]> = [
  ["", "All"],
  ["ACTIVE", "Open"],
  ["PLANNED", "Planned"],
  ["CLOSED", "Closed"],
];

/** All exhibitions, with what each one sold, spent and still holds. */
const ExhibitionManagement = () => {
  const nav = useNavigate();
  const [status, setStatus] = useState<ExpoStatus | "">("");
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSearch(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  const qs = new URLSearchParams({ ...(status ? { status } : {}), ...(search ? { search } : {}) }).toString();
  const { data, loading, error, reload } = useResource<List>(`${EXPO.list}${qs ? `?${qs}` : ""}`);
  const c = data?.counts ?? {};
  const all = (c.ACTIVE ?? 0) + (c.PLANNED ?? 0) + (c.CLOSED ?? 0);

  return (
    <div className="mx-auto max-w-7xl font-inter">
      <PageHeader
        title="Exhibitions"
        description="Each exhibition has its own store, till and expenses. Open one to manage it."
        actions={
          <>
            <Link to="/exhibitions/pos" className="inline-flex h-11 items-center gap-2 rounded-lg border border-line bg-surface px-4 text-sm font-medium text-brand-ink no-underline hover:bg-surface-2">
              <FiShoppingCart aria-hidden="true" /> Exhibition POS
            </Link>
            <Button icon={<FiPlus aria-hidden="true" />} onClick={() => setCreating(true)}>
              New exhibition
            </Button>
          </>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Open now" value={c.ACTIVE ?? 0} hint={`${c.PLANNED ?? 0} planned`} />
        <StatTile label="Sales" value={ugx(data?.totals.revenue ?? 0, { compact: true })} hint={status || search ? "In this list" : "All exhibitions"} />
        <StatTile label="Expenses" value={ugx(data?.totals.expenses ?? 0, { compact: true })} />
        <StatTile label="Sales less expenses" value={ugx(data?.totals.profit ?? 0, { compact: true })} hint={data?.totals.outstanding ? `${ugx(data.totals.outstanding)} still owed` : undefined} />
      </div>

      <Card>
        <div className="flex flex-col gap-3 border-b border-line p-3 sm:flex-row sm:items-center sm:p-4">
          <div role="tablist" aria-label="Status" className="flex gap-1 overflow-x-auto">
            {TABS.map(([v, l]) => (
              <button
                key={l}
                type="button"
                role="tab"
                aria-selected={status === v}
                onClick={() => setStatus(v)}
                className={`h-9 flex-none rounded-lg px-3 text-[13px] font-medium ${status === v ? "bg-brand text-white" : "text-brand-muted hover:bg-surface-2 hover:text-brand-ink"}`}
              >
                {l}
                {v ? (c[v] ? ` (${c[v]})` : "") : all ? ` (${all})` : ""}
              </button>
            ))}
          </div>
          <SearchBox value={q} onChange={setQ} placeholder="Name, venue or organiser" label="Search exhibitions" className="sm:ml-auto sm:max-w-xs" />
        </div>

        {error && !data ? (
          <EmptyState title="Couldn't load exhibitions" message={error} action={<Button variant="secondary" onClick={() => void reload()}>Try again</Button>} />
        ) : loading && !data ? (
          <SkeletonRows rows={5} />
        ) : !data?.rows.length ? (
          <EmptyState
            icon={<FiFlag className="h-5 w-5" />}
            title={search || status ? "No exhibition matches" : "No exhibitions yet"}
            message={search || status ? undefined : "Create one, move stock into its store, then open it to start selling."}
            action={!search && !status ? <Button icon={<FiPlus aria-hidden="true" />} onClick={() => setCreating(true)}>New exhibition</Button> : undefined}
          />
        ) : (
          <ul className={`m-0 grid list-none gap-3 p-3 sm:p-4 md:grid-cols-2 xl:grid-cols-3 ${loading ? "opacity-60" : ""}`}>
            {data.rows.map((e) => {
              const st = STATUS[e.status];
              const target = e.salesTarget ? Math.min(100, Math.round((e.stats.revenue / e.salesTarget) * 100)) : null;
              return (
                <li key={e.id}>
                  <Link
                    to={`/exhibitions/${e.id}`}
                    className="flex h-full flex-col rounded-xl border border-line bg-surface p-4 text-left no-underline shadow-card transition-colors hover:border-brand/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand"
                  >
                    <div className="flex items-start gap-2">
                      <p className="m-0 min-w-0 flex-1 font-display text-base font-semibold leading-snug text-brand-ink">{e.name}</p>
                      <Badge tone={st.tone}>{st.label}</Badge>
                    </div>
                    <p className="m-0 mt-1 flex items-center gap-1.5 text-xs text-brand-muted">
                      <FiMapPin aria-hidden="true" className="flex-none" />
                      <span className="truncate">
                        {e.location}
                        {e.boothNumber ? ` · Stand ${e.boothNumber}` : ""}
                      </span>
                    </p>
                    <p className="m-0 mt-0.5 flex items-center gap-1.5 text-xs text-brand-muted">
                      <FiCalendar aria-hidden="true" className="flex-none" /> {dateRange(e.startDate, e.endDate)}
                    </p>
                    <dl className="m-0 mt-4 grid grid-cols-3 gap-2 border-t border-line pt-3 text-xs">
                      <div>
                        <dt className="text-brand-muted">Sales</dt>
                        <dd className="m-0 font-semibold tabular-nums text-brand-ink">{ugx(e.stats.revenue, { compact: true })}</dd>
                      </div>
                      <div>
                        <dt className="text-brand-muted">Expenses</dt>
                        <dd className="m-0 font-semibold tabular-nums text-brand-ink">{ugx(e.stats.expenses, { compact: true })}</dd>
                      </div>
                      <div>
                        <dt className="text-brand-muted">Net</dt>
                        <dd className={`m-0 font-semibold tabular-nums ${e.stats.profit < 0 ? "text-[#B42318] dark:text-[#F2A29A]" : "text-[#1E7B43] dark:text-[#8FD6A8]"}`}>{ugx(e.stats.profit, { compact: true })}</dd>
                      </div>
                    </dl>
                    <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-brand-muted">
                      <span>{e.stats.sales} sale{e.stats.sales === 1 ? "" : "s"}</span>
                      <span>{e.stats.stockLines} item{e.stats.stockLines === 1 ? "" : "s"} in stock ({ugx(e.stats.stockValue, { compact: true })})</span>
                      {e.stats.outstanding > 0 && <span className="text-[#93600A] dark:text-[#F0CF85]">{ugx(e.stats.outstanding)} owed</span>}
                    </div>
                    {target !== null && (
                      <div className="mt-3" aria-label={`Sales target ${target}% reached`}>
                        <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
                          <div className="h-full rounded-full bg-brand" style={{ width: `${target}%` }} />
                        </div>
                        <p className="m-0 mt-1 text-[11px] text-brand-muted">{target}% of {ugx(e.salesTarget, { compact: true })} target</p>
                      </div>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <ExhibitionForm
        open={creating}
        exhibition={null}
        onClose={() => setCreating(false)}
        onSaved={(e) => {
          setCreating(false);
          nav(`/exhibitions/${e.id}`);
        }}
      />
    </div>
  );
};

export default ExhibitionManagement;
