import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { Expense, ExpenseLine } from '../types';
import { invoicePriceHistory, priceImpactTimeline, type invoicePriceReport } from '../lib/invoicePrices';
import type { PriceImpact, PurchasePrice } from '../lib/prices';
import { formatBucket, formatDate, formatRub, formatRubShort } from '../lib/format';
import { PriceComparison } from './PriceComparison';

const signedRub = (n: number) => `${n > 0 ? '+' : ''}${formatRub(n)}`;
const pctText = (n: number) => `${n > 0 ? '+' : ''}${n.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%`;

export function PriceReport({
  expenses, lines, points, impacts: verifiedImpacts, invoicePrices, onOpenDocument, onOpenProduct,
}: {
  expenses: Expense[];
  lines: ExpenseLine[];
  points: PurchasePrice[];
  impacts: PriceImpact[];
  invoicePrices: ReturnType<typeof invoicePriceReport>;
  onOpenDocument: (id: string) => void;
  onOpenProduct: (id: string) => void;
}) {
  const [compare, setCompare] = useState<PriceImpact | null>(null);
  const [priceMode, setPriceMode] = useState<'invoice' | 'verified'>('invoice');
  const [priceSeries, setPriceSeries] = useState('');
  const [direction, setDirection] = useState<'all' | 'up' | 'down'>('all');
  const [expanded, setExpanded] = useState(false);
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
  return (
    <>
      <section className="card min-w-0 p-4">
        <h2 className="text-sm font-bold">Динамика влияния</h2>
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
        <dl className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {([
            ['Рост затрат', increases, 'text-warn'],
            ['Снижение затрат', totalImpact - increases, 'text-ok'],
            ['Итоговое влияние', totalImpact, 'text-ink'],
          ] as const).map(([label, value, color]) => (
            <div key={label} className="rounded-md bg-slate-50 px-4 py-3">
              <dt className="text-xs text-slate-500">{label}</dt>
              <dd className={`num mt-1 text-lg font-semibold ${color}`}>{impacts.length ? signedRub(value) : '—'}</dd>
            </div>
          ))}
        </dl>
        {priceTimeline.length > 0 && (
          <div className="my-3 h-64 sm:h-80" role="group" aria-label="Влияние роста и снижения цен по датам, в рублях">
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
      </section>
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <section className="card min-w-0 p-4">
          <h2 className="mb-2 text-sm font-bold">Изменения по документам</h2>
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
            <p className="py-8 text-center text-sm text-slate-500">
              {
                changes.length
                  ? 'Нет изменений в выбранном направлении'
                  : impacts.length
                    ? 'В сопоставимых закупках цены не изменились'
                    : 'Для сравнения нужна закупка того же товара за более раннюю дату'
              }
            </p>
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
        <section className="card min-w-0 p-4">
          <h2 className="text-sm font-bold">Охват расчёта</h2>
          {withoutLines > 0 && <p className="mt-1 text-xs text-slate-500">Счетов без позиций · {withoutLines}</p>}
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
        </section>
      </div>
      {compare && <PriceComparison change={compare} onOpenDocument={(id) => { setCompare(null); onOpenDocument(id); }} onClose={() => setCompare(null)} />}
    </>
  );
}
