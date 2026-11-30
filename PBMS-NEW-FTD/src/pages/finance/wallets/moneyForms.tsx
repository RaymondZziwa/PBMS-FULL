import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { FiCheckCircle, FiClock, FiXCircle } from "react-icons/fi";
import useChannels from "../../../hooks/finance/useChannels";
import { apiRequest } from "../../../libs/apiConfig";
import { TransactionEndpoints } from "../../../endpoints/finance/FinanceEndpoints";
import type { IChannel, IMarzTransaction, IWallet } from "../../../redux/types/finance";
import Button from "../../../ui/Button";
import Modal from "../../../ui/Modal";
import Combobox from "../../../ui/Combobox";
import { MoneyField, TextField } from "../../../ui/Field";
import { ugx } from "../../../ui/Page";
import { useConfirm } from "../../../ui/ConfirmDialog";
import { apiError, num, TextArea } from "../../inventory/shared";

type Errors = Record<string, string | undefined>;
const final = (s?: string) => s === "COMPLETED" || s === "FAILED" || s === "CANCELLED";

/** After sending: follow the transaction until MarzPay says how it went. */
export const PayoutProgress = ({ tx, onDone }: { tx: IMarzTransaction; onDone: () => void }) => {
  const [t, setT] = useState(tx);
  useEffect(() => {
    if (final(t.status)) return;
    const timer = setInterval(async () => {
      try {
        const res = await apiRequest<{ data: IMarzTransaction }>(TransactionEndpoints.refresh(t.id), "POST");
        setT((x) => ({ ...x, ...res.data }));
      } catch {
        /* keep polling */
      }
    }, 6000);
    return () => clearInterval(timer);
  }, [t.id, t.status]);

  const ok = t.status === "COMPLETED";
  const bad = t.status === "FAILED" || t.status === "CANCELLED";
  return (
    <div className="space-y-4 text-center">
      <span aria-hidden="true" className={`mx-auto flex h-14 w-14 items-center justify-center rounded-full text-2xl ${ok ? "bg-[#E7F6EC] text-[#1E7B3C]" : bad ? "bg-[#FDECEA] text-[#B42318]" : "bg-subtle text-brand-text"}`}>
        {ok ? <FiCheckCircle /> : bad ? <FiXCircle /> : <FiClock className="animate-pulse" />}
      </span>
      <div>
        <p className="m-0 text-lg font-semibold text-brand-ink">{ugx(t.amount)}</p>
        <p className="m-0 text-sm text-brand-muted">{t.counterparty || t.phone || t.accountNumber}</p>
      </div>
      <p role="status" className="m-0 text-sm text-ink-soft">
        {ok ? "Completed." : bad ? (t.failureReason ?? "It failed. The money went back to the wallet.") : t.kind === "BANK_TRANSFER" ? "Sent to the bank. Bank transfers can take a few hours; you can close this and follow it under Transactions." : "Waiting for the mobile money provider…"}
      </p>
      <div className="flex justify-center gap-2">
        <Link to="/transactions" className="inline-flex h-10 items-center rounded-lg border border-line px-4 text-sm font-medium text-brand-ink hover:bg-surface-2">Open Transactions</Link>
        <Button onClick={onDone}>Done</Button>
      </div>
    </div>
  );
};

/** Withdraw from a wallet to a verified bank account or mobile money channel. */
export const WithdrawForm = ({ open, wallet, onClose, onDone }: { open: boolean; wallet: IWallet | null; onClose: () => void; onDone: () => void }) => {
  const confirm = useConfirm();
  const { data: channels } = useChannels();
  const verified = (channels as IChannel[]).filter((c) => c.isVerified);
  const [channelId, setChannelId] = useState("");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const [sent, setSent] = useState<IMarzTransaction | null>(null);

  useEffect(() => {
    if (!open) return;
    setChannelId(verified.length === 1 ? String(verified[0].id) : "");
    setAmount("");
    setDescription("");
    setErrors({});
    setSent(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!wallet) return null;
  const balance = num(wallet.balance);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const n = Number(amount);
    const errs: Errors = {};
    if (!channelId) errs.channelId = "Choose where the money goes.";
    if (!(n >= 500)) errs.amount = "Enter at least UGX 500.";
    else if (n > balance) errs.amount = `The wallet only has ${ugx(balance)}.`;
    if (!description.trim()) errs.description = "Say what it's for.";
    setErrors(errs);
    if (Object.values(errs).some(Boolean)) return;
    const ch = verified.find((c) => String(c.id) === channelId)!;
    const ok = await confirm({
      title: `Withdraw ${ugx(n)}?`,
      message: `From ${wallet.name} to ${ch.name} (${ch.type === "MOBILE_MONEY" ? ch.phoneNumber : `${ch.bank} ${ch.accountNumber}`}). MarzPay may add its charge. If the transfer fails, the money goes back to the wallet.`,
      confirmLabel: "Withdraw",
    });
    if (!ok) return;
    setSaving(true);
    try {
      const res = await apiRequest<{ data: IMarzTransaction }>(TransactionEndpoints.withdrawFromWallet, "POST", { walletId: wallet.id, channelId: Number(channelId), amount: n, description: description.trim() });
      setSent(res.data);
    } catch (err) {
      const { field, message } = apiError(err);
      if (field && message) setErrors({ [field]: message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={sent ? onDone : onClose}
      locked={saving}
      size="md"
      title={sent ? "Withdrawal sent" : `Withdraw from ${wallet.name}`}
      description={sent ? undefined : `Available: ${ugx(balance)}`}
      footer={sent ? undefined : <><Button variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button><Button type="submit" form="withdraw-form" loading={saving}>Withdraw</Button></>}
    >
      {sent ? (
        <PayoutProgress tx={sent} onDone={onDone} />
      ) : (
        <form id="withdraw-form" onSubmit={submit} noValidate className="space-y-4">
          <Combobox
            label="To"
            required
            value={channelId}
            onChange={(v) => { setChannelId(v); setErrors((x) => ({ ...x, channelId: undefined })); }}
            options={verified.map((c) => ({ value: String(c.id), label: c.name, hint: c.type === "MOBILE_MONEY" ? c.phoneNumber ?? "" : `${c.bank ?? ""} ${c.accountNumber ?? ""}` }))}
            searchPlaceholder="Search channels"
            error={errors.channelId}
            emptyText="No verified channels. Add and verify one under Withdraw Channels."
          />
          <MoneyField label="Amount" required value={amount} onChange={(v) => { setAmount(v); setErrors((x) => ({ ...x, amount: undefined })); }} error={errors.amount} />
          <TextArea label="What it's for" required value={description} onChange={(v) => { setDescription(v); setErrors((x) => ({ ...x, description: undefined })); }} error={errors.description} maxLength={200} rows={2} />
        </form>
      )}
    </Modal>
  );
};

/** Send money from a wallet to any MTN or Airtel number. */
export const SendMoneyForm = ({ open, wallet, onClose, onDone }: { open: boolean; wallet: IWallet | null; onClose: () => void; onDone: () => void }) => {
  const confirm = useConfirm();
  const [phone, setPhone] = useState("");
  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const [sent, setSent] = useState<IMarzTransaction | null>(null);

  useEffect(() => {
    if (!open) return;
    setPhone("");
    setRecipient("");
    setAmount("");
    setDescription("");
    setErrors({});
    setSent(null);
  }, [open]);

  if (!wallet) return null;
  const balance = num(wallet.balance);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const n = Number(amount);
    const errs: Errors = {};
    if (!/^(\+?256|0)?7\d{8}$/.test(phone.replace(/\s+/g, ""))) errs.phone = "Enter an MTN or Airtel Uganda number.";
    if (!recipient.trim()) errs.recipientName = "Enter who is receiving it.";
    if (!(n >= 500)) errs.amount = "Enter at least UGX 500.";
    else if (n > balance) errs.amount = `The wallet only has ${ugx(balance)}.`;
    if (!description.trim()) errs.description = "Say what it's for.";
    setErrors(errs);
    if (Object.values(errs).some(Boolean)) return;
    const ok = await confirm({ title: `Send ${ugx(n)} to ${recipient.trim()}?`, message: `From ${wallet.name} to ${phone}. Mobile money can't be pulled back once it arrives.`, confirmLabel: "Send money" });
    if (!ok) return;
    setSaving(true);
    try {
      const res = await apiRequest<{ data: IMarzTransaction }>(TransactionEndpoints.sendMoney, "POST", { walletId: wallet.id, phone: phone.trim(), recipientName: recipient.trim(), amount: n, description: description.trim() });
      setSent(res.data);
    } catch (err) {
      const { field, message } = apiError(err);
      if (field && message) setErrors({ [field]: message });
    } finally {
      setSaving(false);
    }
  };

  const clear = (k: string) => setErrors((x) => ({ ...x, [k]: undefined }));
  return (
    <Modal
      open={open}
      onClose={sent ? onDone : onClose}
      locked={saving}
      size="md"
      title={sent ? "Money sent" : `Send money from ${wallet.name}`}
      description={sent ? undefined : `Available: ${ugx(balance)}`}
      footer={sent ? undefined : <><Button variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button><Button type="submit" form="send-form" loading={saving}>Send money</Button></>}
    >
      {sent ? (
        <PayoutProgress tx={sent} onDone={onDone} />
      ) : (
        <form id="send-form" onSubmit={submit} noValidate className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField label="Phone number" type="tel" required value={phone} onChange={(v) => { setPhone(v); clear("phone"); }} error={errors.phone} placeholder="07XX XXX XXX" maxLength={16} />
            <TextField label="Recipient's name" required value={recipient} onChange={(v) => { setRecipient(v); clear("recipientName"); }} error={errors.recipientName} maxLength={120} />
          </div>
          <MoneyField label="Amount" required value={amount} onChange={(v) => { setAmount(v); clear("amount"); }} error={errors.amount} />
          <TextArea label="What it's for" required value={description} onChange={(v) => { setDescription(v); clear("description"); }} error={errors.description} maxLength={200} rows={2} />
        </form>
      )}
    </Modal>
  );
};
