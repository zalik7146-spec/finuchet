import { useMemo, type ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { allocateDocuments } from '../lib/allocation';
import type { invoicePriceReport } from '../lib/invoicePrices';
import { summarizePriceImpacts } from '../lib/prices';
import { IconPie, IconTrendUp, IconTruck, IconWallet } from './icons';
import type { Category, Expense, ExpenseLine, Filter } from '../types';
import { periodLabel, sumAmounts, timelineByCategory, totalsByCategory, totalsByVendor } from '../lib/filters';
import { formatBucket, formatDate, formatRub, formatRubShort, formatSignedRub } from '../lib/format';


/** Бейдж изменения к прошлому периоду: рост расходов — нейтральный, это не обязательно плохо. */
function DeltaBadge({ pct, title }: { pct: number; title: string }) {
  const arrow = pct > 0.05 ? '▲' : pct < -0.05 ? '▼' : '=';
  return (
    <span className="num shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-700" title={title}>
      {arrow} {Math.abs(pct).toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%
    </span>
  );
}

function Kpi({
  icon,
  label,
  value,
  badge,
  hint,
  mono = true,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  /** Справа от подписи — например, изменение к прошлому периоду. */
  badge?: ReactNode;
  hint?: ReactNode;
  mono?: boolean;
  onClick?: () => void;
}) {
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2 text-sm font-medium text-slate-600">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-600 group-hover:bg-blue-50 group-hover:text-accent">
            {icon}
          </span>
          <span>{label}</span>
        </span>
        {badge}
      </div>
      <div className={`mt-2.5 break-words text-xl leading-7 font-bold tracking-tight sm:text-[22px] ${mono ? 'num' : ''}`}>
        {value}
      </div>
      {hint && <div className="mt-1 text-[13px] leading-5 text-slate-600">{hint}</div>}
    </>
  );
  const cls = 'card flex flex-col overflow-hidden px-4 py-3.5 text-left';
  return onClick ? (
    <button className={`${cls} group hover:border-slate-300 focus-visible:outline-2 focus-visible:outline-accent`} onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

function Panel({ title, subtitle, children, className = '' }: { title: string; subtitle?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`card min-w-0 p-4 ${className}`}>
      <h2 className="text-base font-bold">{title}</h2>
      {subtitle && <p className="mt-0.5 text-sm text-slate-600">{subtitle}</p>}
      {children}
    </section>
  );
}

function Empty({ text = 'Нет расходов за выбранный период' }: { text?: string }) {
  return <div className="flex h-40 items-center justify-center text-center text-sm text-slate-400">{text}</div>;
}

/** Дашборд закупщика: расходы к прошлому периоду, закупки в пути, рост цен, поставщики и направления. */
export function Dashboard({
  expenses,
  allExpenses,
  previous,
  futureExpenses,
  categories,
  filter,
  awaiting,
  invoicePrices,
  lines,
  onToggleCategory,
  onOpenAwaiting,
  onOpenDocument,
  onOpenPrices,
  recent,
}: {
  /** Последние операции — между графиками и поставщиками, чтобы были под рукой. */
  recent?: ReactNode;
  /** Отфильтрованная выборка. */
  expenses: Expense[];
  allExpenses: Expense[];
  previous: { total: number; label: string } | null;
  futureExpenses: Expense[];
  categories: Category[];
  filter: Filter;
  awaiting: { count: number; total: number };
  /** Сводка по товарам за текущий период. */
  invoicePrices: ReturnType<typeof invoicePriceReport>;
  lines: ExpenseLine[];
  onToggleCategory: (id: string) => void;
  onOpenAwaiting: () => void;
  onOpenDocument: (id: string) => void;
  onOpenPrices: () => void;
}) {
  const total = useMemo(() => sumAmounts(expenses), [expenses]);
  const byCat = useMemo(() => totalsByCategory(expenses, categories), [expenses, categories]);
  const byVendor = useMemo(() => totalsByVendor(expenses, 10, allExpenses), [expenses, allExpenses]);
  const { buckets, granularity } = useMemo(() => timelineByCategory(expenses, filter), [expenses, filter]);
  const chart = useMemo(() => buckets.map((b) => ({ ...b, label: formatBucket(b.key) })), [buckets]);
  const allocations = useMemo(() => {
    const byCategory = new Map<string, { cents: number; rows: ReturnType<typeof allocateDocuments> }>();
    for (const row of allocateDocuments(expenses, lines)) {
      const group = byCategory.get(row.category) ?? { cents: 0, rows: [] };
      group.cents += row.cents;
      group.rows.push(row);
      byCategory.set(row.category, group);
    }
    return [...byCategory].sort((a, b) => b[1].cents - a[1].cents);
  }, [expenses, lines]);
  const impacts = invoicePrices.impacts;
  const totalImpact = summarizePriceImpacts(impacts).net;
  const catById = new Map(categories.map((c) => [c.id, c]));
  const stackIds = byCat.map((c) => c.id);
  const count = expenses.length;
  const top = byCat[0];
  const delta = previous?.total ? ((total - previous.total) / previous.total) * 100 : null;
  const vendorMax = byVendor[0]?.total ?? 0;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4" role="group" aria-label="Итоги обзора">
        <Kpi
          icon={<IconWallet />}
          label="Зарегистрировано по документам"
          value={formatRub(total)}
          badge={delta !== null && previous ? <DeltaBadge pct={delta} title={`Сравнение с периодом ${previous.label}`} /> : undefined}
          hint={
            <>
              {count}{' '}
              {count % 10 === 1 && count % 100 !== 11
                ? 'заявка'
                : [2, 3, 4].includes(count % 10) && ![12, 13, 14].includes(count % 100)
                  ? 'заявки'
                  : 'заявок'}
              {' · '}{periodLabel(filter)}
              {delta !== null && previous && <span className="block">База: {previous.label}</span>}
            </>
          }
        />
        <Kpi
          icon={<IconTruck />}
          label="Закупки в пути"
          value={formatRub(awaiting.total)}
          hint={`На сегодня · ${awaiting.count ? `${awaiting.count} ожидают получения` : 'всё получено'}`}
          onClick={onOpenAwaiting}
        />
        <Kpi
          icon={<IconTrendUp />}
          label="Оценка влияния цен"
          value={impacts.length ? formatSignedRub(totalImpact) : '—'}
          hint={`По накладным · с базой ${impacts.length} из ${invoicePrices.currentEligibleCount} строк`}
          onClick={onOpenPrices}
        />
        <Kpi
          icon={<IconPie />}
          label="Топ-направление"
          value={top?.name ?? '—'}
          hint={top ? `${formatRub(top.total)} · ${(top.share * 100).toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%` : undefined}
          mono={false}
        />
      </div>

      {futureExpenses.length > 0 && (
        <details className="card px-4 py-3 text-sm">
          <summary className="cursor-pointer font-semibold">Документы от будущих дат · {futureExpenses.length}</summary>
          <p className="mt-2 text-slate-600">Сумма {formatRub(sumAmounts(futureExpenses))}. Эти документы доступны в реестре и исключены из итогов до наступления даты.</p>
          <ul className="mt-2 space-y-2">
            {futureExpenses.map((expense) => <li key={expense.id}>
              <button className="link text-left" onClick={() => onOpenDocument(expense.id)}>
                {formatDate(expense.date)} · {expense.documentNumber ? `№ ${expense.documentNumber} · ` : ''}{expense.vendor} · {formatRub(expense.amount)}
              </button>
            </li>)}
          </ul>
        </details>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
        <Panel
          title="Суммы документов по времени"
          subtitle={`${periodLabel(filter)} · ${granularity === 'day' ? 'по дням' : 'по месяцам'}, ₽`}
          className="xl:col-span-3"
        >
          {count === 0 ? (
            <Empty />
          ) : (
            <>
              <div className="mt-3 h-64 overflow-clip">
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <BarChart data={chart} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke="#E2E8F0" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'JetBrains Mono' }}
                      tickLine={false}
                      axisLine={{ stroke: '#E2E8F0' }}
                      minTickGap={16}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'JetBrains Mono' }}
                      tickLine={false}
                      axisLine={false}
                      width={52}
                      tickFormatter={(v: number) => formatRubShort(v)}
                    />
                    <Tooltip
                      cursor={{ fill: '#F1F5F9' }}
                      content={({ active, payload }) => {
                        if (!active || !payload?.length) return null;
                        const p = payload[0].payload as { label: string; total: number } & Record<string, number>;
                        const parts = stackIds.filter((id) => p[id]).map((id) => ({ id, value: p[id] }));
                        return (
                          <div className="card px-3 py-2 text-xs">
                            <div className="num text-slate-500">{p.label}</div>
                            <div className="num mt-0.5 text-sm font-semibold">{formatRub(p.total)}</div>
                            {parts.map((x) => (
                              <div key={x.id} className="mt-0.5 flex items-center justify-between gap-4">
                                <span className="flex items-center gap-1.5">
                                  <span className="h-2 w-2 rounded-sm" style={{ background: catById.get(x.id)?.color ?? '#94A3B8' }} />
                                  {catById.get(x.id)?.name ?? 'Удалённое направление'}
                                </span>
                                <span className="num">{formatRub(x.value)}</span>
                              </div>
                            ))}
                          </div>
                        );
                      }}
                    />
                    {stackIds.map((id, i) => (
                      <Bar
                        key={id}
                        dataKey={id}
                        stackId="spend"
                        fill={catById.get(id)?.color ?? '#94A3B8'}
                        radius={i === stackIds.length - 1 ? [3, 3, 0, 0] : undefined}
                        maxBarSize={36}
                        isAnimationActive={false}
                      />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
                {byCat.map((c) => {
                  const on = filter.categoryIds.includes(c.id);
                  return (
                    <li key={c.id}>
                      <button
                        className={`flex items-center gap-1.5 hover:text-ink ${on ? 'font-semibold text-ink' : 'text-slate-600'}`}
                        aria-pressed={on}
                        onClick={() => onToggleCategory(c.id)}
                      >
                        <span className="h-2.5 w-2.5 rounded-sm" style={{ background: c.color }} />
                        {c.name}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </Panel>

        <Panel title="Доли по направлениям" subtitle="Нажмите на направление, чтобы отфильтровать данные" className="xl:col-span-2">
          {count === 0 ? (
            <Empty />
          ) : (
            <div className="mt-3 flex flex-col items-center gap-4 sm:flex-row sm:items-start xl:flex-col xl:items-center 2xl:flex-row 2xl:items-start">
              <div className="relative h-44 w-44 shrink-0">
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <PieChart>
                    <Pie
                      data={byCat}
                      dataKey="total"
                      nameKey="name"
                      innerRadius="68%"
                      outerRadius="100%"
                      paddingAngle={byCat.length > 1 ? 1.5 : 0}
                      stroke="none"
                      isAnimationActive={false}
                      onClick={(d) => onToggleCategory((d as unknown as { id: string }).id)}
                    >
                      {byCat.map((c) => (
                        <Cell
                          key={c.id}
                          fill={c.color}
                          className="cursor-pointer outline-none"
                          opacity={filter.categoryIds.length && !filter.categoryIds.includes(c.id) ? 0.35 : 1}
                        />
                      ))}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="text-xs text-slate-500">всего</span>
                  <span className="num text-[15px] font-semibold">{formatRubShort(total)} ₽</span>
                </div>
              </div>
              <ul className="flex w-full min-w-0 flex-1 flex-col">
                {byCat.map((c) => {
                  const on = filter.categoryIds.includes(c.id);
                  return (
                    <li key={c.id}>
                      <button
                        onClick={() => onToggleCategory(c.id)}
                        aria-pressed={on}
                        className={`flex w-full items-baseline justify-between gap-3 rounded px-2 py-1.5 text-left text-sm hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-accent ${on ? 'bg-slate-100' : ''}`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: c.color }} />
                          <span className="truncate font-medium" title={c.name}>
                            {c.name}
                          </span>
                        </span>
                        <span className="num shrink-0 text-[13px]">
                          {(c.share * 100).toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%
                          <span className="ml-2 text-slate-400">{formatRubShort(c.total)}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </Panel>
      </div>

      <Panel title="По товарным категориям" subtitle="Строки документов за выбранный период">
        {allocations.map(([name, group]) => (
          <details key={name}>
            <summary className="cursor-pointer text-sm">
              {name} · {formatRub(group.cents / 100)}
            </summary>
            {group.rows.map((r, i) => (
              <button className="link block" key={i} onClick={() => onOpenDocument(r.expense.id)}>
                {r.name} · № {r.expense.documentNumber} · {formatRub(r.cents / 100)}
              </button>
            ))}
          </details>
        ))}
      </Panel>
      {recent}

      <Panel title="Топ-10 поставщиков" subtitle="По сумме за период">
        {byVendor.length === 0 ? (
          <Empty />
        ) : (
          <ul className="mt-3 flex flex-col gap-2.5">
            {byVendor.map((v) => (
              <li key={v.key}>
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <details className="min-w-0">
                    <summary>{v.vendor}</summary>
                    <small>{v.key.startsWith('inn:') ? v.key.slice(4) : 'Сверьте ИНН в карточке документа'}</small>
                    {v.documents.map((e) => (
                      <button className="link block text-xs" key={e.id} onClick={() => onOpenDocument(e.id)}>
                        {e.vendor} · № {e.documentNumber} · {formatRub(e.amount)}
                      </button>
                    ))}
                  </details>
                  <span className="num shrink-0 text-[13px]">
                    {formatRub(v.total)} <span className="text-slate-400">· {v.count}</span>
                  </span>
                </div>
                <div className="mt-1 h-1.5 rounded-full bg-slate-100">
                  <div className="h-1.5 rounded-full bg-accent" style={{ width: `${vendorMax ? Math.max((v.total / vendorMax) * 100, 1) : 0}%` }} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
