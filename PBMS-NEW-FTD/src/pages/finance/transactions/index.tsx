import { useCallback, useEffect, useMemo, useState } from "react";
import { FiArrowDownLeft, FiArrowUpRight, FiEye, FiRefreshCw, FiRepeat } from "react-icons/fi";
import { apiRequest } from "../../../libs/apiConfig";
import { TransactionEndpoints } from "../../../endpoints/finance/FinanceEndpoints";
import type { IMarzTransaction, MarzPurpose, MarzStatus } from "../../../redux/types/finance";
import Button from "../../../ui/Button";
import Modal from "../../../ui/Modal";
import Combobox from "../../../ui/Combobox";
import { SearchBox } from "../../../ui/Field";
import { DatePicker } from "../../../ui/DateFields";
import { Badge, Card, EmptyState, PageHeader, SkeletonRows, StatTile, ugx } from "../../../ui/Page";
import { Facts, Table, Tabs, Td, Th, when } from "../../inventory/shared";

export const PURPOSE: Record<MarzPurpose, string> = {
  POS_SALE: "POS sale",
  CLUB_REGISTRATION: "Club registration",
  CLUB_ORDER: "Club order",
  WITHDRAWAL: "Withdrawal",
  SEND_MONEY: "Send money",
  CLUB_PAYOUT: "Club payout",
  BILL_PAYMENT: "Bill payment",
};

const STATUS: Record<MarzStatus, { label: string; tone: "good" | "warn" | "bad" | "neutral" }> = {
  PENDING: { label: "Pending", tone: "warn" },
  PROCESSING: { label: "Processing", tone: "warn" },
  COMPLETED: { label: "Completed", tone: "good" },
  FAILED: { label: "Failed", tone: "bad" },
  CANCELLED: { label: "Cancelled", tone: "bad" },
};

export const StatusBadge = ({ status }: { status: MarzStatus }) => {
  const s = STATUS[status] ?? STATUS.PENDING;
  return <Badge tone={s.tone}>{s.label}</Badge>;
};

type View = "all" | "OPEN" | "COMPLETED" | "FAILED";
type List = { rows: IMarzTransaction[]; total: number; page: number; pageSize: number; totals: { collected: number; paidOut: number; open: number; failed: number; completed: number } };

const who = (t: IMarzTransaction) => t.counterparty || t.phone || [t.bankName, t.accountNumber].filter(Boolean).join(" · ") || "—";
const isOpen = (t: IMarzTransaction) => t.status === "PENDING" || t.status === "PROCESSING";

/** Every MarzPay transaction: money collected and money paid out, successful or not. */
const TransactionsTable = () => {
  const [view, setView] = useState<View>("all");
  const [purpose, setPurpose] = useState("");
  const [direction, setDirection] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [list, setList] = useState<List | null>(null);
  const [loading, setLoading] = useState(false);
  const [balance, setBalance] = useState<{ configured: boolean; available?: number | null; error?: string } | null>(null);
  const [viewing, setViewing] = useState<IMarzTransaction | null>(null);
  const [checking, setChecking] = useState<number | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setSearch(query.trim()), 350);
    return () => clearTimeout(t);
  }, [query]);
  useEffect(() => setPage(1), [view, purpose, direction, from, to, search]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ page: String(page), pageSize: "25" });
      if (view === "OPEN") qs.set("status", "OPEN");
      else if (view === "COMPLETED") qs.set("status", "COMPLETED");
      else if (view === "FAILED") qs.set("status", "FAILED");
      if (purpose) qs.set("purpose", purpose);
      if (direction) qs.set("direction", direction);
      if (from) qs.set("from", from);
      if (to) qs.set("to", to);
      if (search) qs.set("search", search);
      const res = await apiRequest<{ data: List }>(`${TransactionEndpoints.listTransactions}?${qs}`, "GET");
      setList(res.data);
    } catch {
      setList((l) => l ?? { rows: [], total: 0, page: 1, pageSize: 25, totals: { collected: 0, paidOut: 0, open: 0, failed: 0, completed: 0 } });
    } finally {
      setLoading(false);
    }
  }, [page, view, purpose, direction, from, to, search]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    apiRequest<{ data: { configured: boolean; available?: number | null; error?: string } }>(TransactionEndpoints.marzBalance, "GET")
      .then((r) => setBalance(r.data))
      .catch(() => setBalance(null));
  }, []);

  // Keep open transactions fresh while the page is open.
  const hasOpen = useMemo(() => list?.rows.some(isOpen) ?? false, [list]);
  useEffect(() => {
    if (!hasOpen) return;
    const t = setInterval(() => void load(), 20_000);
    return () => clearInterval(t);
  }, [hasOpen, load]);

  const check = async (t: IMarzTransaction) => {
    setChecking(t.id);
    try {
      const res = await apiRequest<{ data: IMarzTransaction }>(TransactionEndpoints.refresh(t.id), "POST");
      setList((l) => (l ? { ...l, rows: l.rows.map((r) => (r.id === t.id ? { ...r, ...res.data } : r)) } : l));
      if (viewing?.id === t.id) setViewing((v) => (v ? { ...v, ...res.data } : v));
    } catch {
      /* the toast shows why */
    } finally {
      setChecking(null);
    }
  };

  const open = async (t: IMarzTransaction) => {
    setViewing(t);
    try {
      const res = await apiRequest<{ data: IMarzTransaction }>(TransactionEndpoints.details(t.id), "GET");
      setViewing(res.data);
    } catch {
      /* keep the row we have */
    }
  };

  const totals = list?.totals;
  const pages = list ? Math.max(1, Math.ceil(list.total / list.pageSize)) : 1;

  return (
    <div className="mx-auto max-w-7xl font-inter">
      <PageHeader
        title="Transactions"
        description="Every MarzPay transaction: POS mobile money, club payments, withdrawals, payouts and bills, successful or not."
        actions={<Button variant="secondary" icon={<FiRefreshCw aria-hidden="true" />} onClick={() => void load()} loading={loading}>Refresh</Button>}
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Collected" value={ugx(totals?.collected ?? 0, { compact: true })} hint="Completed, money in" />
        <StatTile label="Paid out" value={ugx(totals?.paidOut ?? 0, { compact: true })} hint="Completed, money out" />
        <StatTile label="In progress" value={totals?.open ?? 0} hint={`${totals?.failed ?? 0} failed or cancelled`} />
        <StatTile
          label="MarzPay balance"
          value={!balance ? "—" : !balance.configured ? "Not set up" : balance.available != null ? ugx(balance.available, { compact: true }) : "—"}
          hint={balance?.error ? "Couldn't reach MarzPay" : "Available to pay out"}
        />
      </div>

      <Card>
        <div className="flex flex-col gap-3 border-b border-line p-3 sm:p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
            <SearchBox value={query} onChange={setQuery} placeholder="Reference, phone, name, sale no." label="Search transactions" className="lg:max-w-xs" />
            <Combobox label="Type" hideLabel clearable value={purpose} onChange={setPurpose} options={Object.entries(PURPOSE).map(([value, label]) => ({ value, label }))} placeholder="All types" searchPlaceholder="Search types" className="lg:w-48" />
            <Combobox label="Direction" hideLabel clearable value={direction} onChange={setDirection} options={[{ value: "IN", label: "Money in" }, { value: "OUT", label: "Money out" }]} placeholder="In and out" className="lg:w-40" />
            <DatePicker label="From" value={from} onChange={setFrom} max={to || undefined} placeholder="From" className="lg:w-40" />
            <DatePicker label="To" value={to} onChange={setTo} min={from || undefined} placeholder="To" className="lg:w-40" />
          </div>
          <Tabs
            label="Status"
            value={view}
            onChange={setView}
            options={[
              { value: "all", label: "All" },
              { value: "OPEN", label: "In progress", count: totals?.open },
              { value: "COMPLETED", label: "Completed" },
              { value: "FAILED", label: "Failed", count: totals?.failed },
            ]}
          />
        </div>

        {loading && !list ? (
          <SkeletonRows rows={8} />
        ) : !list?.rows.length ? (
          <EmptyState icon={<FiRepeat className="h-5 w-5" />} title="No transactions" message={search || purpose || direction || from || to || view !== "all" ? "Nothing matches these filters." : "MarzPay payments and payouts will appear here."} />
        ) : (
          <>
            <Table head={<><Th>When</Th><Th>Type</Th><Th>With</Th><Th className="text-right">Amount</Th><Th>Status</Th><Th>By</Th><Th className="w-px text-right">Actions</Th></>}>
              {list.rows.map((t) => (
                <tr key={t.id} className="hover:bg-surface-2/60">
                  <Td className="whitespace-nowrap text-brand-muted">{when(t.createdAt)}</Td>
                  <Td>
                    <span className="flex items-center gap-2 whitespace-nowrap">
                      <span aria-hidden="true" className={`flex h-7 w-7 flex-none items-center justify-center rounded-full ${t.direction === "IN" ? "bg-[#E7F6EC] text-[#1E7B3C] dark:bg-[#123222] dark:text-[#7FD8A0]" : "bg-subtle text-brand-text"}`}>
                        {t.direction === "IN" ? <FiArrowDownLeft /> : <FiArrowUpRight />}
                      </span>
                      <span>
                        <span className="block font-medium">{PURPOSE[t.purpose] ?? t.purpose}</span>
                        {t.saleId && <span className="block text-xs text-brand-muted">Sale #{t.saleId}</span>}
                      </span>
                    </span>
                  </Td>
                  <Td>
                    <span className="block max-w-[220px] truncate">{who(t)}</span>
                    {t.failureReason && <span className="block max-w-[260px] truncate text-xs text-[#B42318] dark:text-[#F2A29A]" title={t.failureReason}>{t.failureReason}</span>}
                  </Td>
                  <Td className={`whitespace-nowrap text-right font-semibold tabular-nums ${t.direction === "IN" ? "text-[#1E7B3C] dark:text-[#7FD8A0]" : ""}`}>
                    {t.direction === "IN" ? "+" : "−"}{ugx(t.amount)}
                  </Td>
                  <Td><StatusBadge status={t.status} /></Td>
                  <Td className="whitespace-nowrap">{t.initiatedBy ?? (t.purpose.startsWith("CLUB_") && t.direction === "IN" ? "Member" : "—")}</Td>
                  <Td className="whitespace-nowrap text-right">
                    <div className="flex justify-end gap-1">
                      {isOpen(t) && <Button size="sm" variant="secondary" icon={<FiRefreshCw aria-hidden="true" />} loading={checking === t.id} onClick={() => void check(t)}>Check</Button>}
                      <Button size="sm" variant="ghost" icon={<FiEye aria-hidden="true" />} onClick={() => void open(t)}>View</Button>
                    </div>
                  </Td>
                </tr>
              ))}
            </Table>
            {pages > 1 && (
              <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-3 text-sm text-brand-muted">
                <span className="tabular-nums">Page {list.page} of {pages} · {list.total} transactions</span>
                <div className="flex gap-1">
                  <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="h-9 rounded-lg border border-line px-3 text-brand-ink hover:bg-surface-2 disabled:opacity-40">Previous</button>
                  <button type="button" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} className="h-9 rounded-lg border border-line px-3 text-brand-ink hover:bg-surface-2 disabled:opacity-40">Next</button>
                </div>
              </div>
            )}
          </>
        )}
      </Card>

      <Modal
        open={!!viewing}
        onClose={() => setViewing(null)}
        size="lg"
        title={viewing ? `${PURPOSE[viewing.purpose] ?? viewing.purpose} · ${ugx(viewing.amount)}` : ""}
        description={viewing ? when(viewing.createdAt) : undefined}
        footer={
          <>
            {viewing && isOpen(viewing) && <Button variant="secondary" icon={<FiRefreshCw aria-hidden="true" />} loading={checking === viewing.id} onClick={() => void check(viewing)}>Check with MarzPay</Button>}
            <Button variant="secondary" onClick={() => setViewing(null)}>Close</Button>
          </>
        }
      >
        {viewing && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={viewing.status} />
              <Badge tone={viewing.direction === "IN" ? "good" : "neutral"}>{viewing.direction === "IN" ? "Money in" : "Money out"}</Badge>
            </div>
            {viewing.failureReason && <p className="m-0 rounded-lg bg-[#FDECEA] px-3 py-2 text-sm text-[#B42318] dark:bg-[#381B19] dark:text-[#F2A29A]">{viewing.failureReason}</p>}
            <Facts
              rows={[
                ["Amount", ugx(viewing.amount)],
                ["MarzPay charge", viewing.charge != null ? ugx(viewing.charge) : "—"],
                ["With", who(viewing)],
                ["Phone", viewing.phone ?? "—"],
                ...(viewing.bankName ? ([["Bank", `${viewing.bankName}${viewing.accountNumber ? ` · ${viewing.accountNumber}` : ""}`]] as Array<[string, string]>) : []),
                ["Description", viewing.description ?? "—"],
                ["Started by", viewing.initiatedBy ?? "—"],
                ["Finished", viewing.completedAt ? when(viewing.completedAt) : "Not yet"],
                ["Our reference", <span className="font-mono text-xs">{viewing.reference}</span>],
                ["MarzPay reference", <span className="font-mono text-xs">{viewing.marzId ?? "—"}</span>],
                ["Provider transaction", <span className="font-mono text-xs">{viewing.providerTransactionId ?? "—"}</span>],
                ...(viewing.saleId ? ([["Sale", `#${viewing.saleId}`]] as Array<[string, string]>) : []),
              ]}
            />
            {(viewing.lastResponse != null || viewing.callbackPayload != null) && (
              <details className="rounded-lg border border-line p-3 text-sm">
                <summary className="cursor-pointer font-medium text-brand-ink">MarzPay responses (for support)</summary>
                <pre className="m-0 mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-all rounded bg-surface-2 p-2 text-xs text-ink-soft">
                  {JSON.stringify({ lastResponse: viewing.lastResponse ?? null, callback: viewing.callbackPayload ?? null }, null, 2)}
                </pre>
              </details>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
};

export default TransactionsTable;
