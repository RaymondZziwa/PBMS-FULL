import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import useWallets from "../../hooks/finance/useWallets";
import useBillingChannels from "../../hooks/settings/useBillingChannels";
import { apiRequest } from "../../libs/apiConfig";
import { TransactionEndpoints } from "../../endpoints/finance/FinanceEndpoints";
import type { IMarzTransaction, IWallet } from "../../redux/types/finance";
import type { IBillingChannel } from "../../redux/types/systemSettings";
import Button from "../../ui/Button";
import Modal from "../../ui/Modal";
import Combobox from "../../ui/Combobox";
import { MoneyField, TextField } from "../../ui/Field";
import { ugx } from "../../ui/Page";
import { useConfirm } from "../../ui/ConfirmDialog";
import { apiError, num } from "../inventory/shared";
import { PayoutProgress } from "../finance/wallets/moneyForms";

interface UtilityPaymentModalProps {
  visible: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

const UTILITY: Record<string, string> = { LIGHT: "Electricity", NWSC: "Water (NWSC)" };

/**
 * Pay an electricity or water bill through MarzPay, from a wallet, for a meter
 * saved and verified under Settings → Billing Channels.
 */
const UtilityPaymentModal = ({ visible, onClose, onSuccess }: UtilityPaymentModalProps) => {
  const confirm = useConfirm();
  const { data: walletData } = useWallets();
  const { data: meterData } = useBillingChannels();
  const wallets = (walletData ?? []) as IWallet[];
  const meters = ((meterData ?? []) as IBillingChannel[]).filter((m) => m.isVerified);
  const [meterId, setMeterId] = useState("");
  const [walletId, setWalletId] = useState("");
  const [amount, setAmount] = useState("");
  const [phone, setPhone] = useState("");
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [saving, setSaving] = useState(false);
  const [sent, setSent] = useState<IMarzTransaction | null>(null);

  useEffect(() => {
    if (!visible) return;
    setMeterId(meters.length === 1 ? String(meters[0].id) : "");
    setWalletId("");
    setAmount("");
    setPhone("");
    setErrors({});
    setSent(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const meter = meters.find((m) => String(m.id) === meterId);
  const wallet = wallets.find((w) => String(w.id) === walletId);
  const walletOptions = useMemo(() => wallets.filter((w) => !w.isForClub).map((w) => ({ value: String(w.id), label: w.name, hint: ugx(w.balance) })), [wallets]);

  const clear = (k: string) => setErrors((x) => ({ ...x, [k]: undefined }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const n = Number(amount);
    const errs: Record<string, string> = {};
    if (!meter) errs.billingChannelId = "Choose the meter or account.";
    if (!wallet) errs.walletId = "Choose the wallet to pay from.";
    if (!(n >= 500)) errs.amount = "Enter at least UGX 500.";
    else if (wallet && n > num(wallet.balance)) errs.amount = `${wallet.name} only has ${ugx(wallet.balance)}.`;
    if (!/^(\+?256|0)?7\d{8}$/.test(phone.replace(/\s+/g, ""))) errs.phone = "Enter an MTN or Airtel Uganda number.";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const ok = await confirm({
      title: `Pay ${ugx(n)} for ${meter!.name ?? meter!.meterNumber}?`,
      message: `${UTILITY[meter!.utility] ?? meter!.utility} ${meter!.meterNumber}, paid from ${wallet!.name}.${meter!.utility === "LIGHT" ? ` The token is sent by SMS to ${phone}.` : ""} If the payment fails, the money goes back to the wallet.`,
      confirmLabel: "Pay bill",
    });
    if (!ok) return;
    setSaving(true);
    try {
      const res = await apiRequest<{ data: IMarzTransaction }>(TransactionEndpoints.payBill, "POST", { billingChannelId: meter!.id, walletId: wallet!.id, amount: n, phone: phone.trim() });
      setSent(res.data);
    } catch (err) {
      const { field, message } = apiError(err);
      if (field && message) setErrors({ [field]: message });
    } finally {
      setSaving(false);
    }
  };

  const finish = () => {
    setSent(null);
    onSuccess();
  };

  return (
    <Modal
      open={visible}
      onClose={sent ? finish : onClose}
      locked={saving}
      size="md"
      title={sent ? "Bill payment sent" : "Pay a utility bill"}
      description={sent ? undefined : "Paid through MarzPay from one of your wallets."}
      footer={sent ? undefined : <><Button variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button><Button type="submit" form="bill-form" loading={saving}>Pay bill</Button></>}
    >
      {sent ? (
        <PayoutProgress tx={sent} onDone={finish} />
      ) : (
        <form id="bill-form" onSubmit={submit} noValidate className="space-y-4">
          <Combobox
            label="Meter or account"
            required
            value={meterId}
            onChange={(v) => { setMeterId(v); clear("billingChannelId"); }}
            options={meters.map((m) => ({ value: String(m.id), label: m.name ?? m.meterNumber, hint: `${UTILITY[m.utility] ?? m.utility} · ${m.meterNumber}` }))}
            searchPlaceholder="Search meters"
            error={errors.billingChannelId}
            emptyText="No verified meters yet."
          />
          <p className="-mt-2 m-0 text-xs text-brand-muted">Meters are added and verified under <Link to="/settings/billing-channels" className="text-brand-text underline">Billing Channels</Link>.</p>
          <Combobox label="Pay from" required value={walletId} onChange={(v) => { setWalletId(v); clear("walletId"); }} options={walletOptions} searchPlaceholder="Search wallets" error={errors.walletId} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <MoneyField label="Amount" required value={amount} onChange={(v) => { setAmount(v); clear("amount"); }} error={errors.amount} />
            <TextField label="Phone for the receipt" type="tel" required value={phone} onChange={(v) => { setPhone(v); clear("phone"); }} error={errors.phone} placeholder="07XX XXX XXX" maxLength={16} hint={meter?.utility === "LIGHT" ? "The Yaka token is sent here." : undefined} />
          </div>
        </form>
      )}
    </Modal>
  );
};

export default UtilityPaymentModal;
