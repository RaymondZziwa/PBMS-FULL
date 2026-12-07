import type { ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, EmptyState, StatTile, ugx } from "../../../ui/Page";
import type { Dashboard } from "../api";

const Section = ({ title, children, className = "" }: { title: string; children: ReactNode; className?: string }) => (
  <Card className={`p-4 sm:p-5 ${className}`}>
    <h3 className="m-0 mb-3 text-xs font-semibold uppercase tracking-wider text-brand-muted">{title}</h3>
    {children}
  </Card>
);

const Progress = ({ label, value, of, pct, warnOver }: { label: string; value: number; of: number; pct: number; warnOver?: boolean }) => {
  const over = pct > 100;
  const bar = warnOver && over ? "bg-[#C0362C]" : warnOver && pct > 85 ? "bg-[#D48A10]" : "bg-brand";
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="font-medium text-brand-ink">{label}</span>
        <span className="tabular-nums text-brand-muted">
          {ugx(value)} of {ugx(of)} · <strong className={warnOver && over ? "text-[#B42318] dark:text-[#F2A29A]" : "text-brand-ink"}>{pct}%</strong>
        </span>
      </div>
      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div className={`h-full rounded-full ${bar}`} style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
    </div>
  );
};

/** Bars listed with their share of the biggest one. */
const Bars = ({ rows, empty }: { rows: Array<{ key: string; label: string; value: number; note?: string }>; empty: string }) => {
  if (!rows.length) return <p className="m-0 text-sm text-brand-muted">{empty}</p>;
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <ul className="m-0 list-none space-y-2.5 p-0">
      {rows.map((r) => (
        <li key={r.key}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate text-brand-ink">{r.label}</span>
            <span className="whitespace-nowrap tabular-nums text-brand-ink">
              {ugx(r.value)}
              {r.note && <span className="ml-1 text-xs text-brand-muted">{r.note}</span>}
            </span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-2">
            <div className="h-full rounded-full bg-brand/70" style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
};

const shortDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

/** The exhibition at a glance: money in and out, targets, best sellers, the team. */
const Overview = ({ d }: { d: Dashboard }) => {
  const t = d.totals;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatTile label="Sales" value={ugx(t.revenue, { compact: true })} hint={`${t.sales} sale${t.sales === 1 ? "" : "s"}${t.voided ? ` · ${t.voided} voided` : ""}`} />
        <StatTile label="Collected" value={ugx(t.collected, { compact: true })} hint={t.outstanding ? `${ugx(t.outstanding)} owed` : "Nothing owed"} />
        <StatTile label="Expenses" value={ugx(t.expenses, { compact: true })} />
        <StatTile label="Sales less expenses" value={<span className={t.profit < 0 ? "text-[#B42318] dark:text-[#F2A29A]" : undefined}>{ugx(t.profit, { compact: true })}</span>} hint={`Cash in hand: ${ugx(t.cashPosition, { compact: true })}`} />
        <StatTile label="Stock at the stand" value={ugx(d.stock.value, { compact: true })} hint={`${d.stock.lines} item${d.stock.lines === 1 ? "" : "s"}${d.stock.low ? ` · ${d.stock.low} running low` : ""}`} />
      </div>

      {(t.salesTarget || t.budget) && (
        <Card className="space-y-4 p-4 sm:p-5">
          {t.salesTarget ? <Progress label="Sales target" value={t.revenue} of={t.salesTarget} pct={t.targetReached ?? 0} /> : null}
          {t.budget ? <Progress label="Budget used" value={t.expenses} of={t.budget} pct={t.budgetUsed ?? 0} warnOver /> : null}
        </Card>
      )}

      <Section title="Sales and expenses by day">
        {d.daily.length ? (
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={d.daily.map((r) => ({ ...r, label: shortDay(r.day) }))} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgb(128 128 128 / 0.2)" />
                <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={11} />
                <YAxis tickLine={false} axisLine={false} fontSize={11} width={56} tickFormatter={(v: number) => new Intl.NumberFormat("en-UG", { notation: "compact" }).format(v)} />
                <Tooltip formatter={(v: number, k: string) => [ugx(v), k === "revenue" ? "Sales" : "Expenses"]} cursor={{ fill: "rgb(128 128 128 / 0.08)" }} />
                <Bar dataKey="revenue" name="Sales" fill="rgb(57 89 165)" radius={[4, 4, 0, 0]} />
                <Bar dataKey="expenses" name="Expenses" fill="rgb(212 138 16)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <EmptyState title="No sales or expenses yet" message="They appear here day by day." />
        )}
      </Section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Best sellers">
          <Bars rows={d.topItems.map((i) => ({ key: i.name, label: i.name, value: i.amount, note: `× ${i.qty.toLocaleString("en-UG")}` }))} empty="Nothing sold yet." />
        </Section>
        <Section title="How customers paid">
          <Bars rows={d.paymentMix.map((p) => ({ key: p.method, label: p.label, value: p.amount }))} empty="No payments yet." />
        </Section>
        <Section title="Sales by person">
          <Bars rows={d.team.map((p) => ({ key: p.name, label: p.name, value: p.revenue, note: `${p.sales} sale${p.sales === 1 ? "" : "s"}` }))} empty="No sales yet." />
        </Section>
        <Section title="Expenses by category">
          <Bars rows={d.expenseCategories.map((c) => ({ key: c.category, label: c.label, value: c.amount }))} empty="No expenses recorded." />
        </Section>
      </div>
    </div>
  );
};

export default Overview;
