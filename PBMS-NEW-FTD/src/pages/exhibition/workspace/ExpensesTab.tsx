import { useEffect, useState, type FormEvent } from "react";
import { FiEdit2, FiPlus, FiFileText, FiTrash2 } from "react-icons/fi";
import { apiRequest } from "../../../libs/apiConfig";
import Button from "../../../ui/Button";
import Modal from "../../../ui/Modal";
import Combobox from "../../../ui/Combobox";
import { DatePicker } from "../../../ui/DateFields";
import { MoneyField, SearchBox, TextField } from "../../../ui/Field";
import { Card, EmptyState, SkeletonRows, StatTile, ugx } from "../../../ui/Page";
import { useConfirm } from "../../../ui/ConfirmDialog";
import { apiError, day, EXPENSE_PAY, EXPO, isoDay, useResource, type Expense } from "../api";

type List = { rows: Expense[]; byCategory: Array<{ category: string; label: string; amount: number; count: number }>; total: number; budget: number | null; remaining: number | null };
type Form = { category: string; title: string; amount: string; dateIncurred: string; paidTo: string; paymentMethod: string; reference: string; description: string };
const today = () => isoDay(new Date());

const ExpenseForm = ({ open, exhibitionId, expense, onClose, onSaved }: { open: boolean; exhibitionId: number; expense: Expense | null; onClose: () => void; onSaved: () => void }) => {
  const { data: categories } = useResource<Array<{ value: string; label: string }>>(open ? EXPO.expenseCategories : null);
  const [form, setForm] = useState<Form>({ category: "", title: "", amount: "", dateIncurred: today(), paidTo: "", paymentMethod: "CASH", reference: "", description: "" });
  const [errors, setErrors] = useState<Partial<Record<keyof Form, string>>>({});
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setForm(
      expense
        ? {
            category: expense.category,
            title: expense.title,
            amount: String(Math.round(expense.amount)),
            dateIncurred: isoDay(expense.dateIncurred),
            paidTo: expense.paidTo ?? "",
            paymentMethod: expense.paymentMethod ?? "",
            reference: expense.reference ?? "",
            description: expense.description ?? "",
          }
        : { category: "", title: "", amount: "", dateIncurred: today(), paidTo: "", paymentMethod: "CASH", reference: "", description: "" },
    );
  }, [open, expense]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Partial<Record<keyof Form, string>> = {};
    if (!form.category) errs.category = "Choose a category.";
    if (!form.title.trim()) errs.title = "Say what the money was for.";
    if (!Number(form.amount)) errs.amount = "Enter the amount.";
    if (!form.dateIncurred) errs.dateIncurred = "Choose the date.";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const body = {
      category: form.category,
      title: form.title.trim(),
      amount: Number(form.amount),
      dateIncurred: form.dateIncurred,
      paidTo: form.paidTo.trim() || null,
      paymentMethod: form.paymentMethod || null,
      reference: form.reference.trim() || null,
      description: form.description.trim() || null,
    };
    setSaving(true);
    try {
      await apiRequest(expense ? EXPO.expense(expense.id) : EXPO.expenses(exhibitionId), expense ? "PATCH" : "POST", body);
      onSaved();
    } catch (err) {
      const { field, message } = apiError(err);
      if (field && message) setErrors({ [field]: message } as Partial<Record<keyof Form, string>>);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      locked={saving}
      title={expense ? "Edit expense" : "Add expense"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="expo-expense" loading={saving}>
            {expense ? "Save" : "Add expense"}
          </Button>
        </>
      }
    >
      <form id="expo-expense" onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
        <TextField className="sm:col-span-2" label="What for" required value={form.title} onChange={(v) => set("title", v)} error={errors.title} placeholder="e.g. Stand fee, transport, lunch for the team" data-autofocus />
        <Combobox label="Category" required value={form.category} onChange={(v) => set("category", v)} error={errors.category} options={categories ?? []} placeholder="Choose" />
        <MoneyField label="Amount" required value={form.amount} onChange={(v) => set("amount", v)} error={errors.amount} />
        <DatePicker label="Date" required value={form.dateIncurred} onChange={(v) => set("dateIncurred", v)} error={errors.dateIncurred} />
        <Combobox label="Paid with" value={form.paymentMethod} onChange={(v) => set("paymentMethod", v)} options={EXPENSE_PAY} clearable />
        <TextField label="Paid to" value={form.paidTo} onChange={(v) => set("paidTo", v)} placeholder="Supplier or person" maxLength={160} />
        <TextField label="Reference" value={form.reference} onChange={(v) => set("reference", v)} placeholder="Receipt or transaction no." maxLength={80} />
        <TextField className="sm:col-span-2" label="Details" value={form.description} onChange={(v) => set("description", v)} maxLength={191} />
      </form>
    </Modal>
  );
};

/** What this exhibition cost, against its budget. */
const ExpensesTab = ({ exhibitionId, closed, onChanged }: { exhibitionId: number; closed: boolean; onChanged: () => void }) => {
  const confirm = useConfirm();
  const [category, setCategory] = useState("");
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Expense | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSearch(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  const qs = new URLSearchParams({ ...(category ? { category } : {}), ...(search ? { search } : {}) }).toString();
  const { data, loading, reload } = useResource<List>(`${EXPO.expenses(exhibitionId)}${qs ? `?${qs}` : ""}`);

  const saved = () => {
    setFormOpen(false);
    setEditing(null);
    void reload();
    onChanged();
  };
  const del = (x: Expense) =>
    confirm({
      title: `Delete "${x.title}"?`,
      message: `${ugx(x.amount)} on ${day(x.dateIncurred)}. This can't be undone.`,
      tone: "danger",
      onConfirm: async () => {
        await apiRequest(EXPO.expense(x.id), "DELETE");
        void reload();
        onChanged();
      },
    });

  const shownTotal = (data?.rows ?? []).reduce((a, r) => a + r.amount, 0);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-3">
        <StatTile label="Spent" value={ugx(data?.total ?? 0, { compact: true })} />
        <StatTile label="Budget" value={data?.budget ? ugx(data.budget, { compact: true }) : "—"} hint={data?.budget ? undefined : "Set one by editing the exhibition"} />
        <StatTile
          label="Left in budget"
          value={data?.remaining === null || data?.remaining === undefined ? "—" : <span className={data.remaining < 0 ? "text-[#B42318] dark:text-[#F2A29A]" : undefined}>{ugx(data.remaining, { compact: true })}</span>}
        />
      </div>

      <Card>
        <div className="flex flex-col gap-2 border-b border-line p-3 sm:flex-row sm:items-center sm:p-4">
          <SearchBox value={q} onChange={setQ} placeholder="Search expenses" label="Search expenses" />
          <Combobox label="Category" hideLabel value={category} onChange={setCategory} options={(data?.byCategory ?? []).map((c) => ({ value: c.category, label: `${c.label} (${c.count})` }))} placeholder="All categories" clearable className="sm:w-56" />
          <Button className="sm:ml-auto" icon={<FiPlus aria-hidden="true" />} onClick={() => { setEditing(null); setFormOpen(true); }} disabled={closed}>
            Add expense
          </Button>
        </div>
        {loading && !data ? (
          <SkeletonRows rows={5} />
        ) : !data?.rows.length ? (
          <EmptyState icon={<FiFileText className="h-5 w-5" />} title={search || category ? "No expense matches" : "No expenses yet"} message={closed ? "This exhibition is closed." : "Add stand fees, transport, allowances, printing…"} />
        ) : (
          <div className={`overflow-x-auto ${loading ? "opacity-60" : ""}`}>
            <table className="w-full min-w-[640px] border-collapse text-sm">
              <thead className="bg-surface-2 text-left text-[11px] uppercase tracking-wide text-brand-muted">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Date</th>
                  <th className="px-3 py-2.5 font-semibold">What for</th>
                  <th className="px-3 py-2.5 font-semibold">Category</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Amount</th>
                  <th className="px-4 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {data.rows.map((x) => (
                  <tr key={x.id} className="border-t border-line">
                    <td className="whitespace-nowrap px-4 py-2.5 text-brand-muted">{day(x.dateIncurred)}</td>
                    <td className="px-3 py-2.5">
                      <span className="block text-brand-ink">{x.title}</span>
                      <span className="block text-xs text-brand-muted">
                        {[x.paidTo && `to ${x.paidTo}`, x.paymentMethod && EXPENSE_PAY.find((m) => m.value === x.paymentMethod)?.label, x.reference, x.recordedByName && `by ${x.recordedByName}`].filter(Boolean).join(" · ")}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-brand-muted">{x.categoryLabel}</td>
                    <td className="px-3 py-2.5 text-right font-medium tabular-nums text-brand-ink">{ugx(x.amount)}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right">
                      <button type="button" aria-label={`Edit ${x.title}`} disabled={closed} onClick={() => { setEditing(x); setFormOpen(true); }} className="inline-flex h-9 w-9 items-center justify-center rounded-md text-brand-muted hover:bg-surface-2 hover:text-brand-ink disabled:opacity-40">
                        <FiEdit2 aria-hidden="true" />
                      </button>
                      <button type="button" aria-label={`Delete ${x.title}`} disabled={closed} onClick={() => void del(x)} className="inline-flex h-9 w-9 items-center justify-center rounded-md text-brand-muted hover:bg-[#FDECEA] hover:text-[#B42318] disabled:opacity-40 dark:hover:bg-[#381B19]">
                        <FiTrash2 aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-line font-semibold text-brand-ink">
                  <td colSpan={3} className="px-4 py-2.5 text-right">
                    Total{search || category ? " shown" : ""}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{ugx(shownTotal)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Card>

      <ExpenseForm open={formOpen} exhibitionId={exhibitionId} expense={editing} onClose={() => { setFormOpen(false); setEditing(null); }} onSaved={saved} />
    </div>
  );
};

export default ExpensesTab;
