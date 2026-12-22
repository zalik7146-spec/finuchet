import { useMemo, useState, type ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { allocateDocuments, groupAllocations } from '../lib/allocation';
import type { SupplierScope } from './SupplierScope';
import { summarizePriceImpacts, type PriceImpact } from '../lib/prices';
import { IconChevronDown } from './icons';
import { ExpenseBreakdown } from './ExpenseBreakdown';
import { LatestPrices } from './LatestPrices';
import type { PositionHistory } from '../lib/positionHistory';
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

function Panel({ title, subtitle, className = '', children }: { title: string; subtitle?: string; className?: string; children: ReactNode }) {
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
  possibleRepeat,
  onOpenReview,
  futureExpenses,
  categories,
  filter,
  awaiting,
  impacts,
  scope,
  histories,
  currentIds,
  lines,
  onToggleCategory,
  onOpenAwaiting,
  onOpenDocument,
  onOpenPrices,
  onOpenHistory,
  recent,
}: {
  recent?: ReactNode;
  /** Отфильтрованная выборка. */
  expenses: Expense[];
  allExpenses: Expense[];
  possibleRepeat: number;
  onOpenReview: () => void;
  previous: { total: number; label: string } | null;
  futureExpenses: Expense[];
  categories: Category[];
  filter: Filter;
  awaiting: { count: number; total: number };
  /** Сводка по товарам за текущий период. */
  impacts: PriceImpact[];
  scope: SupplierScope;
  histories: PositionHistory[];
  currentIds: ReadonlySet<string>;
  lines: ExpenseLine[];
  onToggleCategory: (id: string) => void;
  onOpenAwaiting: () => void;
  onOpenDocument: (id: string, lineIds?: readonly string[]) => void;
  onOpenPrices: () => void;
  onOpenHistory: () => void;
}) {
  const [spendKey, setSpendKey] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const total = useMemo(() => sumAmounts(expenses), [expenses]);
  const byCat = useMemo(() => totalsByCategory(expenses, categories), [expenses, categories]);
  const byVendor = useMemo(() => totalsByVendor(expenses, 10, allExpenses), [expenses, allExpenses]);
  const { buckets, granularity } = useMemo(() => timelineByCategory(expenses, filter), [expenses, filter]);
  const allocations = useMemo(() => groupAllocations(allocateDocuments(expenses, lines)), [expenses, lines]);
  const totalImpact = summarizePriceImpacts(impacts).net;
  const catById = new Map(categories.map((c) => [c.id, c]));
  const stackIds = byCat.map((c) => c.id);
  const count = expenses.length;
  const delta = previous?.total ? ((total - previous.total) / previous.total) * 100 : null;
  const vendorMax = byVendor[0]?.total ?? 0;

  return (
    <div className="monitor-dashboard flex flex-col gap-4">
      <div className="monitor-top">
        <LatestPrices series={histories} scope={scope} documentIds={currentIds} onOpenDocument={onOpenDocument} onOpenHistory={onOpenHistory} />

        <div className="monitor-side">
          <section className="card monitor-spend min-w-0 p-4" aria-labelledby="spend-title">
            <div className="flex flex-wrap items-center justify-between gap-x-2">
              <h2 id="spend-title" className="text-xl font-bold tracking-tight">Расходы</h2>
              {!!count && <button type="button" className="link inline-flex min-h-10 items-center gap-1 text-sm font-semibold"
                onClick={() => setSpendKey('')} aria-haspopup="dialog">
                {granularity === 'day' ? 'По дням' : 'По месяцам'} <IconChevronDown className="-rotate-90" width={16} height={16} />
              </button>}
            </div>
            <p className="text-sm text-slate-600">{periodLabel(filter)}</p>
            <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <strong className="wrap-anywhere text-2xl font-bold tracking-tight tabular-nums">{formatRub(total)}</strong>
              <span className="text-sm text-slate-600">Документов · {count}</span>
              {delta !== null && previous && (
                <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <DeltaBadge pct={delta} title={`Сумма прошлого периода: ${formatRub(previous.total)}`} />
                  <span className="text-xs text-slate-600">к {previous.label}</span>
                </span>
              )}
            </div>
            {possibleRepeat > 0 && (
              <button type="button" className="spend-warning" onClick={onOpenReview}>
                Возможный повтор страниц · {formatRub(possibleRepeat)} <IconChevronDown />
              </button>
            )}
            {count === 0 ? (
              <Empty />
            ) : (
              <>
                <div className="spend-plot mt-3 h-40 sm:h-44">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <BarChart data={buckets} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}
                      onClick={({ activeLabel }) => {
                        const bucket = buckets.find(b => b.key === activeLabel);
                        if (bucket && bucket.total > 0) setSpendKey(bucket.key);
                      }}>
                      <CartesianGrid stroke="#E2E8F0" vertical={false} />
                      <XAxis
                        dataKey="key" tickFormatter={formatBucket}
                        tick={{ fontSize: 12, fill: '#52637a' }}
                        tickLine={false}
                        axisLine={{ stroke: '#E2E8F0' }}
                        minTickGap={16}
                      />
                      <YAxis
                        tick={{ fontSize: 12, fill: '#52637a' }}
                        tickLine={false}
                        axisLine={false}
                        width="auto"
                        tickFormatter={(v: number) => formatRubShort(v)}
                      />
                      <Tooltip cursor={{ fill: '#eef3fb' }} isAnimationActive={false}
                        content={({ active, payload }) => {
                          const bucket = payload?.[0]?.payload;
                          if (!active || !bucket || !bucket.total) return null;
                          return <div className="spend-popover">
                            <div>{granularity === 'day' ? formatDate(bucket.key) : formatBucket(bucket.key)}</div>
                            <strong>{formatRub(bucket.total)}</strong>
                            <div>Открыть документы ›</div>
                          </div>;
                        }}
                      />
                      {stackIds.map((id, i) => (
                        <Bar
                          key={id}
                          dataKey={id}
                          stackId="spend" cursor="pointer"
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
          </section>
          {spendKey !== null && <ExpenseBreakdown expenses={expenses} categories={categories} granularity={granularity} initial={spendKey}
            onOpen={onOpenDocument} onClose={() => setSpendKey(null)} />}
          <div className="card monitor-actions">
            <button type="button" className="overview-shortcut" onClick={onOpenPrices}>
              <span><strong>Разница из-за цен</strong><small>{scope.same?'Тот же поставщик':'Все поставщики'} · сравнений {impacts.length}</small></span>
              <span className="tabular-nums"><span className={totalImpact > 0 ? 'text-warn' : totalImpact < 0 ? 'text-ok' : ''}>{impacts.length ? formatSignedRub(totalImpact) : '—'}</span> ›</span>
            </button>
            <button type="button" className="overview-shortcut" onClick={onOpenAwaiting}>
              <span><strong>Ожидают получения</strong><small>{awaiting.count ? formatRub(awaiting.total) : 'Всё получено'}</small></span>
              <span className="tabular-nums">{awaiting.count} ›</span>
            </button>
          </div>
        </div>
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

      <details className="card group px-4" onToggle={(event) => setDetailsOpen(event.currentTarget.open)}>
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 font-semibold [&::-webkit-details-marker]:hidden">
          Расходы по категориям и поставщикам
          <IconChevronDown className="group-open:rotate-180" />
        </summary>
        {detailsOpen && <div className="grid min-w-0 gap-3 pb-4 sm:grid-cols-2">
          <Panel title="Доли по направлениям" subtitle="Нажмите на направление, чтобы отфильтровать данные">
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
          <Panel title="Товарные категории" subtitle="По строкам накладных. Категорию можно изменить в документе.">
            {allocations.length === 0 ? (
              <Empty />
            ) : (
              <div className="mt-3 space-y-2.5">
                {allocations.map(([name, group]) => {
                  const pct = total > 0 ? Math.max(0, Math.min(100, (group.cents / 100 / total) * 100)) : 0;
                  return (
                    <details key={name} className="rounded-lg border border-line px-3 py-2">
                      <summary className="flex cursor-pointer items-baseline justify-between gap-3 text-sm">
                        <span className="min-w-0 font-medium wrap-anywhere">{name}</span>
                        <span className="num shrink-0 font-semibold">{formatRub(group.cents / 100)}</span>
                      </summary>
                      <div className="mt-1.5 h-1.5 rounded-full bg-slate-100">
                        <div className="h-1.5 rounded-full bg-accent/75" style={{ width: `${Math.max(pct, 1)}%` }} />
                      </div>
                      <ul className="mt-2 space-y-1 border-t border-line pt-2">
                        {group.rows.map((r, i) => (
                          <li key={i} className="flex items-baseline justify-between gap-2 text-xs">
                            <button className="link min-w-0 text-left wrap-anywhere" onClick={() => onOpenDocument(r.expense.id)}>
                              {r.name}{r.expense.documentNumber ? ` · № ${r.expense.documentNumber}` : ''}
                            </button>
                            <span className="num shrink-0 text-slate-600">{formatRub(r.cents / 100)}</span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  );
                })}
              </div>
            )}
          </Panel>
          <Panel title="Топ-10 поставщиков" subtitle="По сумме за период" className="sm:col-span-2">
            {byVendor.length === 0 ? (
              <Empty />
            ) : (
              <ul className="mt-3 flex flex-col gap-2.5">
                {byVendor.map((v) => (
                  <li key={v.key}>
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <details className="min-w-0">
                        <summary className="cursor-pointer font-medium">{v.vendor}</summary>
                        <small className="mt-0.5 block text-xs text-slate-500">{v.key.startsWith('inn:') ? `ИНН ${v.key.slice(4)}` : 'Сверьте ИНН в карточке документа'}</small>
                        <div className="mt-1 space-y-1">
                          {v.documents.map((e) => (
                            <button className="link block text-left text-xs" key={e.id} onClick={() => onOpenDocument(e.id)}>
                              {e.vendor}{e.documentNumber ? ` · № ${e.documentNumber}` : ''} · {formatRub(e.amount)}
                            </button>
                          ))}
                        </div>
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
        </div>}
      </details>
      <details className="card group px-4">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 font-semibold [&::-webkit-details-marker]:hidden">
          Последние документы
          <IconChevronDown className="group-open:rotate-180" />
        </summary>
        <div className="min-w-0 pb-4">{recent}</div>
      </details>
    </div>
  );
}
