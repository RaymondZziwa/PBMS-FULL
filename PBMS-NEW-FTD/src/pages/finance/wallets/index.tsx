import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { FiCreditCard, FiEdit2, FiMoreVertical, FiPlus, FiSend, FiTrash2, FiUpload } from "react-icons/fi";
import useWallets from "../../../hooks/finance/useWallets";
import { apiRequest } from "../../../libs/apiConfig";
import { WalletEndpoints } from "../../../endpoints/finance/FinanceEndpoints";
import type { IWallet } from "../../../redux/types/finance";
import Button from "../../../ui/Button";
import Modal from "../../../ui/Modal";
import Popover from "../../../ui/Popover";
import { TextField } from "../../../ui/Field";
import { Badge, Card, EmptyState, PageHeader, SkeletonRows, StatTile, ugx } from "../../../ui/Page";
import { useConfirm } from "../../../ui/ConfirmDialog";
import { apiError, num } from "../../inventory/shared";
import { SendMoneyForm, WithdrawForm } from "./moneyForms";

type MenuItem = { label: string; icon?: ReactNode; danger?: boolean; run: () => void };

const WalletMenu = ({ wallet, items }: { wallet: IWallet; items: MenuItem[] }) => {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button ref={ref} type="button" aria-label={`More for ${wallet.name}`} aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex h-8 w-8 items-center justify-center rounded-lg text-brand-muted hover:bg-surface-2">
        <FiMoreVertical aria-hidden="true" />
      </button>
      <Popover open={open} anchorRef={ref} onClose={() => setOpen(false)} matchWidth={false}>
        <div role="menu" className="w-64 py-1 text-sm">
          {items.map((it) => (
            <button key={it.label} type="button" role="menuitem" onClick={() => { setOpen(false); it.run(); }} className={`flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-surface-2 ${it.danger ? "text-[#C0362C]" : "text-brand-ink"}`}>
              {it.icon}
              {it.label}
            </button>
          ))}
        </div>
      </Popover>
    </>
  );
};

/** Internal wallets: money received through MarzPay, and paying out of it. */
const WalletTable = () => {
  const confirm = useConfirm();
  const { data, loading, upsert, remove, refresh } = useWallets();
  const wallets = (data ?? []) as IWallet[];
  const [editing, setEditing] = useState<IWallet | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState({ name: "", purpose: "" });
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [saving, setSaving] = useState(false);
  const [withdrawing, setWithdrawing] = useState<IWallet | null>(null);
  const [sending, setSending] = useState<IWallet | null>(null);

  useEffect(() => {
    void refresh();
    // balances change all the time; always load fresh here
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!formOpen) return;
    setForm({ name: editing?.name ?? "", purpose: editing?.purpose ?? "" });
    setErrors({});
  }, [formOpen, editing]);

  const total = wallets.reduce((a, w) => a + num(w.balance), 0);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return setErrors({ name: "Enter the wallet name." });
    if (editing && !(await confirm({ title: `Save ${editing.name}?`, confirmLabel: "Save" }))) return;
    setSaving(true);
    try {
      const res = await apiRequest<{ data: IWallet }>(editing ? WalletEndpoints.updateWallet(editing.id) : WalletEndpoints.createWallet, editing ? "PATCH" : "POST", { name: form.name.trim(), purpose: form.purpose.trim() });
      upsert(res.data);
      setFormOpen(false);
    } catch (err) {
      const { field, message } = apiError(err);
      if (field && message) setErrors({ [field]: message });
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (w: IWallet, role: "sales" | "tickets") => {
    const on = role === "sales" ? w.isForSales : w.isForTickets;
    const what = role === "sales" ? "POS mobile money" : "ticket payments";
    const ok = await confirm({
      title: on ? `Stop sending ${what} to ${w.name}?` : `Send ${what} to ${w.name}?`,
      message: on ? `New ${what} won't be counted in any wallet until you choose one.` : `Only one wallet receives ${what}; any other wallet stops receiving them.`,
      confirmLabel: on ? "Stop" : "Use this wallet",
    });
    if (!ok) return;
    await apiRequest(role === "sales" ? WalletEndpoints.toggleWalletIsForSales(w.id) : WalletEndpoints.toggleWalletIsForTickets(w.id), "POST");
    await refresh();
  };

  const del = async (w: IWallet) => {
    await confirm({
      title: `Delete ${w.name}?`,
      message: "Only an empty wallet with no history and no role can be deleted.",
      tone: "danger",
      confirmLabel: "Delete",
      onConfirm: async () => {
        await apiRequest(WalletEndpoints.deleteWallet(w.id), "DELETE");
        remove(w.id);
      },
    });
  };

  const done = () => {
    setWithdrawing(null);
    setSending(null);
    void refresh();
  };

  return (
    <div className="mx-auto max-w-6xl font-inter">
      <PageHeader
        title="Wallets"
        description="What PBMS has received through MarzPay, by purpose. Withdraw to a verified channel or send mobile money from here."
        actions={<Button icon={<FiPlus aria-hidden="true" />} onClick={() => { setEditing(null); setFormOpen(true); }}>Add wallet</Button>}
      />
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatTile label="Total in wallets" value={ugx(total)} />
        <StatTile label="Sales wallet" value={wallets.find((w) => w.isForSales)?.name ?? "None chosen"} hint="Receives POS mobile money" />
        <StatTile label="Tickets wallet" value={wallets.find((w) => w.isForTickets)?.name ?? "None chosen"} hint="Receives event ticket payments" />
      </div>
      <Card>
        {loading && !wallets.length ? (
          <SkeletonRows rows={3} />
        ) : !wallets.length ? (
          <EmptyState icon={<FiCreditCard className="h-5 w-5" />} title="No wallets yet" action={<Button icon={<FiPlus aria-hidden="true" />} onClick={() => { setEditing(null); setFormOpen(true); }}>Add wallet</Button>} />
        ) : (
          <ul className="m-0 grid list-none grid-cols-1 gap-3 p-3 sm:grid-cols-2 sm:p-4 lg:grid-cols-3">
            {wallets.map((w) => (
              <li key={w.id} className="flex flex-col rounded-xl border border-line bg-surface p-4">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="m-0 truncate font-semibold text-brand-ink">{w.name}</p>
                    {w.purpose && <p className="m-0 line-clamp-2 text-sm text-brand-muted">{w.purpose}</p>}
                  </div>
                  {!w.isForClub && (
                    <WalletMenu
                      wallet={w}
                      items={[
                        { label: "Edit", icon: <FiEdit2 aria-hidden="true" />, run: () => { setEditing(w); setFormOpen(true); } },
                        { label: w.isForSales ? "Stop receiving POS payments" : "Receive POS payments here", run: () => void toggle(w, "sales") },
                        { label: w.isForTickets ? "Stop receiving ticket payments" : "Receive ticket payments here", run: () => void toggle(w, "tickets") },
                        { label: "Delete", icon: <FiTrash2 aria-hidden="true" />, danger: true, run: () => void del(w) },
                      ]}
                    />
                  )}
                </div>
                <p className="m-0 mt-3 font-display text-2xl font-semibold tabular-nums text-brand-ink">{ugx(w.balance)}</p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {w.isForSales && <Badge tone="brand">POS payments</Badge>}
                  {w.isForTickets && <Badge tone="brand">Ticket payments</Badge>}
                  {w.isForClub && <Badge tone="brand">Monk Club</Badge>}
                </div>
                <div className="mt-4 flex gap-2 border-t border-line pt-3">
                  <Button size="sm" icon={<FiUpload aria-hidden="true" />} onClick={() => setWithdrawing(w)} disabled={num(w.balance) <= 0} className="flex-1">Withdraw</Button>
                  <Button size="sm" variant="secondary" icon={<FiSend aria-hidden="true" />} onClick={() => setSending(w)} disabled={num(w.balance) <= 0 || !!w.isForClub} className="flex-1">Send money</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        locked={saving}
        size="sm"
        title={editing ? `Edit ${editing.name}` : "Add wallet"}
        footer={<><Button variant="secondary" onClick={() => setFormOpen(false)} disabled={saving}>Cancel</Button><Button type="submit" form="wallet-form" loading={saving}>{editing ? "Save" : "Add wallet"}</Button></>}
      >
        <form id="wallet-form" onSubmit={submit} noValidate className="space-y-4">
          <TextField label="Name" required data-autofocus value={form.name} onChange={(v) => { setForm((f) => ({ ...f, name: v })); setErrors({}); }} error={errors.name} maxLength={120} />
          <TextField label="Purpose" value={form.purpose} onChange={(v) => setForm((f) => ({ ...f, purpose: v }))} maxLength={191} placeholder="e.g. Event ticket money" />
        </form>
      </Modal>

      <WithdrawForm open={!!withdrawing} wallet={withdrawing} onClose={() => setWithdrawing(null)} onDone={done} />
      <SendMoneyForm open={!!sending} wallet={sending} onClose={() => setSending(null)} onDone={done} />
    </div>
  );
};

export default WalletTable;
