import { useEffect, useMemo, useState, type FormEvent } from "react";
import { FiSearch } from "react-icons/fi";
import { apiRequest } from "../../../libs/apiConfig";
import useStores from "../../../hooks/inventory/useStores";
import useEmployees from "../../../hooks/humanResource/useEmployees";
import type { IEmployee } from "../../../redux/types/hr";
import Modal from "../../../ui/Modal";
import Button from "../../../ui/Button";
import Combobox from "../../../ui/Combobox";
import { DatePicker } from "../../../ui/DateFields";
import { FieldShell, MoneyField, TextField, Toggle } from "../../../ui/Field";
import { apiError, EXPO, isoDay, type Exhibition } from "../api";

type Form = {
  name: string;
  location: string;
  startDate: string;
  endDate: string;
  organizer: string;
  boothNumber: string;
  budget: string;
  salesTarget: string;
  description: string;
  notes: string;
  sourceStoreId: string;
  staff: string[];
  openNow: boolean;
};

const blank: Form = { name: "", location: "", startDate: "", endDate: "", organizer: "", boothNumber: "", budget: "", salesTarget: "", description: "", notes: "", sourceStoreId: "", staff: [], openNow: false };

/** Tick the people who work the stand. */
export const StaffPicker = ({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) => {
  const { data } = useEmployees();
  const [q, setQ] = useState("");
  const people = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data as IEmployee[]).filter((e) => e.isActive !== false).filter((e) => !s || `${e.firstName} ${e.lastName}`.toLowerCase().includes(s));
  }, [data, q]);
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <FieldShell label={`Stand team (${value.length})`} id="expo-staff" hint="Only these people can sell and move stock here. Leave empty to let anyone with the Exhibitions module.">
      <div className="rounded-lg border border-line">
        <div className="relative border-b border-line">
          <FiSearch aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-brand-muted" />
          <input id="expo-staff" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people" className="h-10 w-full rounded-t-lg bg-transparent pl-9 pr-3 text-sm text-brand-ink outline-none placeholder:text-brand-muted/70" />
        </div>
        <ul className="m-0 max-h-44 list-none overflow-y-auto p-1">
          {people.map((e) => {
            const id = String(e.id);
            return (
              <li key={id}>
                <label className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-surface-2">
                  <input type="checkbox" checked={value.includes(id)} onChange={() => toggle(id)} className="h-4 w-4 accent-[rgb(57_89_165)]" />
                  <span className="min-w-0 flex-1 truncate text-brand-ink">
                    {e.firstName} {e.lastName}
                  </span>
                  <span className="truncate text-xs text-brand-muted">{e.branch?.name}</span>
                </label>
              </li>
            );
          })}
          {!people.length && <li className="px-2 py-3 text-sm text-brand-muted">Nobody matches</li>}
        </ul>
      </div>
    </FieldShell>
  );
};

type Props = {
  open: boolean;
  exhibition: Exhibition | null;
  /** Current team and main store, when editing. */
  staff?: number[];
  sourceStoreId?: number | null;
  onClose: () => void;
  onSaved: (e: Exhibition) => void;
};

/** Create or edit an exhibition. */
const ExhibitionForm = ({ open, exhibition, staff, sourceStoreId, onClose, onSaved }: Props) => {
  const { data: stores } = useStores();
  const [form, setForm] = useState<Form>(blank);
  const [errors, setErrors] = useState<Partial<Record<keyof Form, string>>>({});
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setForm(
      exhibition
        ? {
            name: exhibition.name,
            location: exhibition.location,
            startDate: isoDay(exhibition.startDate),
            endDate: isoDay(exhibition.endDate),
            organizer: exhibition.organizer ?? "",
            boothNumber: exhibition.boothNumber ?? "",
            budget: exhibition.budget === null ? "" : String(Math.round(exhibition.budget)),
            salesTarget: exhibition.salesTarget === null ? "" : String(Math.round(exhibition.salesTarget)),
            description: exhibition.description ?? "",
            notes: exhibition.notes ?? "",
            sourceStoreId: sourceStoreId ? String(sourceStoreId) : "",
            staff: (staff ?? []).map(String),
            openNow: false,
          }
        : blank,
    );
    // Only when the dialog opens (the parent rebuilds staff on each render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, exhibition?.id]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Partial<Record<keyof Form, string>> = {};
    if (!form.name.trim()) errs.name = "Enter the exhibition name.";
    if (!form.location.trim()) errs.location = "Enter where it takes place.";
    if (!form.startDate) errs.startDate = "Choose the start date.";
    if (!form.endDate) errs.endDate = "Choose the end date.";
    if (form.startDate && form.endDate && form.endDate < form.startDate) errs.endDate = "The end date must be on or after the start date.";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const body = {
      name: form.name.trim(),
      location: form.location.trim(),
      startDate: form.startDate,
      endDate: form.endDate,
      organizer: form.organizer.trim() || null,
      boothNumber: form.boothNumber.trim() || null,
      budget: form.budget ? Number(form.budget) : null,
      salesTarget: form.salesTarget ? Number(form.salesTarget) : null,
      description: form.description.trim() || null,
      notes: form.notes.trim() || null,
      sourceStoreId: form.sourceStoreId ? Number(form.sourceStoreId) : null,
      staff: form.staff.map(Number),
      ...(exhibition ? {} : { openNow: form.openNow }),
    };
    setSaving(true);
    try {
      const r = await apiRequest<{ data: Exhibition }>(exhibition ? EXPO.one(exhibition.id) : EXPO.create, exhibition ? "PATCH" : "POST", body);
      onSaved(r.data);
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
      size="lg"
      title={exhibition ? `Edit ${exhibition.name}` : "New exhibition"}
      description={exhibition ? undefined : "It gets its own store, till and expenses."}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="expo-form" loading={saving}>
            {exhibition ? "Save changes" : "Create exhibition"}
          </Button>
        </>
      }
    >
      <form id="expo-form" onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
        <TextField className="sm:col-span-2" label="Exhibition name" required value={form.name} onChange={(v) => set("name", v)} error={errors.name} placeholder="e.g. UMA Trade Show 2026" data-autofocus />
        <TextField label="Venue / location" required value={form.location} onChange={(v) => set("location", v)} error={errors.location} placeholder="e.g. Lugogo Showgrounds" />
        <TextField label="Stand / booth number" value={form.boothNumber} onChange={(v) => set("boothNumber", v)} placeholder="e.g. B-14" />
        <DatePicker label="Starts" required value={form.startDate} onChange={(v) => set("startDate", v)} error={errors.startDate} />
        <DatePicker label="Ends" required value={form.endDate} onChange={(v) => set("endDate", v)} min={form.startDate || undefined} error={errors.endDate} />
        <TextField label="Organiser" value={form.organizer} onChange={(v) => set("organizer", v)} placeholder="Who runs the event" />
        <Combobox
          label="Main store for stock"
          value={form.sourceStoreId}
          onChange={(v) => set("sourceStoreId", v)}
          options={(stores ?? []).map((s) => ({ value: String(s.id), label: s.name, hint: s.branch?.name }))}
          placeholder="Choose a store"
          hint="Where stock usually comes from and goes back to."
          clearable
        />
        <MoneyField label="Budget" value={form.budget} onChange={(v) => set("budget", v)} hint="Planned spending. The overview shows how much is used." />
        <MoneyField label="Sales target" value={form.salesTarget} onChange={(v) => set("salesTarget", v)} hint="What you aim to sell." />
        <TextField className="sm:col-span-2" label="Short description" value={form.description} onChange={(v) => set("description", v)} maxLength={191} />
        <div className="sm:col-span-2">
          <StaffPicker value={form.staff} onChange={(v) => set("staff", v)} />
        </div>
        <FieldShell className="sm:col-span-2" label="Notes" id="expo-notes">
          <textarea
            id="expo-notes"
            rows={3}
            value={form.notes}
            onChange={(e) => set("notes", e.target.value)}
            placeholder="Contacts, set-up times, what to bring…"
            className="themed block w-full resize-y rounded-lg border border-line bg-surface px-3 py-2.5 text-[14px] text-brand-ink outline-none focus:border-brand"
          />
        </FieldShell>
        {!exhibition && (
          <div className="sm:col-span-2">
            <Toggle label="Open for sales now" description="Leave off to set it up first: move stock in, then open it on the day." checked={form.openNow} onChange={(v) => set("openNow", v)} />
          </div>
        )}
      </form>
    </Modal>
  );
};

export default ExhibitionForm;
