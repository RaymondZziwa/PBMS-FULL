import { useEffect, useMemo, useState, type FormEvent } from "react";
import { FiCheckCircle, FiEdit2, FiPlus, FiSend, FiShield, FiSmartphone, FiTrash2 } from "react-icons/fi";
import { BsBank } from "react-icons/bs";
import useChannels from "../../../hooks/finance/useChannels";
import { apiRequest } from "../../../libs/apiConfig";
import { ChannelEndpoints } from "../../../endpoints/finance/FinanceEndpoints";
import type { IChannel, ISupportedBanks } from "../../../redux/types/finance";
import Button from "../../../ui/Button";
import Modal from "../../../ui/Modal";
import Combobox from "../../../ui/Combobox";
import { Segmented, TextField } from "../../../ui/Field";
import { Badge, Card, EmptyState, PageHeader, SkeletonRows } from "../../../ui/Page";
import { useConfirm } from "../../../ui/ConfirmDialog";
import { apiError } from "../../inventory/shared";

type Kind = "BANK_TRANSFER" | "MOBILE_MONEY";
type Form = { type: Kind; name: string; phoneNumber: string; bank: string; accountNumber: string };

const used = (c: IChannel) => (c._count ? c._count.WithdrawHistory + c._count.TransactionHistory : 0);
const detail = (c: IChannel) => (c.type === "MOBILE_MONEY" ? c.phoneNumber ?? "" : [c.bank, c.accountNumber].filter(Boolean).join(" · "));

/** Bank accounts and mobile money numbers that wallets can pay out to. */
const ChannelTable = () => {
  const confirm = useConfirm();
  const { data, loading, upsert, remove } = useChannels();
  const channels = (data ?? []) as IChannel[];
  const [banks, setBanks] = useState<ISupportedBanks[]>([]);
  const [banksError, setBanksError] = useState<string | null>(null);
  const [editing, setEditing] = useState<IChannel | null>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<Form>({ type: "BANK_TRANSFER", name: "", phoneNumber: "", bank: "", accountNumber: "" });
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [saving, setSaving] = useState(false);
  const [verifying, setVerifying] = useState<IChannel | null>(null);
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [bankBusy, setBankBusy] = useState<number | null>(null);

  useEffect(() => {
    if (!open || banks.length) return;
    apiRequest<{ data: ISupportedBanks[] }>(ChannelEndpoints.getSupportedBanks, "GET")
      .then((r) => setBanks(Array.isArray(r.data) ? r.data : []))
      .catch(() => setBanksError("Couldn't load MarzPay's bank list. Type the bank name exactly as MarzPay knows it."));
  }, [open, banks.length]);

  useEffect(() => {
    if (!open) return;
    setForm(editing ? { type: editing.type, name: editing.name, phoneNumber: editing.phoneNumber ?? "", bank: editing.bank ?? "", accountNumber: editing.accountNumber ?? "" } : { type: "BANK_TRANSFER", name: "", phoneNumber: "", bank: "", accountNumber: "" });
    setErrors({});
  }, [open, editing]);

  const bankOptions = useMemo(() => {
    const names = banks.map((b) => b.name).filter(Boolean);
    if (form.bank && !names.includes(form.bank)) names.unshift(form.bank);
    return names.map((n) => ({ value: n, label: n }));
  }, [banks, form.bank]);

  const set = <K extends keyof Form>(k: K) => (v: Form[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setErrors((e) => ({ ...e, [k]: undefined }));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!form.name.trim()) errs.name = form.type === "BANK_TRANSFER" ? "Enter the account name." : "Enter the name on the number.";
    if (form.type === "MOBILE_MONEY" && !/^(\+?256|0)?7\d{8}$/.test(form.phoneNumber.replace(/\s+/g, ""))) errs.phoneNumber = "Enter an MTN or Airtel Uganda number.";
    if (form.type === "BANK_TRANSFER") {
      if (!form.bank.trim()) errs.bank = "Choose the bank.";
      if (!form.accountNumber.trim()) errs.accountNumber = "Enter the account number.";
    }
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const body = form.type === "MOBILE_MONEY" ? { type: form.type, name: form.name.trim(), phoneNumber: form.phoneNumber.trim() } : { type: form.type, name: form.name.trim(), bank: form.bank.trim(), accountNumber: form.accountNumber.trim() };

    if (editing) {
      const moved = form.type !== editing.type || (form.type === "MOBILE_MONEY" ? form.phoneNumber.trim() !== (editing.phoneNumber ?? "") : form.bank !== (editing.bank ?? "") || form.accountNumber.trim() !== (editing.accountNumber ?? ""));
      const ok = await confirm({ title: `Save ${editing.name}?`, message: moved && editing.isVerified ? "The number or account changed, so it will need verifying again before money can be sent to it." : undefined, confirmLabel: "Save" });
      if (!ok) return;
    }
    setSaving(true);
    try {
      const res = await apiRequest<{ data: IChannel }>(editing ? ChannelEndpoints.updateChannel(editing.id) : ChannelEndpoints.createChannel, editing ? "PATCH" : "POST", body);
      upsert(res.data);
      setOpen(false);
    } catch (err) {
      const { field, message } = apiError(err);
      if (field && message) setErrors({ [field]: message });
    } finally {
      setSaving(false);
    }
  };

  const del = async (c: IChannel) => {
    if (used(c)) {
      await confirm({ title: `${c.name} can't be deleted`, message: "Money has been paid out to it, so it stays for the records.", confirmLabel: "OK" });
      return;
    }
    await confirm({
      title: `Delete ${c.name}?`,
      message: "Wallets will no longer be able to pay out to it.",
      tone: "danger",
      confirmLabel: "Delete",
      onConfirm: async () => {
        await apiRequest(ChannelEndpoints.deleteChannel(c.id), "DELETE");
        remove(c.id);
      },
    });
  };

  const verify = async (c: IChannel) => {
    if (c.type === "BANK_TRANSFER") {
      const ok = await confirm({ title: `Verify ${c.name}?`, message: `MarzPay checks account ${c.accountNumber} at ${c.bank} and fills in the name the bank has for it.`, confirmLabel: "Verify" });
      if (!ok) return;
      setBankBusy(c.id);
      try {
        const res = await apiRequest<{ data: IChannel }>(ChannelEndpoints.verifyBankTransfer(c.id), "GET");
        if (res?.data) upsert(res.data);
      } catch {
        /* toast shows the reason */
      } finally {
        setBankBusy(null);
      }
      return;
    }
    setVerifying(c);
    setCode("");
    setCodeSent(false);
    setErrors({});
  };

  const sendCode = async () => {
    if (!verifying) return;
    setBusy(true);
    try {
      await apiRequest(ChannelEndpoints.requestMobileVerificationCode(verifying.id), "GET");
      setCodeSent(true);
    } catch {
      /* toast */
    } finally {
      setBusy(false);
    }
  };

  const checkCode = async (e: FormEvent) => {
    e.preventDefault();
    if (!verifying) return;
    if (!/^\d{6}$/.test(code)) return setErrors({ code: "Enter the 6-digit code." });
    setBusy(true);
    try {
      const res = await apiRequest<{ data: IChannel }>(ChannelEndpoints.verifyMobileMoney(verifying.id), "POST", { code });
      if (res?.data) upsert(res.data);
      setVerifying(null);
    } catch (err) {
      const { message } = apiError(err);
      setErrors({ code: message ?? "That code didn't work." });
    } finally {
      setBusy(false);
    }
  };

  const start = (c: IChannel | null) => {
    setEditing(c);
    setOpen(true);
  };

  return (
    <div className="mx-auto max-w-6xl font-inter">
      <PageHeader title="Withdraw channels" description="Bank accounts and mobile money numbers wallets can pay out to. Each must be verified first." actions={<Button icon={<FiPlus aria-hidden="true" />} onClick={() => start(null)}>Add channel</Button>} />
      <Card>
        {loading && !channels.length ? (
          <SkeletonRows rows={4} />
        ) : !channels.length ? (
          <EmptyState icon={<BsBank className="h-5 w-5" />} title="No withdraw channels yet" message="Add the company bank account or a mobile money number to pay out to." action={<Button icon={<FiPlus aria-hidden="true" />} onClick={() => start(null)}>Add channel</Button>} />
        ) : (
          <ul className="m-0 grid list-none grid-cols-1 gap-3 p-3 sm:grid-cols-2 sm:p-4 lg:grid-cols-3">
            {channels.map((c) => (
              <li key={c.id} className="flex flex-col rounded-xl border border-line bg-surface p-4">
                <div className="flex items-start gap-3">
                  <span aria-hidden="true" className="flex h-10 w-10 flex-none items-center justify-center rounded-lg bg-subtle text-brand-text">{c.type === "MOBILE_MONEY" ? <FiSmartphone /> : <BsBank />}</span>
                  <div className="min-w-0 flex-1">
                    <p className="m-0 truncate font-semibold text-brand-ink">{c.name}</p>
                    <p className="m-0 truncate text-sm text-brand-muted">{detail(c)}</p>
                  </div>
                  {c.isVerified ? <Badge tone="good"><FiCheckCircle aria-hidden="true" /> Verified</Badge> : <Badge tone="warn">Not verified</Badge>}
                </div>
                <div className="mt-4 flex gap-2 border-t border-line pt-3">
                  {!c.isVerified && <Button size="sm" icon={<FiShield aria-hidden="true" />} onClick={() => void verify(c)} loading={bankBusy === c.id} className="flex-1">Verify</Button>}
                  <Button size="sm" variant="secondary" icon={<FiEdit2 aria-hidden="true" />} onClick={() => start(c)} className="flex-1">Edit</Button>
                  <Button size="sm" variant="secondary" icon={<FiTrash2 aria-hidden="true" />} onClick={() => void del(c)} aria-label={`Delete ${c.name}`} className="text-[#C0362C]" />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        locked={saving}
        size="md"
        title={editing ? `Edit ${editing.name}` : "Add withdraw channel"}
        footer={<><Button variant="secondary" onClick={() => setOpen(false)} disabled={saving}>Cancel</Button><Button type="submit" form="channel-form" loading={saving}>{editing ? "Save" : "Add channel"}</Button></>}
      >
        <form id="channel-form" onSubmit={submit} noValidate className="space-y-4">
          <Segmented label="Type" required value={form.type} onChange={set("type")} options={[{ value: "BANK_TRANSFER", label: "Bank account" }, { value: "MOBILE_MONEY", label: "Mobile money" }]} />
          {form.type === "BANK_TRANSFER" ? (
            <>
              <Combobox label="Bank" required value={form.bank} onChange={set("bank")} options={bankOptions} searchPlaceholder="Search banks" error={errors.bank} hint={banksError ?? undefined} emptyText={banksError ?? "Loading banks…"} />
              <TextField label="Account number" required inputMode="numeric" value={form.accountNumber} onChange={(v) => set("accountNumber")(v.replace(/\s+/g, ""))} error={errors.accountNumber} maxLength={30} />
              <TextField label="Account name" required value={form.name} onChange={set("name")} error={errors.name} maxLength={160} hint="Verifying replaces it with the name the bank has." />
            </>
          ) : (
            <>
              <TextField label="Phone number" type="tel" required value={form.phoneNumber} onChange={set("phoneNumber")} error={errors.phoneNumber} placeholder="07XX XXX XXX" maxLength={16} />
              <TextField label="Name on the number" required value={form.name} onChange={set("name")} error={errors.name} maxLength={160} />
            </>
          )}
        </form>
      </Modal>

      <Modal
        open={!!verifying}
        onClose={() => setVerifying(null)}
        locked={busy}
        size="sm"
        title={verifying ? `Verify ${verifying.name}` : ""}
        description={verifying ? `We send a code by SMS to ${verifying.phoneNumber}.` : undefined}
        footer={
          codeSent ? (
            <><Button variant="ghost" onClick={() => void sendCode()} disabled={busy}>Send again</Button><Button type="submit" form="code-form" loading={busy}>Verify</Button></>
          ) : (
            <><Button variant="secondary" onClick={() => setVerifying(null)} disabled={busy}>Cancel</Button><Button icon={<FiSend aria-hidden="true" />} onClick={() => void sendCode()} loading={busy}>Send code</Button></>
          )
        }
      >
        {codeSent ? (
          <form id="code-form" onSubmit={checkCode} noValidate>
            <TextField label="Code from the SMS" required data-autofocus inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(v) => { setCode(v.replace(/\D/g, "").slice(0, 6)); setErrors({}); }} error={errors.code} maxLength={6} />
          </form>
        ) : (
          <p className="m-0 text-sm text-ink-soft">The code is valid for 10 minutes.</p>
        )}
      </Modal>
    </div>
  );
};

export default ChannelTable;
