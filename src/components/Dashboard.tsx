import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { allocateDocuments } from '../lib/allocation';
import { invoicePriceHistory, priceImpactTimeline, type invoicePriceReport } from '../lib/invoicePrices';
import { PriceComparison } from './PriceComparison';
import { IconPie, IconTrendUp, IconTruck, IconWallet } from './icons';
import type { Category, Expense, ExpenseLine, Filter } from '../types';
import { sumAmounts, timelineByCategory, totalsByCategory, totalsByVendor } from '../lib/filters';
import type { PriceImpact, PurchasePrice } from '../lib/prices';
import { formatBucket, formatDate, formatRub, formatRubShort } from '../lib/format';

const signedRub = (n: number) => `${n > 0 ? '+' : ''}${formatRub(n)}`;
const pctText = (n: number) => `${n > 0 ? '+' : ''}${n.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%`;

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
        <span className="flex min-w-0 items-center gap-2 text-[13px] font-medium text-slate-500">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-600 group-hover:bg-blue-50 group-hover:text-accent">
            {icon}
          </span>
          <span className="truncate">{label}</span>
        </span>
        {badge}
      </div>
      <div className={`mt-2.5 truncate text-[22px] leading-8 font-semibold tracking-tight ${mono ? 'num' : ''}`} title={value}>
        {value}
      </div>
      {hint && <div className="truncate text-[13px] text-slate-500">{hint}</div>}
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
    <section className={`card p-4 ${className}`}>
      <h2 className="text-sm font-bold">{title}</h2>
      {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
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
  previousTotal,
  categories,
  filter,
  awaiting,
  impacts: verifiedImpacts,
  invoicePrices,
  lines,
  points,
  onToggleCategory,
  onOpenAwaiting,
  onOpenDocument,
  onOpenProduct,
  recent,
}: {
  /** Последние операции — между графиками и поставщиками, чтобы были под рукой. */
  recent?: ReactNode;
  /** Отфильтрованная выборка. */
  expenses: Expense[];
  allExpenses: Expense[];
  /** Сумма за предыдущий такой же период; null — сравнивать не с чем. */
  previousTotal: number | null;
  categories: Category[];
  filter: Filter;
  awaiting: { count: number; total: number };
  /** Сводка по товарам за текущий период. */
  impacts: PriceImpact[];
  invoicePrices: ReturnType<typeof invoicePriceReport>;
  lines: ExpenseLine[];
  points: PurchasePrice[];
  onToggleCategory: (id: string) => void;
  onOpenAwaiting: () => void;
  onOpenDocument: (id: string) => void;
  onOpenProduct: (productId: string) => void;
}) {
  const total = useMemo(() => sumAmounts(expenses), [expenses]);
  const byCat = useMemo(() => totalsByCategory(expenses, categories), [expenses, categories]);
  const byVendor = useMemo(() => totalsByVendor(expenses, 10, allExpenses), [expenses, allExpenses]);
  const { buckets, granularity } = useMemo(() => timelineByCategory(expenses, filter), [expenses, filter]);
  const chart = useMemo(() => buckets.map((b) => ({ ...b, label: formatBucket(b.key) })), [buckets]);
  const [compare, setCompare] = useState<PriceImpact | null>(null);
  const [priceMode, setPriceMode] = useState<'invoice' | 'verified'>('invoice');
  const [priceSeries, setPriceSeries] = useState('');
  const [direction, setDirection] = useState<'all' | 'up' | 'down'>('all');
  const [expanded, setExpanded] = useState(false);
  const report = useRef<HTMLHeadingElement>(null);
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
  const currentIds = new Set(expenses.map((e) => e.id));
  const withLines = new Set(lines.map((l) => l.expenseId));
  const withoutLines = expenses.filter((e) => !withLines.has(e.id)).length;
  const goods = lines.filter((l) => currentIds.has(l.expenseId) && !l.meta?.service);
  const impacts = priceMode === 'invoice' ? invoicePrices.impacts : verifiedImpacts;
  const comparable = new Set(impacts.map((x) => x.current.lineId));
  const priced = priceMode === 'invoice' ? invoicePrices.eligibleIds : new Set(points.map((x) => x.lineId));
  const groups = [
    { name: 'Сопоставлено', rows: goods.filter((l) => comparable.has(l.id)) },
    { name: 'Первая сопоставимая цена', rows: goods.filter((l) => priced.has(l.id) && !comparable.has(l.id)) },
    { name: 'Требуют уточнения', rows: goods.filter((l) => !priced.has(l.id)) },
  ];
  const changes = impacts.filter((row) => row.amount !== 0);
  const priceTimeline = priceImpactTimeline(impacts);
  const invoiceSeries = new Map(invoicePrices.impacts.map((impact) => [impact.product.id, impact]));
  const selectedSeries = invoiceSeries.get(priceSeries);
  const unitHistory = selectedSeries && invoicePriceHistory(invoicePrices.impacts.filter((impact) => impact.product.id === priceSeries));
  const visible = changes.filter((x) => direction === 'all' || (direction === 'up' ? x.amount > 0 : x.amount < 0));
  const totalImpact = changes.reduce((sum, row) => sum + Math.round(row.amount * 100), 0) / 100;
  const increases = changes.reduce((sum, row) => sum + Math.max(0, Math.round(row.amount * 100)), 0) / 100;
  const catById = new Map(categories.map((c) => [c.id, c]));
  const stackIds = byCat.map((c) => c.id);
  const count = expenses.length;
  const top = byCat[0];
  const delta = previousTotal ? ((total - previousTotal) / previousTotal) * 100 : null;
  const vendorMax = byVendor[0]?.total ?? 0;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi
          icon={<IconWallet />}
          label="Зарегистрировано по документам"
          value={formatRub(total)}
          badge={delta !== null ? <DeltaBadge pct={delta} title="К тому же сроку прошлого периода" /> : undefined}
          hint={
            <>
              {count}{' '}
              {count % 10 === 1 && count % 100 !== 11
                ? 'заявка'
                : [2, 3, 4].includes(count % 10) && ![12, 13, 14].includes(count % 100)
                  ? 'заявки'
                  : 'заявок'}
              {delta !== null && ' · к прошлому периоду'}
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
          label="Влияние цен"
          value={impacts.length ? signedRub(totalImpact) : '—'}
          hint={impacts.length ? (priceMode === 'invoice' ? 'Оценка по накладным' : 'По подтверждённым строкам') : 'Нет сопоставимых закупок'}
          onClick={() => {
            report.current?.focus();
            report.current?.scrollIntoView({ block: 'start' });
          }}
        />
        <Kpi
          icon={<IconPie />}
          label="Топ-направление"
          value={top?.name ?? '—'}
          hint={top ? `${formatRub(top.total)} · ${(top.share * 100).toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%` : undefined}
          mono={false}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-5">
        <Panel
          title="Суммы документов по времени"
          subtitle={`${granularity === 'day' ? 'По дням' : 'По месяцам'}, ₽ · цвет — направление`}
          className="xl:col-span-3"
        >
          {count === 0 ? (
            <Empty />
          ) : (
            <>
              <div className="mt-3 h-64">
                <ResponsiveContainer width="100%" height="100%">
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
                <ResponsiveContainer width="100%" height="100%">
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

      <div className="grid gap-4 xl:grid-cols-2">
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

        <section className="card min-w-0 p-4">
          <h2 className="scroll-mt-20 text-sm font-bold" tabIndex={-1} ref={report}>
            Влияние изменения цен
          </h2>
          <label className="my-2 flex flex-wrap items-center gap-2 text-sm">
            Режим
            <select value={priceMode} onChange={(e) => {
              setPriceMode(e.target.value as typeof priceMode);
              setDirection('all');
            }}>
              <option value="invoice">По накладным</option>
              <option value="verified">Подтверждённые сравнения</option>
            </select>
          </label>
          <p className="text-xs text-slate-500">
            {priceMode === 'invoice'
              ? 'Оценка по сумме и количеству в строке. База — средневзвешенная цена того же товара у того же поставщика за предыдущий день с закупкой. НДС, доставку и скидки учитываем в том виде, в каком они попали в строку.'
              : 'База — предыдущая сопоставимая закупка предприятия за более раннюю дату. Если за дату несколько строк, выбирается последняя по номеру документа и идентификаторам.'}
          </p>
          {withoutLines > 0 && <p className="mt-1 text-xs text-slate-500">Счетов без позиций · {withoutLines}</p>}
          {priceTimeline.length > 0 && (
            <div className="my-3 h-56" role="group" aria-label="Влияние роста и снижения цен по датам, в рублях">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <BarChart data={priceTimeline} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid vertical={false} stroke="#E2E8F0" />
                  <XAxis dataKey="date" tickFormatter={formatBucket} tick={{ fontSize: 11 }} />
                  <YAxis domain={[(min: number) => Math.min(min, 0), (max: number) => Math.max(max, 0)]} tickFormatter={formatRubShort} tick={{ fontSize: 11 }} />
                  <ReferenceLine y={0} stroke="#64748B" />
                  <Tooltip labelFormatter={(date) => formatDate(String(date))} formatter={(value) => formatRub(Number(value))} />
                  <Legend />
                  <Bar dataKey="rise" name="Рост, ₽" fill="#b45309" isAnimationActive={false} />
                  <Bar dataKey="fall" name="Снижение, ₽" fill="#047857" isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
          {priceMode === 'invoice' && invoiceSeries.size > 0 && (
            <div className="my-3">
              <label className="flex flex-col gap-1 text-sm">
                История цены за единицу
                <select className="w-full" value={selectedSeries ? priceSeries : ''} onChange={(event) => setPriceSeries(event.target.value)}>
                  <option value="">Выберите товар и поставщика</option>
                  {[...invoiceSeries].map(([id, { product, current }]) => (
                    <option value={id} key={id}>
                      {product.name} · {current.vendor} · {product.unit}
                      {current.basis?.startsWith('gross/') ? ' · с НДС' : current.basis?.startsWith('net/') ? ' · без НДС' : ''}
                      {current.basis?.endsWith('/included') ? ' · с доставкой' : current.basis?.endsWith('/excluded') ? ' · доставка отдельно' : ''}
                    </option>
                  ))}
                </select>
              </label>
              {selectedSeries && unitHistory && (
                <div className="mt-2 h-48" role="group" aria-label={`Динамика цены, ₽/${selectedSeries.product.unit}`}>
                  <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <LineChart data={unitHistory} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                      <CartesianGrid vertical={false} stroke="#E2E8F0" />
                      <XAxis dataKey="date" tickFormatter={formatBucket} tick={{ fontSize: 11 }} />
                      <YAxis domain={['auto', 'auto']} tickFormatter={formatRubShort} tick={{ fontSize: 11 }} />
                      <Tooltip labelFormatter={(date) => formatDate(String(date))} formatter={(value) => `${formatRub(Number(value))}/${selectedSeries.product.unit}`} />
                      <Line dataKey="unitPrice" name="Средневзвешенная цена за день" stroke="#2563eb" strokeWidth={2} isAnimationActive={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          )}
          <p className="mt-2 text-sm">
            Товарные и ещё не классифицированные строки за период · {formatRub(goods.reduce((s, l) => s + Math.round(l.lineTotal * 100), 0) / 100)}
          </p>
          {groups.map((g) => (
            <details key={g.name} className="text-sm">
              <summary>
                {g.name} · {g.rows.length} · {formatRub(g.rows.reduce((s, l) => s + Math.round(l.lineTotal * 100), 0) / 100)}
              </summary>
              {g.rows.map((l) => (
                <button key={l.id} className="link block" onClick={() => onOpenDocument(l.expenseId)}>
                  {l.rawName} · {formatRub(l.lineTotal)}
                </button>
              ))}
            </details>
          ))}
          {impacts.length > 0 &&
            <p className="mt-2 text-[13px]">
              Рост <strong>{formatRub(increases)}</strong> · Снижение <strong>{formatRub(increases - totalImpact)}</strong> · Итого по цене{' '}
              <strong>{signedRub(totalImpact)}</strong>
            </p>
          }
          {changes.length > 0 && (
            <label className="text-xs">
              Показать{' '}
              <select value={direction} onChange={(e) => setDirection(e.target.value as typeof direction)}>
                <option value="all">Все изменения</option>
                <option value="up">Рост</option>
                <option value="down">Снижение</option>
              </select>
            </label>
          )}
          {visible.length === 0 ? (
            <Empty
              text={
                changes.length
                  ? 'Нет изменений в выбранном направлении'
                  : impacts.length
                    ? 'В сопоставимых закупках цены не изменились'
                    : 'Для сравнения нужна закупка того же товара за более раннюю дату'
              }
            />
          ) : (
            <ul className="mt-3 divide-y divide-line">
              {(expanded ? visible : visible.slice(0, 5)).map((change) => {
                const { product, current, previous, amount, percent } = change;
                return (
                  <li key={current.lineId ?? JSON.stringify([current.expenseId, product.id])} className="space-y-1 py-2.5 text-[13px]">
                    <div className="flex items-baseline justify-between gap-2">
                      {priceMode === 'invoice' ? <span className="font-medium">{product.name}</span> : (
                        <button className="link text-left" onClick={() => onOpenProduct(product.id)}>{product.name}</button>
                      )}
                      <span className={`num shrink-0 font-semibold ${amount > 0 ? 'text-warn' : 'text-ok'}`}>{signedRub(amount)}</span>
                    </div>
                    <button className="link" onClick={() => setCompare(change)}>
                      Сравнить строки
                    </button>
                    <p>
                      {formatRub(previous.unitPrice)} → {formatRub(current.unitPrice)}/{product.unit}
                      {percent !== null && ` (${pctText(percent)})`} · {current.quantity.toLocaleString('ru-RU')} {product.unit}
                    </p>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                      {(priceMode === 'invoice' ? [current] : [previous, current]).map((p) => (
                        <button key={p.expenseId} className="link text-left" onClick={() => onOpenDocument(p.expenseId)}>
                          {p === current ? 'Текущий' : 'Предыдущий'} · {p.rawName} · {p.docQuantity} {p.docUnit} · {p.documentNumber && `№ ${p.documentNumber} · `}
                          {formatDate(p.date)} · {p.vendor}
                        </button>
                      ))}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {visible.length > 5 && (
            <button className="link mt-2" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? 'Свернуть' : `Все изменения (${visible.length})`}
            </button>
          )}
        </section>
        {compare && <PriceComparison change={compare} onOpenDocument={(id) => { setCompare(null); onOpenDocument(id); }} onClose={() => setCompare(null)} />}
      </div>
    </div>
  );
}
