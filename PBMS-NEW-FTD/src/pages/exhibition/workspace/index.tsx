import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { FiArrowLeft, FiCalendar, FiEdit2, FiLock, FiMapPin, FiPlay, FiShoppingCart, FiTrash2, FiUnlock } from "react-icons/fi";
import { apiRequest } from "../../../libs/apiConfig";
import useStores from "../../../hooks/inventory/useStores";
import Button from "../../../ui/Button";
import Modal from "../../../ui/Modal";
import Combobox from "../../../ui/Combobox";
import { Segmented, TextField } from "../../../ui/Field";
import { Badge, Card, EmptyState, SkeletonRows } from "../../../ui/Page";
import { useConfirm } from "../../../ui/ConfirmDialog";
import ExhibitionForm from "../exhibitions/AddorModify";
import Overview from "./Overview";
import StoreTab from "./StoreTab";
import SalesTab from "./SalesTab";
import ExpensesTab from "./ExpensesTab";
import HistoryTab from "./HistoryTab";
import { apiError, dateRange, EXPO, STATUS, useResource, type Dashboard } from "../api";

const TABS = [
  ["overview", "Overview"],
  ["store", "Store & stock"],
  ["sales", "Sales"],
  ["expenses", "Expenses"],
  ["history", "Stock history"],
] as const;
type Tab = (typeof TABS)[number][0];

/** Close the exhibition: what happens to the stock left at the stand. */
const CloseModal = ({ open, d, onClose, onClosed }: { open: boolean; d: Dashboard; onClose: () => void; onClosed: () => void }) => {
  const { data: stores } = useStores();
  const [choice, setChoice] = useState<"return" | "keep">("return");
  const [toStore, setToStore] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setChoice(d.stock.lines ? "return" : "keep");
    setToStore(d.store.sourceStore ? String(d.store.sourceStore.id) : "");
    setNote("");
    setError(null);
  }, [open, d.stock.lines, d.store.sourceStore]);
  const submit = async () => {
    if (choice === "return" && d.stock.lines && !toStore) return setError("Choose where the stock goes back to.");
    setBusy(true);
    try {
      await apiRequest(EXPO.close(d.exhibition.id), "POST", { returnStock: choice === "return" && d.stock.lines > 0, keepStock: choice === "keep", toStoreId: toStore ? Number(toStore) : undefined, note: note.trim() || null });
      onClosed();
    } catch (e) {
      setError(apiError(e).message ?? null);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      locked={busy}
      title={`Close ${d.exhibition.name}?`}
      description="The till stops selling. Sales, expenses and history stay. An administrator can reopen it."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy} icon={<FiLock aria-hidden="true" />}>
            Close exhibition
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {d.totals.outstanding > 0 && (
          <p className="m-0 rounded-lg border border-[#F8E1B4] bg-[#FEF4E2] px-3 py-2 text-sm text-[#93600A] dark:border-[#4A3A17] dark:bg-[#33280F] dark:text-[#F0CF85]">
            Customers still owe {new Intl.NumberFormat("en-UG").format(d.totals.outstanding)} UGX. You can still take their payments after closing.
          </p>
        )}
        {d.stock.lines > 0 ? (
          <>
            <Segmented
              label={`${d.stock.lines} item${d.stock.lines === 1 ? " is" : "s are"} still at the stand`}
              value={choice}
              onChange={setChoice}
              options={[
                { value: "return", label: "Return to a main store" },
                { value: "keep", label: "Leave them there" },
              ]}
            />
            {choice === "return" && (
              <Combobox label="Return to" required value={toStore} onChange={setToStore} error={error} options={(stores ?? []).map((s) => ({ value: String(s.id), label: s.name, hint: s.branch?.name }))} placeholder="Choose a main store" />
            )}
          </>
        ) : (
          <p className="m-0 text-sm text-brand-muted">No stock is left at the stand.</p>
        )}
        <TextField label="Closing note" value={note} onChange={setNote} placeholder="Optional: how it went, what to do next time" maxLength={500} error={choice === "keep" ? error : undefined} />
      </div>
    </Modal>
  );
};

/** One exhibition: overview, its own store, sales, expenses and stock history. */
const ExhibitionWorkspace = () => {
  const { id } = useParams();
  const exhibitionId = Number(id);
  const nav = useNavigate();
  const confirm = useConfirm();
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find(([k]) => k === params.get("tab"))?.[0] ?? "overview") as Tab;
  const setTab = (t: Tab) => setParams(t === "overview" ? {} : { tab: t }, { replace: true });
  const { data: d, loading, error, reload } = useResource<Dashboard>(Number.isInteger(exhibitionId) && exhibitionId > 0 ? EXPO.one(exhibitionId) : null);
  const [editing, setEditing] = useState(false);
  const [closing, setClosing] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!Number.isInteger(exhibitionId) || exhibitionId <= 0) return <EmptyState title="Exhibition not found" />;
  if (error && !d)
    return (
      <Card className="mx-auto max-w-xl">
        <EmptyState title="Couldn't open this exhibition" message={error} action={<Link to="/exhibitions" className="text-brand-text">Back to exhibitions</Link>} />
      </Card>
    );
  if (!d)
    return (
      <div className="mx-auto max-w-7xl">
        <Card>
          <SkeletonRows rows={6} />
        </Card>
      </div>
    );

  const e = d.exhibition;
  const st = STATUS[e.status];

  const open = async () => {
    const ok = await confirm({
      title: e.status === "CLOSED" ? `Reopen ${e.name}?` : `Open ${e.name} for sales?`,
      message: d.stock.lines ? "The exhibition POS can sell from its store straight away." : "There is no stock at the stand yet. You can still open it and move stock in after.",
      confirmLabel: e.status === "CLOSED" ? "Reopen" : "Open for sales",
      onConfirm: () => apiRequest(EXPO.open(e.id), "POST"),
    });
    if (ok) void reload();
  };
  const remove = async () => {
    const ok = await confirm({
      title: `Delete ${e.name}?`,
      message: "Its expenses and stock history are deleted too. Exhibitions with sales can't be deleted: close them instead.",
      tone: "danger",
      onConfirm: async () => {
        setBusy(true);
        try {
          await apiRequest(EXPO.one(e.id), "DELETE");
        } finally {
          setBusy(false);
        }
      },
    });
    if (ok) nav("/exhibitions");
  };

  return (
    <div className="mx-auto max-w-7xl font-inter">
      <Link to="/exhibitions" className="mb-3 inline-flex items-center gap-1.5 text-sm text-brand-muted no-underline hover:text-brand-ink">
        <FiArrowLeft aria-hidden="true" /> All exhibitions
      </Link>
      <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="m-0 font-display text-2xl font-semibold tracking-tight text-brand-ink">{e.name}</h1>
            <Badge tone={st.tone}>{st.label}</Badge>
          </div>
          <p className="m-0 mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-brand-muted">
            <span className="inline-flex items-center gap-1.5">
              <FiMapPin aria-hidden="true" />
              {e.location}
              {e.boothNumber ? ` · Stand ${e.boothNumber}` : ""}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <FiCalendar aria-hidden="true" />
              {dateRange(e.startDate, e.endDate)}
            </span>
            {e.organizer && <span>By {e.organizer}</span>}
          </p>
          {e.description && <p className="m-0 mt-1 max-w-2xl text-sm text-ink-soft">{e.description}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {e.status === "ACTIVE" && (
            <Link to={`/exhibitions/pos?exhibition=${e.id}`} className="inline-flex h-11 items-center gap-2 rounded-lg bg-brand px-4 text-sm font-medium text-white no-underline hover:bg-brand-dark">
              <FiShoppingCart aria-hidden="true" /> Open the till
            </Link>
          )}
          {e.status !== "ACTIVE" && (
            <Button icon={e.status === "CLOSED" ? <FiUnlock aria-hidden="true" /> : <FiPlay aria-hidden="true" />} onClick={open}>
              {e.status === "CLOSED" ? "Reopen" : "Open for sales"}
            </Button>
          )}
          {e.status !== "CLOSED" && (
            <Button variant="secondary" icon={<FiLock aria-hidden="true" />} onClick={() => setClosing(true)}>
              Close
            </Button>
          )}
          <Button variant="secondary" icon={<FiEdit2 aria-hidden="true" />} onClick={() => setEditing(true)}>
            Edit
          </Button>
          {d.totals.sales === 0 && d.totals.voided === 0 && (
            <Button variant="ghost" icon={<FiTrash2 aria-hidden="true" />} onClick={remove} loading={busy} aria-label="Delete exhibition" className="text-[#C0362C]" />
          )}
        </div>
      </div>

      {e.status === "CLOSED" && (
        <p className="m-0 mb-4 rounded-lg border border-line bg-surface-2 px-4 py-3 text-sm text-ink-soft">
          Closed {e.closedAt ? new Date(e.closedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : ""}. {e.closingNote ?? ""}
        </p>
      )}

      <div role="tablist" aria-label="Exhibition sections" className="mb-4 flex gap-1 overflow-x-auto border-b border-line">
        {TABS.map(([k, l]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={`-mb-px h-11 flex-none border-b-2 px-4 text-sm font-medium transition-colors ${tab === k ? "border-brand text-brand-text" : "border-transparent text-brand-muted hover:text-brand-ink"}`}
          >
            {l}
          </button>
        ))}
      </div>

      <div className={loading ? "opacity-90" : ""}>
        {tab === "overview" && <Overview d={d} />}
        {tab === "store" && <StoreTab exhibitionId={e.id} closed={e.status === "CLOSED"} onChanged={() => void reload()} />}
        {tab === "sales" && <SalesTab exhibitionId={e.id} active={e.status === "ACTIVE"} onChanged={() => void reload()} />}
        {tab === "expenses" && <ExpensesTab exhibitionId={e.id} closed={e.status === "CLOSED"} onChanged={() => void reload()} />}
        {tab === "history" && <HistoryTab exhibitionId={e.id} />}
      </div>

      {e.notes && tab === "overview" && (
        <Card className="mt-4 p-4 sm:p-5">
          <h3 className="m-0 mb-2 text-xs font-semibold uppercase tracking-wider text-brand-muted">Notes</h3>
          <p className="m-0 whitespace-pre-line text-sm text-ink-soft">{e.notes}</p>
        </Card>
      )}

      <ExhibitionForm
        open={editing}
        exhibition={e}
        staff={d.store.staff.map((s) => s.id)}
        sourceStoreId={d.store.sourceStore?.id ?? null}
        onClose={() => setEditing(false)}
        onSaved={() => {
          setEditing(false);
          void reload();
        }}
      />
      <CloseModal
        open={closing}
        d={d}
        onClose={() => setClosing(false)}
        onClosed={() => {
          setClosing(false);
          void reload();
        }}
      />
    </div>
  );
};

export default ExhibitionWorkspace;
